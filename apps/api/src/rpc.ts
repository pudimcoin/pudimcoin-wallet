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
  address: string;
  active: boolean;
}

export interface RpcProfileResult {
  address: string;
  handle?: string;
  has_handle?: boolean;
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
