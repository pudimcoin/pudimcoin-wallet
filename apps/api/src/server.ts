import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { MAX_MEDIA_BYTES } from './media.js';
import { loadEnv } from './env.js';
import { WalletEventHub } from './events.js';
import { MediaHashQueue } from './hashQueue.js';
import { ChainIndexer } from './indexer.js';
import { registerRoutes } from './routes.js';
import { PudimRpcClient } from './rpc.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const app = Fastify({
    logger: true,
    bodyLimit: 256 * 1024,
    trustProxy: true,
  });

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  await app.register(cors, {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'OPTIONS'],
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: '1 minute',
  });

  await app.register(multipart, {
    limits: {
      fileSize: MAX_MEDIA_BYTES,
      files: 1,
    },
  });

  const rpc = new PudimRpcClient(env.PUDIM_RPC_URL, env.PUDIM_RPC_USER, env.PUDIM_RPC_PASS);
  const events = new WalletEventHub(env.MAX_SSE_CONNECTIONS, env.MAX_SSE_PER_ADDRESS);
  const hashQueue = new MediaHashQueue(env.HASH_QUEUE_CONCURRENCY, env.HASH_QUEUE_MAX_PENDING);
  const indexer = new ChainIndexer(env.SQLITE_PATH, rpc, env.INDEXER_INTERVAL_MS, events);
  indexer.start();

  registerRoutes(app, env, rpc, indexer, events, hashQueue);

  app.setErrorHandler((err, _req, reply) => {
    app.log.error(err);
    return reply.status(500).send({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
  });

  const shutdown = async () => {
    indexer.stop();
    await hashQueue.shutdown();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
