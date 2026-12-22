import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MediaHashJobResponse, MediaHashJobStatus } from '@pudimcoin/shared';
import { extractIpfsPath, fetchSafeExternalMedia, MAX_HASH_BYTES, normalizeExternalMediaUrl } from './media.js';

const JOB_TTL_MS = 5 * 60_000;
const MAX_STORED_JOBS = 200;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const CHUNK_STALL_TIMEOUT_MS = 30_000;
const TOO_LARGE_MSG =
  'Arquivo excede o limite de 500 MB do servidor. Para arquivos maiores, gere a hash pelo Pudimcoin Core.';

class HashJobError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

interface HashJobInternal {
  jobId: string;
  normalizedUrl: string;
  status: MediaHashJobStatus;
  bytesRead: number;
  totalBytes: number | null;
  sha256: string | null;
  sizeBytes: number | null;
  error: string | null;
  errorCode: string | null;
  createdAt: number;
  finishedAt: number | null;
  controller: AbortController | null;
}

export type EnqueueResult =
  | { ok: true; job: MediaHashJobResponse }
  | { ok: false; status: number; code: string; error: string };

export class MediaHashQueue {
  private readonly jobs = new Map<string, HashJobInternal>();
  private readonly activeUrlToJobId = new Map<string, string>();
  private readonly queue: string[] = [];
  private readonly tmpDir: string;
  private readonly cleanupTimer: NodeJS.Timeout;
  private activeCount = 0;
  private stopped = false;

  constructor(
    private readonly concurrency: number,
    private readonly maxPending: number,
    tmpDir = join(tmpdir(), 'pudimcoin-hash-queue'),
  ) {
    this.tmpDir = tmpDir;
    void this.resetTmpDir();
    this.cleanupTimer = setInterval(() => this.pruneExpired(), 60_000);
    this.cleanupTimer.unref();
  }

  private async resetTmpDir(): Promise<void> {
    await mkdir(this.tmpDir, { recursive: true });
    const entries = await readdir(this.tmpDir).catch(() => []);
    await Promise.all(entries.map((name) => rm(join(this.tmpDir, name), { force: true })));
  }

  enqueue(rawUrl: string): EnqueueResult {
    const ipfsPath = extractIpfsPath(rawUrl);
    const parsed = normalizeExternalMediaUrl(rawUrl);
    if (!parsed) {
      return { ok: false, status: 400, code: 'BAD_URL', error: 'URL inválida. Use https://, http:// ou ipfs://.' };
    }
    const normalizedUrl = ipfsPath ? `ipfs://${ipfsPath}` : parsed.toString();

    const existingId = this.activeUrlToJobId.get(normalizedUrl);
    if (existingId) {
      const existing = this.jobs.get(existingId);
      if (existing && (existing.status === 'queued' || existing.status === 'downloading')) {
        return { ok: true, job: this.toSnapshot(existing) };
      }
    }

    if (this.queue.length >= this.maxPending) {
      return {
        ok: false,
        status: 429,
        code: 'HASH_QUEUE_FULL',
        error: 'A fila de verificação de arquivos está cheia no momento. Tente novamente em instantes.',
      };
    }

    this.pruneExpired();
    if (this.jobs.size >= MAX_STORED_JOBS) {
      const oldestFinished = Array.from(this.jobs.values()).find((j) => j.finishedAt !== null);
      if (oldestFinished) this.jobs.delete(oldestFinished.jobId);
    }

    const jobId = randomBytes(12).toString('hex');
    const job: HashJobInternal = {
      jobId,
      normalizedUrl,
      status: 'queued',
      bytesRead: 0,
      totalBytes: null,
      sha256: null,
      sizeBytes: null,
      error: null,
      errorCode: null,
      createdAt: Date.now(),
      finishedAt: null,
      controller: null,
    };
    this.jobs.set(jobId, job);
    this.activeUrlToJobId.set(normalizedUrl, jobId);
    this.queue.push(jobId);
    this.drain();
    return { ok: true, job: this.toSnapshot(job) };
  }

  get(jobId: string): MediaHashJobResponse | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    return this.toSnapshot(job);
  }

  private toSnapshot(job: HashJobInternal): MediaHashJobResponse {
    const queueIdx = job.status === 'queued' ? this.queue.indexOf(job.jobId) : -1;
    return {
      jobId: job.jobId,
      status: job.status,
      position: queueIdx >= 0 ? queueIdx + 1 : 0,
      bytesRead: job.bytesRead,
      totalBytes: job.totalBytes,
      sha256: job.sha256,
      sizeBytes: job.sizeBytes,
      error: job.error,
      errorCode: job.errorCode,
    };
  }

  private pruneExpired(): void {
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const [id, job] of this.jobs) {
      if (job.finishedAt !== null && job.finishedAt < cutoff) {
        this.jobs.delete(id);
      }
    }
  }

  private drain(): void {
    while (!this.stopped && this.activeCount < this.concurrency && this.queue.length > 0) {
      const nextId = this.queue.shift();
      if (!nextId) break;
      const job = this.jobs.get(nextId);
      if (!job) continue;
      this.activeCount += 1;
      void this.runJob(job).finally(() => {
        this.activeCount -= 1;
        this.drain();
      });
    }
  }

  private async runJob(job: HashJobInternal): Promise<void> {
    job.status = 'downloading';
    const controller = new AbortController();
    job.controller = controller;
    const totalTimer = setTimeout(() => controller.abort(new HashJobError('Tempo limite de download excedido.', 'HASH_TIMEOUT')), DOWNLOAD_TIMEOUT_MS);
    const tmpPath = join(this.tmpDir, `${job.jobId}.part`);
    let writeStream: ReturnType<typeof createWriteStream> | null = null;
    let stallTimer: NodeJS.Timeout | null = null;

    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(
        () => controller.abort(new HashJobError('O servidor de origem parou de enviar dados.', 'HASH_STALLED')),
        CHUNK_STALL_TIMEOUT_MS,
      );
    };

    try {
      await mkdir(this.tmpDir, { recursive: true });
      const res = await fetchSafeExternalMedia(job.normalizedUrl, undefined, controller.signal);
      if (!res.ok) {
        throw new HashJobError(`Não foi possível baixar o arquivo (HTTP ${res.status}).`, 'HASH_FETCH_FAILED');
      }

      const contentLengthHeader = res.headers.get('content-length');
      const parsedLength = contentLengthHeader ? Number(contentLengthHeader) : Number.NaN;
      if (Number.isFinite(parsedLength) && parsedLength >= 0) {
        job.totalBytes = parsedLength;
        if (parsedLength > MAX_HASH_BYTES) {
          controller.abort();
          throw new HashJobError(TOO_LARGE_MSG, 'HASH_TOO_LARGE');
        }
      }

      if (!res.body) {
        throw new HashJobError('O servidor de origem retornou um corpo vazio.', 'HASH_EMPTY');
      }

      writeStream = createWriteStream(tmpPath);
      const streamError = new Promise<never>((_, reject) => {
        writeStream?.once('error', reject);
      });
      streamError.catch(() => {});
      const hasher = createHash('sha256');
      const reader = res.body.getReader();

      try {
        while (true) {
          resetStallTimer();
          const { done, value } = await Promise.race([reader.read(), streamError]);
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          job.bytesRead += value.byteLength;
          if (job.bytesRead > MAX_HASH_BYTES) {
            await reader.cancel().catch(() => {});
            throw new HashJobError(TOO_LARGE_MSG, 'HASH_TOO_LARGE');
          }

          hasher.update(value);
          if (!writeStream.write(value)) {
            await new Promise<void>((resolve, reject) => {
              const onDrain = () => {
                writeStream?.off('error', onErr);
                resolve();
              };
              const onErr = (err: Error) => {
                writeStream?.off('drain', onDrain);
                reject(err);
              };
              writeStream?.once('drain', onDrain);
              writeStream?.once('error', onErr);
            });
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }

      if (job.bytesRead === 0) {
        throw new HashJobError('O arquivo baixado está vazio.', 'HASH_EMPTY');
      }

      await new Promise<void>((resolve, reject) => {
        writeStream?.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
      writeStream = null;

      job.sha256 = hasher.digest('hex');
      job.sizeBytes = job.bytesRead;
      job.status = 'done';
      job.finishedAt = Date.now();
    } catch (err) {
      const abortReason = controller.signal.aborted ? controller.signal.reason : null;
      if (abortReason instanceof HashJobError) {
        job.error = abortReason.message;
        job.errorCode = abortReason.code;
      } else if (err instanceof HashJobError) {
        job.error = err.message;
        job.errorCode = err.code;
      } else if (err instanceof Error && err.name === 'AbortError') {
        job.error = 'Download cancelado ou tempo limite excedido.';
        job.errorCode = 'HASH_ABORTED';
      } else {
        job.error = err instanceof Error ? err.message : 'Falha ao baixar e gerar SHA-256.';
        job.errorCode = 'HASH_FAILED';
      }
      job.status = 'error';
      job.finishedAt = Date.now();
    } finally {
      clearTimeout(totalTimer);
      if (stallTimer) clearTimeout(stallTimer);
      if (writeStream) {
        writeStream.on('error', () => {});
        writeStream.destroy();
      }
      await rm(tmpPath, { force: true }).catch(() => {});
      job.controller = null;
      if (this.activeUrlToJobId.get(job.normalizedUrl) === job.jobId) {
        this.activeUrlToJobId.delete(job.normalizedUrl);
      }
    }
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    clearInterval(this.cleanupTimer);
    for (const job of this.jobs.values()) {
      job.controller?.abort();
    }
    this.queue.length = 0;
    await rm(this.tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
