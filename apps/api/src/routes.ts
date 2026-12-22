import type { FastifyInstance } from 'fastify';
import {
  AddressParamSchema,
  BalanceResponseSchema,
  BroadcastRequestSchema,
  BroadcastResponseSchema,
  CheckHandleResponseSchema,
  HandleParamSchema,
  HandleStateResponseSchema,
  HistoryResponseSchema,
  ProfileResponseSchema,
  ResolveHandleResponseSchema,
  SearchUsersResponseSchema,
  StatusResponseSchema,
  UtxosResponseSchema,
} from '@pudimcoin/shared';
import type { AppEnv } from './env.js';
import type { WalletEventHub } from './events.js';
import type { ChainIndexer } from './indexer.js';
import { RpcError, type PudimRpcClient } from './rpc.js';

export function registerRoutes(
  app: FastifyInstance,
  env: AppEnv,
  rpc: PudimRpcClient,
  indexer: ChainIndexer,
  events: WalletEventHub,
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
