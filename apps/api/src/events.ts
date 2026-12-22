import type { ServerResponse } from 'node:http';

export type WalletEvent =
  | { type: 'block'; nodeHeight: number; indexedHeight: number }
  | { type: 'address_update'; reason: 'block' | 'mempool' | 'broadcast' };

export type SubscribeResult = 'ok' | 'global_limit' | 'address_limit';

export class WalletEventHub {
  private readonly listeners = new Map<string, Set<ServerResponse>>();
  private totalConnections = 0;

  constructor(
    private readonly maxConnections = 1000,
    private readonly maxPerAddress = 20,
  ) {}

  get size(): number {
    return this.totalConnections;
  }

  get subscribedAddresses(): string[] {
    return Array.from(this.listeners.keys());
  }

  hasSubscribers(address: string): boolean {
    const set = this.listeners.get(address);
    return Boolean(set && set.size > 0);
  }

  subscribe(address: string, res: ServerResponse): SubscribeResult {
    if (this.totalConnections >= this.maxConnections) return 'global_limit';
    let set = this.listeners.get(address);
    if (set && set.size >= this.maxPerAddress) return 'address_limit';
    if (!set) {
      set = new Set();
      this.listeners.set(address, set);
    }
    set.add(res);
    this.totalConnections += 1;
    return 'ok';
  }

  unsubscribe(address: string, res: ServerResponse): void {
    const set = this.listeners.get(address);
    if (!set) return;
    if (set.delete(res)) {
      this.totalConnections = Math.max(0, this.totalConnections - 1);
    }
    if (set.size === 0) {
      this.listeners.delete(address);
    }
  }

  private writeEvent(res: ServerResponse, event: WalletEvent): void {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  notifyAddresses(addresses: Iterable<string>, reason: 'block' | 'mempool' | 'broadcast'): void {
    const seen = new Set<string>();
    for (const addr of addresses) {
      if (seen.has(addr)) continue;
      seen.add(addr);
      const set = this.listeners.get(addr);
      if (!set) continue;
      const payload: WalletEvent = { type: 'address_update', reason };
      for (const res of set) this.writeEvent(res, payload);
    }
  }

  broadcastBlock(nodeHeight: number, indexedHeight: number): void {
    if (this.totalConnections === 0) return;
    const payload: WalletEvent = { type: 'block', nodeHeight, indexedHeight };
    for (const set of this.listeners.values()) {
      for (const res of set) this.writeEvent(res, payload);
    }
  }

  keepAlive(): void {
    if (this.totalConnections === 0) return;
    for (const set of this.listeners.values()) {
      for (const res of set) {
        if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
      }
    }
  }

  closeAll(): void {
    for (const set of this.listeners.values()) {
      for (const res of set) {
        if (!res.writableEnded) res.end();
      }
    }
    this.listeners.clear();
    this.totalConnections = 0;
  }
}
