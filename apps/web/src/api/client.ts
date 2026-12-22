import {
  BalanceResponseSchema,
  BroadcastResponseSchema,
  CheckHandleResponseSchema,
  HandleStateResponseSchema,
  HistoryResponseSchema,
  MarketListingsResponseSchema,
  MediaHashJobResponseSchema,
  MediaUploadResponseSchema,
  MyNftsResponseSchema,
  NftItemSchema,
  ProfileResponseSchema,
  ResolveHandleResponseSchema,
  SearchUsersResponseSchema,
  StatusResponseSchema,
  TxDetailsResponseSchema,
  UtxosResponseSchema,
  type BalanceResponse,
  type BroadcastResponse,
  type CheckHandleResponse,
  type HandleStateResponse,
  type HistoryResponse,
  type MarketListingsResponse,
  type MediaHashJobResponse,
  type MediaUploadResponse,
  type MyNftsResponse,
  type NftItem,
  type ProfileResponse,
  type ResolveHandleResponse,
  type SearchUsersResponse,
  type StatusResponse,
  type TxDetailsResponse,
  type UtxosResponse,
} from '@pudimcoin/shared';

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api';

async function requestJson<T>(
  path: string,
  schema: { parse: (data: unknown) => T },
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data: unknown = await res.json().catch(() => ({ error: 'Resposta inválida do servidor.' }));
  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Erro HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return schema.parse(data);
}

export const walletApi = {
  getStatus(): Promise<StatusResponse> {
    return requestJson('/status', StatusResponseSchema);
  },
  getBalance(address: string): Promise<BalanceResponse> {
    return requestJson(`/address/${encodeURIComponent(address)}/balance`, BalanceResponseSchema);
  },
  getUtxos(address: string): Promise<UtxosResponse> {
    return requestJson(`/address/${encodeURIComponent(address)}/utxos`, UtxosResponseSchema);
  },
  getHistory(address: string): Promise<HistoryResponse> {
    return requestJson(`/address/${encodeURIComponent(address)}/history`, HistoryResponseSchema);
  },
  resolveHandle(handle: string): Promise<ResolveHandleResponse> {
    const norm = handle.trim().replace(/^@/, '').toLowerCase();
    return requestJson(`/handle/${encodeURIComponent(norm)}`, ResolveHandleResponseSchema);
  },
  checkHandle(handle: string): Promise<CheckHandleResponse> {
    const norm = handle.trim().replace(/^@/, '').toLowerCase();
    return requestJson(`/handle/${encodeURIComponent(norm)}/check`, CheckHandleResponseSchema);
  },
  getHandleState(address: string): Promise<HandleStateResponse> {
    return requestJson(`/address/${encodeURIComponent(address)}/handles`, HandleStateResponseSchema);
  },
  getProfile(query: string): Promise<ProfileResponse> {
    return requestJson(`/profile/${encodeURIComponent(query.trim())}`, ProfileResponseSchema);
  },
  searchUsers(query: string): Promise<SearchUsersResponse> {
    return requestJson(`/users/search?q=${encodeURIComponent(query.trim())}`, SearchUsersResponseSchema);
  },
  getMyNfts(address: string): Promise<MyNftsResponse> {
    return requestJson(`/address/${encodeURIComponent(address)}/nfts`, MyNftsResponseSchema);
  },
  getNft(nftId: string): Promise<NftItem> {
    return requestJson(`/nft/${encodeURIComponent(nftId.trim().toLowerCase())}`, NftItemSchema);
  },
  getTxDetails(txid: string): Promise<TxDetailsResponse> {
    return requestJson(`/tx/${encodeURIComponent(txid.trim().toLowerCase())}/details`, TxDetailsResponseSchema);
  },
  getMarketplace(): Promise<MarketListingsResponse> {
    return requestJson('/marketplace', MarketListingsResponseSchema);
  },
  async uploadMedia(file: File): Promise<MediaUploadResponse> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_BASE}/media/upload`, {
      method: 'POST',
      body: form,
    });
    const data: unknown = await res.json().catch(() => ({ error: 'Resposta inválida do servidor.' }));
    if (!res.ok) {
      const errMsg =
        typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
          ? data.error
          : `Erro HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    return MediaUploadResponseSchema.parse(data);
  },
  enqueueMediaHash(url: string): Promise<MediaHashJobResponse> {
    return requestJson('/media/hash', MediaHashJobResponseSchema, {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },
  getMediaHashJob(jobId: string): Promise<MediaHashJobResponse> {
    return requestJson(`/media/hash/${encodeURIComponent(jobId)}`, MediaHashJobResponseSchema);
  },
  broadcast(rawTxHex: string): Promise<BroadcastResponse> {
    return requestJson('/tx/broadcast', BroadcastResponseSchema, {
      method: 'POST',
      body: JSON.stringify({ rawTxHex }),
    });
  },
};
