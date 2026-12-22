import { useMemo, useState } from 'react';
import { ExternalLink, Lock, Search, ShoppingBag, X } from 'lucide-react';
import type { MarketListingItem, Utxo } from '@pudimcoin/shared';
import { walletApi } from '../api/client';
import { formatPudim, shortenAddress } from '../lib/format';
import { buildMarketBuyTx, type DerivedAccount } from '../lib/wallet';
import { Button } from './Button';
import { Card } from './Card';
import { NftPreview, normalizeSafeMediaUrl } from './NftPreview';

interface MarketplaceTabProps {
  account: DerivedAccount;
  utxos: Utxo[];
  listings: MarketListingItem[];
  feeRateSatPerVbyte: number;
  onRefresh: () => Promise<void>;
}

export function MarketplaceTab({ account, utxos, listings, feeRateSatPerVbyte, onRefresh }: MarketplaceTabProps) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'recent' | 'cheap' | 'expensive'>('recent');
  const [selected, setSelected] = useState<MarketListingItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const arr = listings.filter((l) => {
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.collectionName.toLowerCase().includes(q) ||
        (l.sellerHandle?.toLowerCase().includes(q) ?? false) ||
        (l.creatorHandle?.toLowerCase().includes(q) ?? false)
      );
    });
    if (sort === 'cheap') {
      return [...arr].sort((a, b) => (BigInt(a.priceSats) < BigInt(b.priceSats) ? -1 : 1));
    }
    if (sort === 'expensive') {
      return [...arr].sort((a, b) => (BigInt(a.priceSats) > BigInt(b.priceSats) ? -1 : 1));
    }
    return [...arr].sort((a, b) => b.listedHeight - a.listedHeight);
  }, [listings, search, sort]);

  async function handleBuy(item: MarketListingItem) {
    if (!item.ticketTxid || item.ticketVout === null) {
      setError('Ticket de compra ainda não indexado. Tente atualizar em alguns segundos.');
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const built = buildMarketBuyTx({
        account,
        utxos,
        nftId: item.nftId,
        ticketOutpoint: {
          txid: item.ticketTxid,
          vout: item.ticketVout,
          scriptPubKeyHex: item.ticketScriptPubKeyHex,
        },
        sellerAddress: item.sellerAddress,
        priceSats: BigInt(item.priceSats),
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      setSuccess(`Compra de "${item.name}" enviada! TX: ${shortenAddress(res.txid, 12, 10)}`);
      setSelected(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao comprar NFT.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            placeholder="Buscar NFT, coleção ou @handle"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white py-2 pr-3 pl-9 text-sm outline-none focus:border-amber-500 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100"
          />
        </div>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as 'recent' | 'cheap' | 'expensive')}
          className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-amber-500 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100"
        >
          <option value="recent">Mais recentes</option>
          <option value="cheap">Menor preço</option>
          <option value="expensive">Maior preço</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
          {success}
        </div>
      )}

      {selected ? (
        <Card>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="truncate text-lg font-bold">{selected.name}</h2>
            <Button variant="ghost" onClick={() => setSelected(null)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <NftPreview uri={selected.uri} alt={selected.name} />
            <div className="flex flex-col justify-between gap-4">
              <div className="space-y-2 text-xs">
                <p className="text-sm text-stone-700 dark:text-stone-300">{selected.description || 'Sem descrição.'}</p>
                {selected.collectionName && (
                  <p className="text-stone-500 dark:text-stone-400">
                    Coleção: <strong className="text-stone-900 dark:text-stone-100">{selected.collectionName}</strong>
                  </p>
                )}
                <p className="text-stone-500 dark:text-stone-400">
                  Vendedor: <strong className="text-stone-900 dark:text-stone-100">{selected.sellerHandle ?? shortenAddress(selected.sellerAddress, 8, 6)}</strong>
                </p>
                <p className="text-stone-500 dark:text-stone-400">
                  Criador: <strong className="text-stone-900 dark:text-stone-100">{selected.creatorHandle ?? shortenAddress(selected.creatorAddress, 8, 6)}</strong>
                </p>
                {selected.restricted && (
                  <p className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    <Lock className="h-3.5 w-3.5" />
                    Venda restrita a compradores específicos
                  </p>
                )}
                {normalizeSafeMediaUrl(selected.uri) && (
                  <a
                    href={normalizeSafeMediaUrl(selected.uri)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-amber-700 hover:underline dark:text-amber-400"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Abrir arquivo original
                  </a>
                )}
              </div>

              <div className="space-y-2 border-t border-stone-100 pt-3 dark:border-stone-800">
                <p className="text-2xl font-bold text-amber-700 dark:text-amber-400">
                  {formatPudim(selected.priceSats)} PUDIM
                </p>
                {selected.sellerAddress === account.address ? (
                  <p className="text-xs text-stone-500 dark:text-stone-400">Você é o vendedor deste anúncio.</p>
                ) : (
                  (() => {
                    const blocked =
                      selected.restricted &&
                      !selected.allowedBuyers.some((b) => b.address === account.address);
                    return (
                      <Button
                        fullWidth
                        disabled={busy || blocked}
                        onClick={() => void handleBuy(selected)}
                      >
                        <ShoppingBag className="h-4 w-4" />
                        {blocked ? 'Não autorizado para esta venda' : busy ? 'Comprando...' : 'Comprar agora'}
                      </Button>
                    );
                  })()
                )}
              </div>
            </div>
          </div>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <p className="py-8 text-center text-sm text-stone-500 dark:text-stone-400">
            Nenhum NFT anunciado no Marketplace no momento.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {filtered.map((item) => (
            <button
              key={item.nftId}
              onClick={() => { setSelected(item); setError(null); setSuccess(null); }}
              className="cursor-pointer rounded-2xl border border-stone-200 bg-white p-2.5 text-left transition hover:border-amber-400 dark:border-stone-800 dark:bg-stone-900 dark:hover:border-amber-600"
            >
              <NftPreview uri={item.uri} alt={item.name} />
              <p className="mt-2 truncate text-sm font-semibold">{item.name}</p>
              <div className="mt-0.5 flex items-center justify-between gap-1">
                <span className="truncate text-xs font-bold text-amber-700 dark:text-amber-400">
                  {formatPudim(item.priceSats)} PUDIM
                </span>
                {item.restricted && <Lock className="h-3.5 w-3.5 shrink-0 text-stone-400" />}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
