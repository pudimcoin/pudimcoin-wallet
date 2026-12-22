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

export const CheckHandleResponseSchema = z.object({
  handle: z.string(),
  normalized: z.string(),
  valid: z.boolean(),
  available: z.boolean(),
  burnFeeSats: z.string().regex(/^\d+$/),
});

export const HandleOfferSchema = z.object({
  handle: z.string(),
  name: z.string(),
  fromAddress: z.string(),
  toAddress: z.string(),
  ownerTxid: HexHashSchema,
  ownerVout: z.number().int().nonnegative(),
  ownerScriptPubKeyHex: z.string().regex(/^[0-9a-fA-F]+$/).nullable(),
  offerTxid: HexHashSchema,
  offerVout: z.number().int().nonnegative(),
  offerScriptPubKeyHex: z.string().regex(/^[0-9a-fA-F]+$/).nullable(),
  height: z.number().int().nonnegative().nullable(),
  pending: z.boolean(),
});

export const HandleStateResponseSchema = z.object({
  address: z.string(),
  owned: z
    .object({
      handle: z.string(),
      name: z.string(),
      txid: HexHashSchema,
      vout: z.number().int().nonnegative(),
      scriptPubKeyHex: z.string().regex(/^[0-9a-fA-F]+$/).nullable(),
      registeredHeight: z.number().int().nonnegative(),
      updatedHeight: z.number().int().nonnegative(),
      hasOutgoingOffer: z.boolean(),
    })
    .nullable(),
  incomingOffers: z.array(HandleOfferSchema),
  outgoingOffer: HandleOfferSchema.nullable(),
});

export const ProfileResponseSchema = z.object({
  address: z.string(),
  handle: z.string().nullable(),
  bio: z.string(),
  bioUpdatedHeight: z.number().int().nonnegative(),
  nftCount: z.number().int().nonnegative(),
});

export const UserSearchItemSchema = z.object({
  handle: z.string().nullable(),
  address: z.string(),
  bio: z.string(),
  nftCount: z.number().int().nonnegative(),
});

export const SearchUsersResponseSchema = z.object({
  query: z.string(),
  users: z.array(UserSearchItemSchema),
});

export const CollectionItemSchema = z.object({
  collectionId: HexHashSchema,
  name: z.string(),
  description: z.string(),
  creatorAddress: z.string(),
  maxSupply: z.number().int().nonnegative(),
  mintedCount: z.number().int().nonnegative(),
  txid: HexHashSchema,
  vout: z.number().int().nonnegative(),
  scriptPubKeyHex: z.string().regex(/^[0-9a-fA-F]+$/).nullable(),
  createdHeight: z.number().int().nonnegative(),
  active: z.boolean(),
});

export const NftItemSchema = z.object({
  nftId: HexHashSchema,
  collectionId: z.string(),
  name: z.string(),
  description: z.string(),
  uri: z.string(),
  contentHash: z.string(),
  ownerAddress: z.string(),
  ownerHandle: z.string().nullable(),
  creatorAddress: z.string(),
  creatorHandle: z.string().nullable(),
  listed: z.boolean(),
  txid: HexHashSchema,
  vout: z.number().int().nonnegative(),
  scriptPubKeyHex: z.string().regex(/^[0-9a-fA-F]+$/).nullable(),
  mintedHeight: z.number().int().nonnegative(),
  updatedHeight: z.number().int().nonnegative(),
});

export const AllowedBuyerSchema = z.object({
  address: z.string(),
  handle: z.string().nullable(),
});

export const MarketListingItemSchema = z.object({
  nftId: HexHashSchema,
  sellerAddress: z.string(),
  sellerHandle: z.string().nullable(),
  priceSats: z.string().regex(/^\d+$/),
  listedHeight: z.number().int().nonnegative(),
  restricted: z.boolean(),
  allowedBuyers: z.array(AllowedBuyerSchema),
  name: z.string(),
  description: z.string(),
  uri: z.string(),
  contentHash: z.string(),
  collectionId: z.string(),
  collectionName: z.string(),
  creatorAddress: z.string(),
  creatorHandle: z.string().nullable(),
  ticketTxid: HexHashSchema.nullable(),
  ticketVout: z.number().int().nonnegative().nullable(),
  ticketScriptPubKeyHex: z.string().regex(/^[0-9a-fA-F]+$/).nullable(),
});

export const MyNftsResponseSchema = z.object({
  address: z.string(),
  nfts: z.array(NftItemSchema),
  collections: z.array(CollectionItemSchema),
});

export const MarketListingsResponseSchema = z.object({
  listings: z.array(MarketListingItemSchema),
});

export const MediaUploadResponseSchema = z.object({
  uri: z.string().url(),
  sha256: HexHashSchema,
  sizeBytes: z.number().int().nonnegative(),
});

export const MediaHashRequestSchema = z.object({
  url: z.string().trim().min(8).max(500),
});

export const MediaHashJobStatusSchema = z.enum(['queued', 'downloading', 'done', 'error']);

export const MediaHashJobResponseSchema = z.object({
  jobId: z.string().min(8).max(64),
  status: MediaHashJobStatusSchema,
  position: z.number().int().nonnegative(),
  bytesRead: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative().nullable(),
  sha256: HexHashSchema.nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  error: z.string().nullable(),
  errorCode: z.string().nullable(),
});

export const TxDetailNftSchema = z.object({
  nftId: HexHashSchema,
  name: z.string(),
  uri: z.string(),
  toAddress: z.string().nullable(),
});

export const TxDetailsResponseSchema = z.object({
  txid: HexHashSchema,
  confirmations: z.number().int().nonnegative(),
  timestamp: z.number().int().nonnegative().nullable(),
  isAssetTx: z.boolean(),
  opcode: z.number().int().nonnegative().nullable(),
  label: z.string(),
  handle: z.string().nullable(),
  bio: z.string().nullable(),
  collectionName: z.string().nullable(),
  priceSats: z.string().regex(/^\d+$/).nullable(),
  restricted: z.boolean(),
  uri: z.string().nullable(),
  nfts: z.array(TxDetailNftSchema),
  feeSats: z.string().regex(/^\d+$/).nullable(),
  fromAddresses: z.array(z.string()),
  toAddresses: z.array(z.string()),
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
export type CheckHandleResponse = z.infer<typeof CheckHandleResponseSchema>;
export type HandleOffer = z.infer<typeof HandleOfferSchema>;
export type HandleStateResponse = z.infer<typeof HandleStateResponseSchema>;
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;
export type UserSearchItem = z.infer<typeof UserSearchItemSchema>;
export type SearchUsersResponse = z.infer<typeof SearchUsersResponseSchema>;
export type CollectionItem = z.infer<typeof CollectionItemSchema>;
export type NftItem = z.infer<typeof NftItemSchema>;
export type MarketListingItem = z.infer<typeof MarketListingItemSchema>;
export type MyNftsResponse = z.infer<typeof MyNftsResponseSchema>;
export type MarketListingsResponse = z.infer<typeof MarketListingsResponseSchema>;
export type MediaUploadResponse = z.infer<typeof MediaUploadResponseSchema>;
export type MediaHashRequest = z.infer<typeof MediaHashRequestSchema>;
export type MediaHashJobStatus = z.infer<typeof MediaHashJobStatusSchema>;
export type MediaHashJobResponse = z.infer<typeof MediaHashJobResponseSchema>;
export type TxDetailNft = z.infer<typeof TxDetailNftSchema>;
export type TxDetailsResponse = z.infer<typeof TxDetailsResponseSchema>;
