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

  getRawTransaction(txid: string): Promise<RpcBlockTx & { confirmations?: number; time?: number }> {
    return this.call('getrawtransaction', [txid, true]);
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
