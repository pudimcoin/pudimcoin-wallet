import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export const MAX_MEDIA_BYTES = 200 * 1024 * 1024; // 200 MB
export const MAX_HASH_BYTES = 500 * 1024 * 1024; // 500 MB

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
]);

const ALLOWED_AUDIO_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/flac',
  'audio/mp4',
  'audio/aac',
  'audio/webm',
]);

const IPFS_GATEWAYS = [
  'https://gateway.pinata.cloud/ipfs/',
  'https://ipfs.filebase.io/ipfs/',
  'https://4everland.io/ipfs/',
  'https://ipfs.io/ipfs/',
  'https://dweb.link/ipfs/',
];

export function extractIpfsPath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('ipfs://')) return null;
  const path = trimmed.slice('ipfs://'.length).replace(/^ipfs\//, '').trim();
  return path.length > 0 ? path : null;
}

export function normalizeExternalMediaUrl(raw: string): URL | null {
  const ipfsPath = extractIpfsPath(raw);
  const normalized = ipfsPath ? `${IPFS_GATEWAYS[0]}${ipfsPath}` : raw.trim();
  try {
    const u = new URL(normalized);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    if (u.port && u.port !== '80' && u.port !== '443') return null;
    return u;
  } catch {
    return null;
  }
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a = 0, b = 0] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(ip: string): boolean {
  const low = ip.toLowerCase();
  if (low === '::' || low === '::1') return true;
  if (low.startsWith('fc') || low.startsWith('fd')) return true;
  if (low.startsWith('fe8') || low.startsWith('fe9') || low.startsWith('fea') || low.startsWith('feb')) return true;
  if (low.startsWith('ff')) return true;
  if (low.startsWith('::ffff:')) {
    return isBlockedIpv4(low.slice('::ffff:'.length));
  }
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const ver = isIP(ip);
  if (ver === 4) return isBlockedIpv4(ip);
  if (ver === 6) return isBlockedIpv6(ip);
  return true;
}

async function assertPublicHost(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Invalid host');
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new Error('Blocked private address');
    return;
  }
  const low = host.toLowerCase();
  if (low === 'localhost' || low.endsWith('.local') || low.endsWith('.internal')) {
    throw new Error('Blocked local host');
  }
  const records = await lookup(host, { all: true });
  if (records.length === 0) throw new Error('DNS resolution failed');
  for (const r of records) {
    if (isBlockedIp(r.address)) {
      throw new Error('Blocked private DNS target');
    }
  }
}

async function fetchSingleSafeUrl(
  target: URL,
  rangeHeader?: string,
  externalSignal?: AbortSignal,
): Promise<Response> {
  let current = target;

  for (let hop = 0; hop < 4; hop += 1) {
    if (externalSignal?.aborted) throw new Error('Download cancelado');
    await assertPublicHost(current);
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 15_000);
    const headers: Record<string, string> = {
      'user-agent': 'PudimcoinWallet/1.0',
    };
    if (rangeHeader) headers.range = rangeHeader;

    let res: Response;
    try {
      res = await fetch(current.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      externalSignal?.removeEventListener('abort', onExternalAbort);
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect sem destino');
      const next = normalizeExternalMediaUrl(new URL(loc, current).toString());
      if (!next) throw new Error('Redirect inválido');
      current = next;
      continue;
    }
    return res;
  }

  throw new Error('Excesso de redirecionamentos');
}

export async function fetchSafeExternalMedia(
  rawUrl: string,
  rangeHeader?: string,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const ipfsPath = extractIpfsPath(rawUrl);
  if (!ipfsPath) {
    const parsed = normalizeExternalMediaUrl(rawUrl);
    if (!parsed) throw new Error('URL inválida');
    return fetchSingleSafeUrl(parsed, rangeHeader, externalSignal);
  }

  let lastRes: Response | null = null;
  let lastErr: unknown = null;
  for (const gw of IPFS_GATEWAYS) {
    if (externalSignal?.aborted) throw new Error('Download cancelado');
    const candidate = normalizeExternalMediaUrl(`${gw}${ipfsPath}`);
    if (!candidate) continue;
    try {
      const res = await fetchSingleSafeUrl(candidate, rangeHeader, externalSignal);
      if (res.ok || res.status === 206) return res;
      lastRes = res;
      if (res.status !== 429 && res.status < 500) return res;
    } catch (err) {
      if (externalSignal?.aborted) throw err;
      lastErr = err;
    }
  }
  if (lastRes) return lastRes;
  throw lastErr instanceof Error ? lastErr : new Error('Nenhum gateway IPFS disponível');
}

export function isAllowedInlineMime(contentTypeHeader: string | null): string | null {
  if (!contentTypeHeader) return null;
  const mime = contentTypeHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  if (ALLOWED_IMAGE_TYPES.has(mime) || ALLOWED_AUDIO_TYPES.has(mime)) return mime;
  return null;
}

export async function uploadToCatbox(params: {
  data: Buffer;
  filename: string;
  mimeType: string;
}): Promise<string> {
  const safeName = params.filename.replace(/[^\w.-]/g, '_').slice(0, 80) || 'file.bin';
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  const blob = new Blob([new Uint8Array(params.data)], { type: params.mimeType || 'application/octet-stream' });
  form.append('fileToUpload', blob, safeName);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch('https://catbox.moe/user/api.php', {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    const text = (await res.text()).trim();
    if (!res.ok || !text.startsWith('https://')) {
      throw new Error(`Falha no upload para Catbox (${res.status}).`);
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}
