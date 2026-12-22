export class RpcError extends Error {
  constructor(
    message: string,
    public readonly code?: number,
  ) {
    super(message);
  }
}

export interface RpcBlockTxVout {
  value: number;
  n: number;
  scriptPubKey: {
    hex: string;
    type: string;
    address?: string;
    addresses?: string[];
  };
}

export interface RpcBlockTxVin {
  coinbase?: string;
  txid?: string;
  vout?: number;
}

export interface RpcBlockTx {
  txid: string;
  vin: RpcBlockTxVin[];
  vout: RpcBlockTxVout[];
}

export interface RpcBlock {
  hash: string;
  height: number;
  time: number;
  tx: RpcBlockTx[];
}

export interface RpcHandleResult {
  handle: string;
  name: string;
  address: string;
  txid: string;
  vout: number;
  registered_height: number;
  updated_height: number;
  active: boolean;
}

export interface RpcCheckHandleResult {
  normalized: string;
  valid: boolean;
  available: boolean;
  burn_fee: number;
}

export interface RpcProfileResult {
  address: string;
  handle?: string;
  has_handle?: boolean;
  bio?: string;
  bio_updated_height?: number;
  nft_count?: number;
}

export interface RpcSearchUserItem {
  handle: string;
  address: string;
  bio: string;
  nft_count: number;
}

export interface RpcCollectionItem {
  collection_id: string;
  name: string;
  description: string;
  creator_address: string;
  max_supply: number;
  minted_count: number;
  txid: string;
  vout: number;
  created_height: number;
  active: boolean;
}

export interface RpcNftItem {
  nft_id: string;
  collection_id: string;
  name: string;
  description: string;
  uri: string;
  content_hash: string;
  owner_address: string;
  creator_address: string;
  owner_handle: string;
  creator_handle: string;
  listed: boolean;
  txid: string;
  vout: number;
  minted_height: number;
  updated_height: number;
  active: boolean;
}

export interface RpcListingItem {
  nft_id: string;
  seller_address: string;
  seller_handle: string;
  price: number;
  listed_height: number;
  restricted: boolean;
  allowed_buyers: Array<{ address: string; handle: string }>;
  name?: string;
  description?: string;
  uri?: string;
  content_hash?: string;
  collection_id?: string;
  collection_name?: string;
  creator_address?: string;
  creator_handle?: string;
}

export class PudimRpcClient {
  private readonly authHeader: string;
  private nextId = 1;

  constructor(
    private readonly url: string,
    user: string,
    pass: string,
  ) {
    this.authHeader = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  }

  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const id = this.nextId++;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: this.authHeader,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: controller.signal,
      });
      const json = (await res.json()) as {
        result?: T;
        error?: { code: number; message: string } | null;
      };
      if (json.error) {
        throw new RpcError(json.error.message, json.error.code);
      }
      if (!res.ok) {
        throw new RpcError(`RPC HTTP ${res.status}`);
      }
      return json.result as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  getBlockCount(): Promise<number> {
    return this.call<number>('getblockcount');
  }

  getBlockHash(height: number): Promise<string> {
    return this.call<string>('getblockhash', [height]);
  }

  getBlock(hash: string): Promise<RpcBlock> {
    return this.call<RpcBlock>('getblock', [hash, 2]);
  }

  getRawMempool(): Promise<string[]> {
    return this.call<string[]>('getrawmempool');
  }

  getRawTransaction(
    txid: string,
    blockHash?: string,
  ): Promise<RpcBlockTx & { confirmations?: number; time?: number }> {
    const params: unknown[] = blockHash ? [txid, true, blockHash] : [txid, true];
    return this.call('getrawtransaction', params);
  }

  sendRawTransaction(rawTxHex: string): Promise<string> {
    return this.call<string>('sendrawtransaction', [rawTxHex]);
  }

  async estimateFeeRateSatPerVbyte(): Promise<number> {
    try {
      const res = await this.call<{ feerate?: number }>('estimatesmartfee', [6]);
      if (res.feerate && res.feerate > 0) {
        return Math.max(1, Math.ceil((res.feerate * 100_000_000) / 1000));
      }
    } catch {
      // Fallback below when the node lacks enough fee history (e.g. fresh mainnet/regtest).
    }
    return 10;
  }

  async validateAddress(address: string): Promise<boolean> {
    const res = await this.call<{ isvalid: boolean }>('validateaddress', [address]);
    return res.isvalid;
  }

  async getHandle(handle: string): Promise<RpcHandleResult | null> {
    try {
      return await this.call<RpcHandleResult>('gethandle', [handle]);
    } catch (err) {
      if (err instanceof RpcError && err.code === -5) return null;
      throw err;
    }
  }

  async checkHandle(handle: string): Promise<RpcCheckHandleResult> {
    return this.call<RpcCheckHandleResult>('checkhandle', [handle]);
  }

  async getProfile(query: string): Promise<RpcProfileResult | null> {
    try {
      return await this.call<RpcProfileResult>('getprofile', [query]);
    } catch (err) {
      if (err instanceof RpcError && err.code === -5) return null;
      throw err;
    }
  }

  async searchUsers(query: string, count = 30): Promise<RpcSearchUserItem[]> {
    return this.call<RpcSearchUserItem[]>('searchusers', [query, count]);
  }

  async listNfts(count = 1000, skip = 0): Promise<RpcNftItem[]> {
    return this.call<RpcNftItem[]>('listnfts', [count, skip]);
  }

  async listCollections(count = 1000, skip = 0): Promise<RpcCollectionItem[]> {
    return this.call<RpcCollectionItem[]>('listcollections', [count, skip]);
  }

  async listListings(count = 1000, skip = 0): Promise<RpcListingItem[]> {
    return this.call<RpcListingItem[]>('listlistings', [count, skip]);
  }

  async getAddressHandle(address: string): Promise<string | null> {
    try {
      const res = await this.call<RpcProfileResult>('getprofile', [address]);
      return res.handle && res.handle.length > 0 ? res.handle : null;
    } catch (err) {
      if (err instanceof RpcError && err.code === -5) return null;
      return null;
    }
  }
}
