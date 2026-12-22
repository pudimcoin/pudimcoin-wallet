import { z } from 'zod';

export const NetworkIdSchema = z.enum(['mainnet', 'testnet', 'regtest']);

export const AddressParamSchema = z.object({
  address: z.string().trim().min(14).max(100),
});

export const HandleParamSchema = z.object({
  handle: z
    .string()
    .trim()
    .transform((v) => v.replace(/^@/, '').toLowerCase())
    .refine((v) => /^[a-z0-9_.-]{3,30}$/.test(v), 'Invalid handle format'),
});

export const HexHashSchema = z.string().regex(/^[0-9a-fA-F]{64}$/);
export const RawTxHexSchema = z.string().regex(/^[0-9a-fA-F]+$/).min(20).max(200_000);

export const StatusResponseSchema = z.object({
  network: NetworkIdSchema,
  nodeHeight: z.number().int().nonnegative(),
  indexedHeight: z.number().int().nonnegative(),
  synced: z.boolean(),
  suggestedFeeRateSatPerVbyte: z.number().positive(),
  coinbaseMaturity: z.number().int().positive(),
});

export const UtxoSchema = z.object({
  txid: HexHashSchema,
  vout: z.number().int().nonnegative(),
  valueSats: z.string().regex(/^\d+$/),
  scriptPubKeyHex: z.string().regex(/^[0-9a-fA-F]+$/),
  height: z.number().int().nonnegative().nullable(),
  confirmations: z.number().int().nonnegative(),
  coinbase: z.boolean(),
  mature: z.boolean(),
  isAssetProtected: z.boolean(),
});

export const BalanceResponseSchema = z.object({
  address: z.string(),
  spendableSats: z.string().regex(/^\d+$/),
  unconfirmedSats: z.string().regex(/^\d+$/),
  immatureSats: z.string().regex(/^\d+$/),
  assetProtectedSats: z.string().regex(/^\d+$/),
  utxoCount: z.number().int().nonnegative(),
  handle: z.string().nullable(),
});

export const UtxosResponseSchema = z.object({
  address: z.string(),
  utxos: z.array(UtxoSchema),
});

export const TxHistoryItemSchema = z.object({
  txid: HexHashSchema,
  direction: z.enum(['in', 'out', 'self']),
  amountDeltaSats: z.string().regex(/^-?\d+$/),
  height: z.number().int().nonnegative().nullable(),
  timestamp: z.number().int().nonnegative().nullable(),
  confirmations: z.number().int().nonnegative(),
  isAssetTx: z.boolean(),
});

export const HistoryResponseSchema = z.object({
  address: z.string(),
  items: z.array(TxHistoryItemSchema),
});

export const BroadcastRequestSchema = z.object({
  rawTxHex: RawTxHexSchema,
});

export const BroadcastResponseSchema = z.object({
  txid: HexHashSchema,
});

export const ResolveHandleResponseSchema = z.object({
  handle: z.string(),
  address: z.string().nullable(),
});

export const ApiErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});

export type StatusResponse = z.infer<typeof StatusResponseSchema>;
export type Utxo = z.infer<typeof UtxoSchema>;
export type BalanceResponse = z.infer<typeof BalanceResponseSchema>;
export type UtxosResponse = z.infer<typeof UtxosResponseSchema>;
export type TxHistoryItem = z.infer<typeof TxHistoryItemSchema>;
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;
export type BroadcastRequest = z.infer<typeof BroadcastRequestSchema>;
export type BroadcastResponse = z.infer<typeof BroadcastResponseSchema>;
export type ResolveHandleResponse = z.infer<typeof ResolveHandleResponseSchema>;
