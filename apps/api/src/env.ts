import { NetworkIdSchema } from '@pudimcoin/shared';
import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('0.0.0.0'),
  PUDIM_NETWORK: NetworkIdSchema.default('mainnet'),
  PUDIM_RPC_URL: z.string().url().default('http://127.0.0.1:9332'),
  PUDIM_RPC_USER: z.string().min(1),
  PUDIM_RPC_PASS: z.string().min(1),
  SQLITE_PATH: z.string().default('./data/wallet-index.db'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  INDEXER_INTERVAL_MS: z.coerce.number().int().min(500).max(60000).default(3000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(10).max(10000).default(120),
  MAX_SSE_CONNECTIONS: z.coerce.number().int().min(10).max(50000).default(1000),
  MAX_SSE_PER_ADDRESS: z.coerce.number().int().min(1).max(50).default(20),
  HASH_QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  HASH_QUEUE_MAX_PENDING: z.coerce.number().int().min(1).max(100).default(10),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(): AppEnv {
  return EnvSchema.parse(process.env);
}
