import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import {
  AddressParamSchema,
  BalanceResponseSchema,
  BroadcastRequestSchema,
  BroadcastResponseSchema,
  CheckHandleResponseSchema,
  decodeAssetDetailsFromOpReturnHex,
  HandleParamSchema,
  HandleStateResponseSchema,
  HistoryResponseSchema,
  MarketListingsResponseSchema,
  MediaHashJobResponseSchema,
  MediaHashRequestSchema,
  MediaUploadResponseSchema,
  MyNftsResponseSchema,
  NftItemSchema,
  ProfileResponseSchema,
  ResolveHandleResponseSchema,
  SearchUsersResponseSchema,
  StatusResponseSchema,
  TxDetailsResponseSchema,
  UtxosResponseSchema,
} from '@pudimcoin/shared';
import type { AppEnv } from './env.js';
import type { WalletEventHub } from './events.js';
import type { MediaHashQueue } from './hashQueue.js';
import type { ChainIndexer } from './indexer.js';
import { fetchSafeExternalMedia, isAllowedInlineMime, MAX_MEDIA_BYTES, uploadToCatbox } from './media.js';
import { RpcError, type PudimRpcClient } from './rpc.js';

export function registerRoutes(
  app: FastifyInstance,
  env: AppEnv,
  rpc: PudimRpcClient,
  indexer: ChainIndexer,
  events: WalletEventHub,
  hashQueue: MediaHashQueue,
): void {
  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/status', async (_req, reply) => {
    try {
      const status = await indexer.getStatus();
      return StatusResponseSchema.parse({ network: env.PUDIM_NETWORK, ...status });
    } catch {
      return reply.status(503).send({ error: 'Node RPC unavailable', code: 'RPC_UNAVAILABLE' });
    }
  });

  app.get('/api/address/:address/balance', async (req, reply) => {
    const parsed = AddressParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid address', code: 'BAD_ADDRESS' });

    const { address } = parsed.data;
    const valid = await rpc.validateAddress(address).catch(() => false);
    if (!valid) return reply.status(400).send({ error: 'Invalid Pudimcoin address', code: 'BAD_ADDRESS' });

    const [utxos, handle] = await Promise.all([
      indexer.getAddressUtxos(address),
      rpc.getAddressHandle(address),
    ]);

    let spendable = 0n;
    let unconfirmed = 0n;
    let immature = 0n;
    let assetProtected = 0n;

    for (const u of utxos) {
      const val = BigInt(u.valueSats);
      if (u.isAssetProtected) {
        assetProtected += val;
      } else if (u.confirmations === 0) {
        unconfirmed += val;
      } else if (!u.mature) {
        immature += val;
      } else {
        spendable += val;
      }
    }

    return BalanceResponseSchema.parse({
      address,
      spendableSats: spendable.toString(),
      unconfirmedSats: unconfirmed.toString(),
      immatureSats: immature.toString(),
      assetProtectedSats: assetProtected.toString(),
      utxoCount: utxos.length,
      handle,
    });
  });

  app.get('/api/address/:address/utxos', async (req, reply) => {
    const parsed = AddressParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid address', code: 'BAD_ADDRESS' });

    const { address } = parsed.data;
    const valid = await rpc.validateAddress(address).catch(() => false);
    if (!valid) return reply.status(400).send({ error: 'Invalid Pudimcoin address', code: 'BAD_ADDRESS' });

    const utxos = await indexer.getAddressUtxos(address);
    return UtxosResponseSchema.parse({ address, utxos });
  });

  app.get('/api/address/:address/history', async (req, reply) => {
    const parsed = AddressParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid address', code: 'BAD_ADDRESS' });

    const { address } = parsed.data;
    const valid = await rpc.validateAddress(address).catch(() => false);
    if (!valid) return reply.status(400).send({ error: 'Invalid Pudimcoin address', code: 'BAD_ADDRESS' });

    const items = await indexer.getAddressHistory(address);
    return HistoryResponseSchema.parse({ address, items });
  });

  app.get('/api/handle/:handle', async (req, reply) => {
    const parsed = HandleParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid handle', code: 'BAD_HANDLE' });

    const rec = await rpc.getHandle(parsed.data.handle);
    return ResolveHandleResponseSchema.parse({
      handle: `@${parsed.data.handle}`,
      address: rec?.active ? rec.address : null,
    });
  });

  app.get('/api/handle/:handle/check', async (req, reply) => {
    const raw = (req.params as { handle?: string }).handle ?? '';
    const cleaned = raw.trim().replace(/^@/, '').toLowerCase();
    if (cleaned.length === 0 || cleaned.length > 40) {
      return reply.status(400).send({ error: 'Invalid handle', code: 'BAD_HANDLE' });
    }
    const res = await rpc.checkHandle(cleaned);
    return CheckHandleResponseSchema.parse({
      handle: `@${res.normalized}`,
      normalized: res.normalized,
      valid: res.valid,
      available: res.available,
      burnFeeSats: BigInt(Math.round(res.burn_fee * 100_000_000)).toString(),
    });
  });

  app.get('/api/address/:address/handles', async (req, reply) => {
    const parsed = AddressParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid address', code: 'BAD_ADDRESS' });

    const { address } = parsed.data;
    const valid = await rpc.validateAddress(address).catch(() => false);
    if (!valid) return reply.status(400).send({ error: 'Invalid Pudimcoin address', code: 'BAD_ADDRESS' });

    const profile = await rpc.getProfile(address);
    const offers = indexer.getAddressHandleOffers(address);

    let owned = null;
    if (profile?.handle) {
      const hRec = await rpc.getHandle(profile.handle);
      if (hRec?.active) {
        owned = {
          handle: hRec.handle,
          name: hRec.name,
          txid: hRec.txid,
          vout: hRec.vout,
          scriptPubKeyHex: indexer.getUtxoScriptHex(hRec.txid, hRec.vout),
          registeredHeight: hRec.registered_height,
          updatedHeight: hRec.updated_height,
          hasOutgoingOffer: offers.outgoingOffer?.name === hRec.name,
        };
      }
    }

    return HandleStateResponseSchema.parse({
      address,
      owned,
      incomingOffers: offers.incomingOffers,
      outgoingOffer: offers.outgoingOffer,
    });
  });

  app.get('/api/profile/:query', async (req, reply) => {
    const query = ((req.params as { query?: string }).query ?? '').trim();
    if (!query || query.length > 100) {
      return reply.status(400).send({ error: 'Invalid profile query', code: 'BAD_QUERY' });
    }
    const profile = await rpc.getProfile(query);
    if (!profile) {
      return reply.status(404).send({ error: 'Profile not found', code: 'NOT_FOUND' });
    }
    return ProfileResponseSchema.parse({
      address: profile.address,
      handle: profile.handle && profile.handle.length > 0 ? profile.handle : null,
      bio: profile.bio ?? '',
      bioUpdatedHeight: profile.bio_updated_height ?? 0,
      nftCount: profile.nft_count ?? 0,
    });
  });

  app.get('/api/users/search', async (req) => {
    const q = ((req.query as { q?: string }).q ?? '').trim().slice(0, 100);
    const users = await rpc.searchUsers(q, 30);
    return SearchUsersResponseSchema.parse({
      query: q,
      users: users.map((u) => ({
        handle: u.handle && u.handle.length > 0 ? u.handle : null,
        address: u.address,
        bio: u.bio ?? '',
        nftCount: u.nft_count ?? 0,
      })),
    });
  });

  app.get('/api/address/:address/nfts', async (req, reply) => {
    const parsed = AddressParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid address', code: 'BAD_ADDRESS' });

    const { address } = parsed.data;
    const valid = await rpc.validateAddress(address).catch(() => false);
    if (!valid) return reply.status(400).send({ error: 'Invalid Pudimcoin address', code: 'BAD_ADDRESS' });

    const [allNfts, allCollections] = await Promise.all([rpc.listNfts(1000, 0), rpc.listCollections(1000, 0)]);

    const nfts = allNfts
      .filter((n) => n.active && n.owner_address === address)
      .map((n) => ({
        nftId: n.nft_id,
        collectionId: n.collection_id ?? '',
        name: n.name,
        description: n.description,
        uri: n.uri,
        contentHash: n.content_hash ?? '',
        ownerAddress: n.owner_address,
        ownerHandle: n.owner_handle || null,
        creatorAddress: n.creator_address,
        creatorHandle: n.creator_handle || null,
        listed: Boolean(n.listed),
        txid: n.txid,
        vout: n.vout,
        scriptPubKeyHex: indexer.getUtxoScriptHex(n.txid, n.vout),
        mintedHeight: n.minted_height,
        updatedHeight: n.updated_height,
      }));

    const collections = allCollections
      .filter((c) => c.active && c.creator_address === address)
      .map((c) => ({
        collectionId: c.collection_id,
        name: c.name,
        description: c.description,
        creatorAddress: c.creator_address,
        maxSupply: c.max_supply,
        mintedCount: c.minted_count,
        txid: c.txid,
        vout: c.vout,
        scriptPubKeyHex: indexer.getUtxoScriptHex(c.txid, c.vout),
        createdHeight: c.created_height,
        active: c.active,
      }));

    return MyNftsResponseSchema.parse({ address, nfts, collections });
  });

  app.get('/api/nft/:nftId', async (req, reply) => {
    const nftId = ((req.params as { nftId?: string }).nftId ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(nftId)) {
      return reply.status(400).send({ error: 'Invalid nftId', code: 'BAD_NFT_ID' });
    }
    const allNfts = await rpc.listNfts(1000, 0);
    const n = allNfts.find((item) => item.nft_id.toLowerCase() === nftId);
    if (!n || !n.active) {
      return reply.status(404).send({ error: 'NFT not found', code: 'NOT_FOUND' });
    }
    return NftItemSchema.parse({
      nftId: n.nft_id,
      collectionId: n.collection_id ?? '',
      name: n.name,
      description: n.description,
      uri: n.uri,
      contentHash: n.content_hash ?? '',
      ownerAddress: n.owner_address,
      ownerHandle: n.owner_handle || null,
      creatorAddress: n.creator_address,
      creatorHandle: n.creator_handle || null,
      listed: Boolean(n.listed),
      txid: n.txid,
      vout: n.vout,
      scriptPubKeyHex: indexer.getUtxoScriptHex(n.txid, n.vout),
      mintedHeight: n.minted_height,
      updatedHeight: n.updated_height,
    });
  });

  app.get('/api/tx/:txid/details', async (req, reply) => {
    const txid = ((req.params as { txid?: string }).txid ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(txid)) {
      return reply.status(400).send({ error: 'Invalid txid', code: 'BAD_TXID' });
    }
    let tx: Awaited<ReturnType<typeof rpc.getRawTransaction>>;
    try {
      const blockHash = indexer.getTxBlockHash(txid) ?? undefined;
      tx = await rpc.getRawTransaction(txid, blockHash);
    } catch {
      return reply.status(404).send({ error: 'Transaction not found', code: 'NOT_FOUND' });
    }

    let decoded = null;
    for (const vout of tx.vout) {
      const d = decodeAssetDetailsFromOpReturnHex(vout.scriptPubKey.hex);
      if (d) {
        decoded = d;
        break;
      }
    }

    const fromSet = new Set<string>();
    const toSet = new Set<string>();
    let inputSats = 0n;
    let outputSats = 0n;
    let hasAllInputs = true;

    for (const vin of tx.vin) {
      if (vin.coinbase) {
        hasAllInputs = false;
        continue;
      }
      if (!vin.txid || vin.vout === undefined) {
        hasAllInputs = false;
        continue;
      }
      const prevAddr = indexer.getUtxoAddress(vin.txid, vin.vout);
      const prevVal = indexer.getUtxoValueSats(vin.txid, vin.vout);
      if (prevAddr) fromSet.add(prevAddr);
      if (prevVal !== null) inputSats += BigInt(prevVal);
      else hasAllInputs = false;
    }

    for (const vout of tx.vout) {
      outputSats += BigInt(Math.round(vout.value * 100_000_000));
      const addr = vout.scriptPubKey.address ?? (vout.scriptPubKey.addresses?.length === 1 ? vout.scriptPubKey.addresses[0] : null);
      if (addr) toSet.add(addr);
    }

    const feeSats = hasAllInputs && inputSats >= outputSats ? (inputSats - outputSats).toString() : null;
    const isCoinbase = tx.vin.length > 0 && Boolean(tx.vin[0]?.coinbase);

    const nfts: Array<{ nftId: string; name: string; uri: string; toAddress: string | null }> = [];
    const wantedIds = decoded?.nftIds ?? (decoded?.nftId ? [decoded.nftId] : []);
    if (wantedIds.length > 0) {
      const allNfts = await rpc.listNfts(1000, 0).catch(() => []);
      const byId = new Map(allNfts.map((n) => [n.nft_id.toLowerCase(), n]));
      wantedIds.forEach((id, idx) => {
        const meta = byId.get(id.toLowerCase());
        const out = tx.vout[1 + idx];
        const toAddress = out?.scriptPubKey.address ?? (out?.scriptPubKey.addresses?.length === 1 ? out.scriptPubKey.addresses[0] : null) ?? null;
        nfts.push({
          nftId: id,
          name: meta?.name ?? id.slice(0, 12),
          uri: meta?.uri ?? '',
          toAddress,
        });
      });
    } else if (decoded?.opcode === 0x11 && decoded.name) {
      const out = tx.vout[1];
      const toAddress = out?.scriptPubKey.address ?? (out?.scriptPubKey.addresses?.length === 1 ? out.scriptPubKey.addresses[0] : null) ?? null;
      nfts.push({
        nftId: txid,
        name: decoded.name,
        uri: decoded.uri ?? '',
        toAddress,
      });
    }

    return TxDetailsResponseSchema.parse({
      txid,
      confirmations: tx.confirmations ?? 0,
      timestamp: tx.time ?? null,
      isAssetTx: decoded !== null,
      opcode: decoded?.opcode ?? null,
      label: decoded?.label ?? (isCoinbase ? 'Recompensa de mineração' : 'Transferência de PUDIM'),
      handle: decoded?.handle ?? null,
      bio: decoded?.bio ?? null,
      collectionName: decoded?.opcode === 0x10 ? (decoded.name ?? null) : null,
      priceSats: decoded?.priceSats ?? null,
      restricted: Boolean(decoded?.restricted),
      uri: decoded?.uri ?? null,
      nfts,
      feeSats,
      fromAddresses: Array.from(fromSet),
      toAddresses: Array.from(toSet),
    });
  });

  app.get('/api/marketplace', async () => {
    const rawListings = await rpc.listListings(1000, 0);
    const listings = rawListings.map((l) => {
      const ticket = indexer.getMarketTicket(l.nft_id);
      return {
        nftId: l.nft_id,
        sellerAddress: l.seller_address,
        sellerHandle: l.seller_handle || null,
        priceSats: BigInt(Math.round(l.price * 100_000_000)).toString(),
        listedHeight: l.listed_height,
        restricted: Boolean(l.restricted),
        allowedBuyers: (l.allowed_buyers ?? []).map((b) => ({
          address: b.address,
          handle: b.handle || null,
        })),
        name: l.name ?? '',
        description: l.description ?? '',
        uri: l.uri ?? '',
        contentHash: l.content_hash ?? '',
        collectionId: l.collection_id ?? '',
        collectionName: l.collection_name ?? '',
        creatorAddress: l.creator_address ?? l.seller_address,
        creatorHandle: l.creator_handle || null,
        ticketTxid: ticket?.ticket_txid ?? null,
        ticketVout: ticket?.ticket_vout ?? null,
        ticketScriptPubKeyHex: ticket ? indexer.getUtxoScriptHex(ticket.ticket_txid, ticket.ticket_vout) : null,
      };
    });
    return MarketListingsResponseSchema.parse({ listings });
  });

  app.get('/api/media', async (req, reply) => {
    const rawUrl = ((req.query as { url?: string }).url ?? '').trim();
    if (!rawUrl || rawUrl.length > 300) {
      return reply.status(400).send({ error: 'Invalid media url', code: 'BAD_URL' });
    }

    let upstream: Response;
    try {
      const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      upstream = await fetchSafeExternalMedia(rawUrl, range);
    } catch (err) {
      return reply.status(400).send({ error: err instanceof Error ? err.message : 'Blocked media URL', code: 'MEDIA_BLOCKED' });
    }

    if (!upstream.ok && upstream.status !== 206) {
      return reply.status(502).send({ error: 'Media host unavailable', code: 'MEDIA_FETCH_FAILED' });
    }

    const contentLength = Number(upstream.headers.get('content-length') ?? '0');
    if (contentLength > MAX_MEDIA_BYTES) {
      return reply.status(413).send({ error: 'Media exceeds 200 MB limit', code: 'MEDIA_TOO_LARGE' });
    }

    const safeMime = isAllowedInlineMime(upstream.headers.get('content-type'));
    if (!safeMime) {
      return reply.status(415).send({ error: 'Unsupported media type for inline preview', code: 'UNSUPPORTED_MEDIA' });
    }

    reply.header('content-type', safeMime);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('content-disposition', 'inline');
    reply.header('cache-control', 'public, max-age=86400');
    const acceptRanges = upstream.headers.get('accept-ranges');
    const contentRange = upstream.headers.get('content-range');
    if (acceptRanges) reply.header('accept-ranges', acceptRanges);
    if (contentRange) reply.header('content-range', contentRange);
    if (contentLength > 0) reply.header('content-length', String(contentLength));
    reply.status(upstream.status);

    if (req.method === 'HEAD' || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      return reply.send();
    }
    return reply.send(Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream));
  });

  app.post('/api/media/upload', async (req, reply) => {
    const file = await req.file();
    if (!file) {
      return reply.status(400).send({ error: 'Nenhum arquivo enviado.', code: 'NO_FILE' });
    }
    const buf = await file.toBuffer();
    if (buf.length === 0) {
      return reply.status(400).send({ error: 'Arquivo vazio.', code: 'EMPTY_FILE' });
    }
    if (buf.length > MAX_MEDIA_BYTES) {
      return reply.status(413).send({ error: 'Arquivo excede o limite de 200 MB.', code: 'FILE_TOO_LARGE' });
    }
    const sha256 = createHash('sha256').update(buf).digest('hex');
    try {
      const uri = await uploadToCatbox({
        data: buf,
        filename: file.filename,
        mimeType: file.mimetype,
      });
      return MediaUploadResponseSchema.parse({ uri, sha256, sizeBytes: buf.length });
    } catch (err) {
      return reply.status(502).send({
        error: err instanceof Error ? err.message : 'Falha no upload para o Catbox.',
        code: 'UPLOAD_FAILED',
      });
    }
  });

  app.post('/api/media/hash', async (req, reply) => {
    const parsed = MediaHashRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'URL inválida.', code: 'BAD_URL' });
    }
    const result = hashQueue.enqueue(parsed.data.url);
    if (!result.ok) {
      return reply.status(result.status).send({ error: result.error, code: result.code });
    }
    return reply.status(202).send(MediaHashJobResponseSchema.parse(result.job));
  });

  app.get('/api/media/hash/:jobId', async (req, reply) => {
    const jobId = ((req.params as { jobId?: string }).jobId ?? '').trim();
    if (!/^[0-9a-f]{24}$/.test(jobId)) {
      return reply.status(400).send({ error: 'ID de tarefa inválido.', code: 'BAD_JOB_ID' });
    }
    const job = hashQueue.get(jobId);
    if (!job) {
      return reply.status(404).send({ error: 'Tarefa não encontrada ou expirada.', code: 'JOB_NOT_FOUND' });
    }
    return MediaHashJobResponseSchema.parse(job);
  });

  app.get('/api/address/:address/events', async (req, reply) => {
    const parsed = AddressParamSchema.safeParse(req.params);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid address', code: 'BAD_ADDRESS' });

    const { address } = parsed.data;
    const valid = await rpc.validateAddress(address).catch(() => false);
    if (!valid) return reply.status(400).send({ error: 'Invalid Pudimcoin address', code: 'BAD_ADDRESS' });

    reply.hijack();
    const res = reply.raw;
    const subResult = events.subscribe(address, res);
    if (subResult !== 'ok') {
      const isAddr = subResult === 'address_limit';
      res.writeHead(isAddr ? 429 : 503, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          error: isAddr
            ? 'Too many active streams for this address'
            : 'Too many active event streams',
          code: isAddr ? 'SSE_ADDRESS_LIMIT' : 'SSE_LIMIT',
        }),
      );
      return;
    }

    const origin = req.headers.origin;
    const allowedOrigins = env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
    const headers: Record<string, string> = {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    };
    if (origin && allowedOrigins.includes(origin)) {
      headers['access-control-allow-origin'] = origin;
    }
    res.writeHead(200, headers);

    const status = await indexer.getStatus().catch(() => null);
    if (status) {
      res.write(`data: ${JSON.stringify({ type: 'block', nodeHeight: status.nodeHeight, indexedHeight: status.indexedHeight })}\n\n`);
    }

    req.raw.on('close', () => {
      events.unsubscribe(address, res);
    });
  });

  app.post('/api/tx/broadcast', async (req, reply) => {
    const parsed = BroadcastRequestSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid raw transaction hex', code: 'BAD_TX' });

    try {
      const txid = await rpc.sendRawTransaction(parsed.data.rawTxHex);
      void indexer.notifyTxBroadcast(txid);
      return BroadcastResponseSchema.parse({ txid });
    } catch (err) {
      const msg = err instanceof RpcError ? err.message : 'Broadcast rejected';
      return reply.status(400).send({ error: msg, code: 'BROADCAST_REJECTED' });
    }
  });
}
