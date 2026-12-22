import { useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import type { TxDetailsResponse, TxHistoryItem } from '@pudimcoin/shared';
import { walletApi } from '../api/client';
import { formatPudim, formatTimestamp, shortenAddress } from '../lib/format';
import { Button } from './Button';
import { Card } from './Card';

interface HistoryTabProps {
  items: TxHistoryItem[];
}

export function HistoryTab({ items }: HistoryTabProps) {
  const [selectedTxid, setSelectedTxid] = useState<string | null>(null);
  const [details, setDetails] = useState<TxDetailsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function openDetails(txid: string) {
    setSelectedTxid(txid);
    setDetails(null);
    setError(null);
    setLoading(true);
    try {
      const res = await walletApi.getTxDetails(txid);
      setDetails(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar os detalhes da transação.');
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyTxid(txid: string) {
    await navigator.clipboard.writeText(txid).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  if (selectedTxid) {
    return (
      <Card>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="truncate text-lg font-semibold">
            {details?.label ?? 'Detalhes da transação'}
          </h2>
          <Button variant="ghost" onClick={() => { setSelectedTxid(null); setDetails(null); setError(null); }}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {loading && (
          <p className="py-6 text-center text-sm text-stone-500 dark:text-stone-400">
            Carregando detalhes...
          </p>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </div>
        )}

        {details && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3 dark:border-stone-800 dark:bg-stone-800/50">
              <div>
                <p className="text-stone-500 dark:text-stone-400">Confirmações</p>
                <p className="font-semibold text-stone-900 dark:text-stone-100">
                  {details.confirmations === 0 ? 'A confirmar' : details.confirmations}
                </p>
              </div>
              <div>
                <p className="text-stone-500 dark:text-stone-400">Data</p>
                <p className="font-semibold text-stone-900 dark:text-stone-100">
                  {formatTimestamp(details.timestamp)}
                </p>
              </div>
              {details.feeSats !== null && (
                <div>
                  <p className="text-stone-500 dark:text-stone-400">Taxa da rede</p>
                  <p className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                    {formatPudim(details.feeSats)} PUDIM
                  </p>
                </div>
              )}
              {details.priceSats !== null && (
                <div>
                  <p className="text-stone-500 dark:text-stone-400">Preço listado</p>
                  <p className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                    {formatPudim(details.priceSats)} PUDIM{details.restricted ? ' (restrito)' : ''}
                  </p>
                </div>
              )}
            </div>

            {details.handle && (
              <p>
                <span className="text-stone-500 dark:text-stone-400">@handle: </span>
                <strong className="font-mono text-stone-900 dark:text-stone-100">{details.handle}</strong>
              </p>
            )}

            {details.collectionName && (
              <p>
                <span className="text-stone-500 dark:text-stone-400">Coleção: </span>
                <strong className="text-stone-900 dark:text-stone-100">{details.collectionName}</strong>
              </p>
            )}

            {details.bio !== null && (
              <div>
                <p className="text-stone-500 dark:text-stone-400">Nova bio</p>
                <p className="mt-1 rounded-xl border border-stone-200 bg-white p-2.5 text-sm text-stone-800 dark:border-stone-800 dark:bg-stone-900 dark:text-stone-200">
                  {details.bio || '(bio removida)'}
                </p>
              </div>
            )}

            {details.uri && (
              <p className="break-all">
                <span className="text-stone-500 dark:text-stone-400">Link: </span>
                <span className="font-mono text-stone-800 dark:text-stone-200">{details.uri}</span>
              </p>
            )}

            {details.nfts.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-stone-500 dark:text-stone-400">
                  {details.nfts.length === 1 ? 'NFT envolvido' : `NFTs envolvidos (${details.nfts.length})`}
                </p>
                <ul className="space-y-1.5">
                  {details.nfts.map((n) => (
                    <li
                      key={n.nftId}
                      className="rounded-xl border border-stone-200 bg-white p-2.5 dark:border-stone-800 dark:bg-stone-900"
                    >
                      <p className="font-semibold text-stone-900 dark:text-stone-100">{n.name}</p>
                      <p className="break-all font-mono text-[11px] text-stone-500 dark:text-stone-400">
                        ID: {shortenAddress(n.nftId, 10, 8)}
                      </p>
                      {n.toAddress && (
                        <p className="font-mono text-[11px] text-stone-600 dark:text-stone-300">
                          Destino: {shortenAddress(n.toAddress, 10, 8)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {details.fromAddresses.length > 0 && (
              <div>
                <p className="text-stone-500 dark:text-stone-400">Origem</p>
                {details.fromAddresses.map((addr) => (
                  <p key={addr} className="break-all font-mono text-[11px] text-stone-700 dark:text-stone-300">
                    {addr}
                  </p>
                ))}
              </div>
            )}

            {details.toAddresses.length > 0 && (
              <div>
                <p className="text-stone-500 dark:text-stone-400">Destino(s)</p>
                {details.toAddresses.map((addr) => (
                  <p key={addr} className="break-all font-mono text-[11px] text-stone-700 dark:text-stone-300">
                    {addr}
                  </p>
                ))}
              </div>
            )}

            <div className="border-t border-stone-100 pt-3 dark:border-stone-800">
              <p className="text-stone-500 dark:text-stone-400">TXID</p>
              <p className="mt-0.5 break-all font-mono text-[11px] text-stone-700 dark:text-stone-300">
                {details.txid}
              </p>
              <Button className="mt-2" variant="secondary" fullWidth onClick={() => void handleCopyTxid(details.txid)}>
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? 'TXID copiado!' : 'Copiar TXID'}
              </Button>
            </div>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="mb-3 text-lg font-semibold">Histórico</h2>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-stone-500 dark:text-stone-400">
          Nenhuma transação encontrada ainda.
        </p>
      ) : (
        <ul className="divide-y divide-stone-100 dark:divide-stone-800">
          {items.map((item) => (
            <li key={item.txid}>
              <button
                onClick={() => void openDetails(item.txid)}
                className="w-full cursor-pointer space-y-1 py-3 text-left transition hover:bg-stone-50/80 dark:hover:bg-stone-800/40"
              >
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium text-stone-900 dark:text-stone-100">
                    {item.isAssetTx
                      ? 'Ação de ativo (@handle/NFT)'
                      : item.direction === 'in'
                        ? 'Recebido'
                        : item.direction === 'out'
                          ? 'Enviado'
                          : 'Movimento próprio'}
                  </span>
                  <span
                    className={`font-mono text-xs font-semibold ${
                      item.direction === 'in'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-stone-800 dark:text-stone-200'
                    }`}
                  >
                    {item.direction === 'in' ? '+' : ''}
                    {formatPudim(item.amountDeltaSats)} PUDIM
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400">
                  <span className="truncate font-mono">{shortenAddress(item.txid, 12, 10)}</span>
                  <span>
                    {item.confirmations === 0 ? 'A confirmar' : `${item.confirmations} conf.`} ·{' '}
                    {formatTimestamp(item.timestamp)}
                  </span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
