import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import {
  ASSET_UTXO_VALUE,
  COINBASE_MATURITY,
  isAssetOpReturnHex,
  type TxHistoryItem,
  type Utxo,
} from '@pudimcoin/shared';
import type { WalletEventHub } from './events.js';
import type { PudimRpcClient, RpcBlock, RpcBlockTx, RpcBlockTxVout } from './rpc.js';

function pudimFloatToSats(value: number): bigint {
  return BigInt(Math.round(value * 100_000_000));
}

function extractAddress(vout: RpcBlockTxVout): string | null {
  if (vout.scriptPubKey.address) return vout.scriptPubKey.address;
  if (vout.scriptPubKey.addresses?.length === 1) return vout.scriptPubKey.addresses[0] ?? null;
  return null;
}

function txHasAssetPayload(tx: RpcBlockTx): boolean {
  return tx.vout.some((o) => isAssetOpReturnHex(o.scriptPubKey.hex));
}

interface UtxoRow {
  txid: string;
  vout: number;
  address: string;
  value_sats: string;
  script_pubkey_hex: string;
  height: number;
  coinbase: number;
  is_asset_protected: number;
}

interface HistoryRow {
  txid: string;
  amount_delta_sats: string;
  height: number;
  timestamp: number;
  is_asset_tx: number;
}

interface MempoolDelta {
  spentOutpoints: Set<string>;
  utxos: Utxo[];
  history: TxHistoryItem[];
}

export class ChainIndexer {
  private readonly db: Database.Database;
  private timer: NodeJS.Timeout | null = null;
  private syncing = false;
  private nodeHeight = 0;
  private indexedHeight = -1;
  private lastFeeRate = 10;
  private lastFeeAt = 0;
  private seenMempoolTxids = new Set<string>();
  private keepAliveTimer: NodeJS.Timeout | null = null;

  constructor(
    sqlitePath: string,
    private readonly rpc: PudimRpcClient,
    private readonly intervalMs: number,
    private readonly events?: WalletEventHub,
  ) {
    mkdirSync(dirname(sqlitePath), { recursive: true });
    this.db = new Database(sqlitePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.initSchema();
    const row = this.db.prepare('SELECT MAX(height) as h FROM blocks').get() as { h: number | null };
    this.indexedHeight = row.h ?? -1;
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS blocks (
        height INTEGER PRIMARY KEY,
        hash TEXT NOT NULL,
        time INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS utxos (
        txid TEXT NOT NULL,
        vout INTEGER NOT NULL,
        address TEXT NOT NULL,
        value_sats TEXT NOT NULL,
        script_pubkey_hex TEXT NOT NULL,
        height INTEGER NOT NULL,
        coinbase INTEGER NOT NULL DEFAULT 0,
        is_asset_protected INTEGER NOT NULL DEFAULT 0,
        spent_txid TEXT,
        spent_height INTEGER,
        PRIMARY KEY (txid, vout)
      );
      CREATE INDEX IF NOT EXISTS idx_utxos_addr_unspent ON utxos(address) WHERE spent_txid IS NULL;
      CREATE INDEX IF NOT EXISTS idx_utxos_height ON utxos(height);
      CREATE INDEX IF NOT EXISTS idx_utxos_spent_height ON utxos(spent_height) WHERE spent_height IS NOT NULL;

      CREATE TABLE IF NOT EXISTS tx_history (
        txid TEXT NOT NULL,
        address TEXT NOT NULL,
        amount_delta_sats TEXT NOT NULL,
        height INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        is_asset_tx INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (txid, address)
      );
      CREATE INDEX IF NOT EXISTS idx_history_addr_height ON tx_history(address, height DESC);
      CREATE INDEX IF NOT EXISTS idx_history_height ON tx_history(height);
    `);
  }

  start(): void {
    if (this.timer) return;
    void this.syncTick();
    this.timer = setInterval(() => {
      void this.syncTick();
    }, this.intervalMs);
    if (this.events) {
      this.keepAliveTimer = setInterval(() => {
        this.events?.keepAlive();
      }, 25_000);
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    this.events?.closeAll();
    this.db.close();
  }

  async getStatus() {
    const now = Date.now();
    if (now - this.lastFeeAt > 30_000) {
      this.lastFeeRate = await this.rpc.estimateFeeRateSatPerVbyte();
      this.lastFeeAt = now;
    }
    return {
      nodeHeight: this.nodeHeight,
      indexedHeight: Math.max(0, this.indexedHeight),
      synced: this.nodeHeight > 0 && this.indexedHeight >= this.nodeHeight,
      suggestedFeeRateSatPerVbyte: this.lastFeeRate,
      coinbaseMaturity: COINBASE_MATURITY,
    };
  }

  private async syncTick(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    try {
      const tipHeight = await this.rpc.getBlockCount();
      const tipChanged = tipHeight !== this.nodeHeight;
      this.nodeHeight = tipHeight;
      const touched = new Set<string>();

      // Roll back orphaned blocks before indexing forward.
      while (this.indexedHeight >= 0) {
        const local = this.db.prepare('SELECT hash FROM blocks WHERE height = ?').get(this.indexedHeight) as
          | { hash: string }
          | undefined;
        if (!local) break;
        const remoteHash = await this.rpc.getBlockHash(this.indexedHeight);
        if (remoteHash === local.hash) break;
        for (const addr of this.rollbackBlock(this.indexedHeight)) touched.add(addr);
        this.indexedHeight -= 1;
      }

      const maxBatch = 200;
      let processed = 0;
      while (this.indexedHeight < tipHeight && processed < maxBatch) {
        const nextHeight = this.indexedHeight + 1;
        const hash = await this.rpc.getBlockHash(nextHeight);
        const block = await this.rpc.getBlock(hash);
        for (const addr of this.indexBlock(block)) touched.add(addr);
        this.indexedHeight = nextHeight;
        processed += 1;
      }

      if (this.events && (processed > 0 || tipChanged)) {
        this.events.broadcastBlock(this.nodeHeight, Math.max(0, this.indexedHeight));
      }
      if (this.events && touched.size > 0) {
        this.events.notifyAddresses(touched, 'block');
      }

      if (this.events && this.events.size > 0) {
        await this.scanMempoolForSubscribers();
      }
    } catch (err) {
      console.error('[indexer] sync error:', err instanceof Error ? err.message : err);
    } finally {
      this.syncing = false;
    }
  }

  private rollbackBlock(height: number): Set<string> {
    const affected = new Set<string>();
    const tx = this.db.transaction(() => {
      const histRows = this.db.prepare('SELECT DISTINCT address FROM tx_history WHERE height = ?').all(height) as Array<{
        address: string;
      }>;
      for (const r of histRows) affected.add(r.address);
      this.db.prepare('UPDATE utxos SET spent_txid = NULL, spent_height = NULL WHERE spent_height = ?').run(height);
      this.db.prepare('DELETE FROM utxos WHERE height = ?').run(height);
      this.db.prepare('DELETE FROM tx_history WHERE height = ?').run(height);
      this.db.prepare('DELETE FROM blocks WHERE height = ?').run(height);
    });
    tx();
    return affected;
  }

  private indexBlock(block: RpcBlock): Set<string> {
    const touched = new Set<string>();
    const insertBlock = this.db.prepare('INSERT OR REPLACE INTO blocks(height, hash, time) VALUES (?, ?, ?)');
    const findUtxo = this.db.prepare('SELECT address, value_sats FROM utxos WHERE txid = ? AND vout = ?');
    const markSpent = this.db.prepare('UPDATE utxos SET spent_txid = ?, spent_height = ? WHERE txid = ? AND vout = ?');
    const insertUtxo = this.db.prepare(`
      INSERT OR REPLACE INTO utxos(
        txid, vout, address, value_sats, script_pubkey_hex, height, coinbase, is_asset_protected, spent_txid, spent_height
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
    `);
    const insertHistory = this.db.prepare(`
      INSERT OR REPLACE INTO tx_history(txid, address, amount_delta_sats, height, timestamp, is_asset_tx)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const apply = this.db.transaction(() => {
      insertBlock.run(block.height, block.hash, block.time);

      for (const tx of block.tx) {
        const isAssetTx = txHasAssetPayload(tx);
        const isCoinbase = tx.vin.length > 0 && Boolean(tx.vin[0]?.coinbase);
        const deltas = new Map<string, bigint>();

        for (const vin of tx.vin) {
          if (!vin.txid || vin.vout === undefined) continue;
          const prev = findUtxo.get(vin.txid, vin.vout) as { address: string; value_sats: string } | undefined;
          if (prev) {
            markSpent.run(tx.txid, block.height, vin.txid, vin.vout);
            deltas.set(prev.address, (deltas.get(prev.address) ?? 0n) - BigInt(prev.value_sats));
          }
        }

        for (const vout of tx.vout) {
          const addr = extractAddress(vout);
          if (!addr) continue;
          const sats = pudimFloatToSats(vout.value);
          // Any 10,000-sat output created by a PDM\0 tx is treated as a protected asset UTXO.
          const isAssetProtected = isAssetTx && sats === ASSET_UTXO_VALUE ? 1 : 0;
          insertUtxo.run(
            tx.txid,
            vout.n,
            addr,
            sats.toString(),
            vout.scriptPubKey.hex,
            block.height,
            isCoinbase ? 1 : 0,
            isAssetProtected,
          );
          deltas.set(addr, (deltas.get(addr) ?? 0n) + sats);
        }

        for (const [addr, delta] of deltas) {
          insertHistory.run(tx.txid, addr, delta.toString(), block.height, block.time, isAssetTx ? 1 : 0);
          touched.add(addr);
        }
      }
    });
    apply();
    return touched;
  }

  async notifyTxBroadcast(txid: string): Promise<void> {
    if (!this.events || this.events.size === 0) return;
    let tx: RpcBlockTx;
    try {
      tx = await this.rpc.getRawTransaction(txid);
    } catch {
      return;
    }

    const findUtxo = this.db.prepare('SELECT address FROM utxos WHERE txid = ? AND vout = ?');
    const touched = new Set<string>();
    for (const vin of tx.vin) {
      if (!vin.txid || vin.vout === undefined) continue;
      const prev = findUtxo.get(vin.txid, vin.vout) as { address: string } | undefined;
      if (prev && this.events.hasSubscribers(prev.address)) touched.add(prev.address);
    }
    for (const vout of tx.vout) {
      const addr = extractAddress(vout);
      if (addr && this.events.hasSubscribers(addr)) touched.add(addr);
    }
    this.seenMempoolTxids.add(txid);
    if (touched.size > 0) {
      this.events.notifyAddresses(touched, 'broadcast');
    }
  }

  private async scanMempoolForSubscribers(): Promise<void> {
    if (!this.events || this.events.size === 0) return;
    let txids: string[];
    try {
      txids = await this.rpc.getRawMempool();
    } catch {
      return;
    }

    const currentSet = new Set(txids);
    const findUtxo = this.db.prepare('SELECT address FROM utxos WHERE txid = ? AND vout = ?');
    const touched = new Set<string>();

    for (const txid of txids) {
      if (this.seenMempoolTxids.has(txid)) continue;
      let tx: RpcBlockTx;
      try {
        tx = await this.rpc.getRawTransaction(txid);
      } catch {
        continue;
      }

      for (const vin of tx.vin) {
        if (!vin.txid || vin.vout === undefined) continue;
        const prev = findUtxo.get(vin.txid, vin.vout) as { address: string } | undefined;
        if (prev && this.events.hasSubscribers(prev.address)) touched.add(prev.address);
      }
      for (const vout of tx.vout) {
        const addr = extractAddress(vout);
        if (addr && this.events.hasSubscribers(addr)) touched.add(addr);
      }
    }

    this.seenMempoolTxids = currentSet;
    if (touched.size > 0) {
      this.events.notifyAddresses(touched, 'mempool');
    }
  }

  private async getMempoolDelta(address: string): Promise<MempoolDelta> {
    const spentOutpoints = new Set<string>();
    const utxos: Utxo[] = [];
    const history: TxHistoryItem[] = [];

    let txids: string[] = [];
    try {
      txids = await this.rpc.getRawMempool();
    } catch {
      return { spentOutpoints, utxos, history };
    }

    const findUtxo = this.db.prepare('SELECT address, value_sats FROM utxos WHERE txid = ? AND vout = ?');

    for (const txid of txids) {
      let tx: RpcBlockTx & { time?: number };
      try {
        tx = await this.rpc.getRawTransaction(txid);
      } catch {
        continue;
      }

      const isAssetTx = txHasAssetPayload(tx);
      let delta = 0n;
      let touched = false;

      for (const vin of tx.vin) {
        if (!vin.txid || vin.vout === undefined) continue;
        const prev = findUtxo.get(vin.txid, vin.vout) as { address: string; value_sats: string } | undefined;
        if (prev && prev.address === address) {
          spentOutpoints.add(`${vin.txid}:${vin.vout}`);
          delta -= BigInt(prev.value_sats);
          touched = true;
        }
      }

      for (const vout of tx.vout) {
        const addr = extractAddress(vout);
        if (addr !== address) continue;
        const sats = pudimFloatToSats(vout.value);
        delta += sats;
        touched = true;
        utxos.push({
          txid: tx.txid,
          vout: vout.n,
          valueSats: sats.toString(),
          scriptPubKeyHex: vout.scriptPubKey.hex,
          height: null,
          confirmations: 0,
          coinbase: false,
          mature: false,
          isAssetProtected: isAssetTx && sats === ASSET_UTXO_VALUE,
        });
      }

      if (touched) {
        history.push({
          txid: tx.txid,
          direction: delta > 0n ? 'in' : delta < 0n ? 'out' : 'self',
          amountDeltaSats: delta.toString(),
          height: null,
          timestamp: tx.time ?? Math.floor(Date.now() / 1000),
          confirmations: 0,
          isAssetTx,
        });
      }
    }

    return { spentOutpoints, utxos, history };
  }

  async getAddressUtxos(address: string): Promise<Utxo[]> {
    const rows = this.db
      .prepare(
        `SELECT txid, vout, address, value_sats, script_pubkey_hex, height, coinbase, is_asset_protected
         FROM utxos WHERE address = ? AND spent_txid IS NULL ORDER BY height ASC`,
      )
      .all(address) as UtxoRow[];

    const mempool = await this.getMempoolDelta(address);
    const tip = Math.max(this.nodeHeight, this.indexedHeight, 0);

    const confirmed: Utxo[] = rows
      .filter((r) => !mempool.spentOutpoints.has(`${r.txid}:${r.vout}`))
      .map((r) => {
        const confirmations = Math.max(1, tip - r.height + 1);
        const coinbase = r.coinbase === 1;
        return {
          txid: r.txid,
          vout: r.vout,
          valueSats: r.value_sats,
          scriptPubKeyHex: r.script_pubkey_hex,
          height: r.height,
          confirmations,
          coinbase,
          mature: !coinbase || confirmations >= COINBASE_MATURITY,
          isAssetProtected: r.is_asset_protected === 1,
        };
      });

    return [...confirmed, ...mempool.utxos];
  }

  async getAddressHistory(address: string, limit = 50): Promise<TxHistoryItem[]> {
    const rows = this.db
      .prepare(
        `SELECT txid, amount_delta_sats, height, timestamp, is_asset_tx
         FROM tx_history WHERE address = ? ORDER BY height DESC LIMIT ?`,
      )
      .all(address, limit) as HistoryRow[];

    const mempool = await this.getMempoolDelta(address);
    const tip = Math.max(this.nodeHeight, this.indexedHeight, 0);

    const confirmed: TxHistoryItem[] = rows.map((r) => {
      const delta = BigInt(r.amount_delta_sats);
      return {
        txid: r.txid,
        direction: delta > 0n ? 'in' : delta < 0n ? 'out' : 'self',
        amountDeltaSats: r.amount_delta_sats,
        height: r.height,
        timestamp: r.timestamp,
        confirmations: Math.max(1, tip - r.height + 1),
        isAssetTx: r.is_asset_tx === 1,
      };
    });

    return [...mempool.history, ...confirmed].slice(0, limit);
  }
}
