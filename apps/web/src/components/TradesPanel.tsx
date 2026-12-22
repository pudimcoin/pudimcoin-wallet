import { useEffect, useState } from 'react';
import { ArrowLeftRight, Check, Copy, Search, ShieldAlert } from 'lucide-react';
import { TRADE_MAX_NFTS, type NftItem, type Utxo } from '@pudimcoin/shared';
import { walletApi } from '../api/client';
import { formatPudim, parsePudimToSats, shortenAddress } from '../lib/format';
import {
  acceptAssetTradePsbt,
  buildAssetTradeOfferPsbt,
  inspectAssetTradePsbt,
  isValidPudimAddress,
  type DerivedAccount,
  type InspectedTradePsbt,
} from '../lib/wallet';
import { Button } from './Button';
import { Card } from './Card';
import { NftPreview } from './NftPreview';

const INPUT_CLASS =
  'w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500 dark:focus:ring-amber-900/60';

interface TradesPanelProps {
  account: DerivedAccount;
  utxos: Utxo[];
  myNfts: NftItem[];
  feeRateSatPerVbyte: number;
  initialCounterparty?: string;
  initialTheirNftId?: string;
  onRefresh: () => Promise<void>;
}

export function TradesPanel({
  account,
  utxos,
  myNfts,
  feeRateSatPerVbyte,
  initialCounterparty,
  initialTheirNftId,
  onRefresh,
}: TradesPanelProps) {
  const [subMode, setSubMode] = useState<'create' | 'accept'>('create');
  const [counterparty, setCounterparty] = useState(initialCounterparty ?? '');
  const [cpAddress, setCpAddress] = useState<string | null>(null);
  const [theirNfts, setTheirNfts] = useState<NftItem[]>([]);
  const [selectedMyIds, setSelectedMyIds] = useState<string[]>([]);
  const [selectedTheirIds, setSelectedTheirIds] = useState<string[]>([]);
  const [offerPudim, setOfferPudim] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [pasteCode, setPasteCode] = useState('');
  const [inspected, setInspected] = useState<InspectedTradePsbt | null>(null);
  const [inspectedNfts, setInspectedNfts] = useState<Map<string, NftItem>>(new Map());

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const myAvailable = myNfts.filter((n) => !n.listed);
  const theirAvailable = theirNfts.filter((n) => !n.listed);

  async function loadCounterparty(targetInput: string, preselectNftId?: string) {
    const raw = targetInput.trim();
    if (!raw) return;
    setBusy(true);
    setError(null);
    setTheirNfts([]);
    setSelectedTheirIds([]);
    setCpAddress(null);
    try {
      let addr = raw;
      if (raw.startsWith('@')) {
        const res = await walletApi.resolveHandle(raw);
        if (!res.address) throw new Error(`Handle ${res.handle} não encontrado.`);
        addr = res.address;
      } else if (!isValidPudimAddress(raw, account.network)) {
        throw new Error('Endereço inválido.');
      }
      if (addr === account.address) {
        throw new Error('Não é possível propor troca consigo mesmo.');
      }
      const res = await walletApi.getMyNfts(addr);
      setCpAddress(addr);
      setTheirNfts(res.nfts);
      if (preselectNftId && res.nfts.some((n) => n.nftId === preselectNftId && !n.listed)) {
        setSelectedTheirIds([preselectNftId]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao buscar NFTs da contraparte.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (initialCounterparty) {
      setSubMode('create');
      setCounterparty(initialCounterparty);
      void loadCounterparty(initialCounterparty, initialTheirNftId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCounterparty, initialTheirNftId]);

  function toggleId(list: string[], id: string, setter: (next: string[]) => void) {
    if (list.includes(id)) {
      setter(list.filter((item) => item !== id));
      return;
    }
    const otherCount = list === selectedMyIds ? selectedTheirIds.length : selectedMyIds.length;
    if (list.length + otherCount >= TRADE_MAX_NFTS) {
      setError(`Máximo de ${TRADE_MAX_NFTS} NFTs por troca.`);
      return;
    }
    setter([...list, id]);
  }

  function handleGenerate() {
    setError(null);
    setSuccess(null);
    setGeneratedCode(null);
    try {
      if (!cpAddress) throw new Error('Carregue os NFTs da contraparte primeiro.');
      const myChosen = myAvailable.filter((n) => selectedMyIds.includes(n.nftId));
      const theirChosen = theirAvailable.filter((n) => selectedTheirIds.includes(n.nftId));
      let myPudimSats = 0n;
      if (offerPudim.trim()) {
        const parsed = parsePudimToSats(offerPudim);
        if (!parsed) throw new Error('Valor em PUDIM inválido.');
        myPudimSats = parsed;
      }
      const built = buildAssetTradeOfferPsbt({
        account,
        utxos,
        myNfts: myChosen,
        theirNfts: theirChosen,
        counterpartyAddress: cpAddress,
        myPudimSats,
        feeRateSatPerVbyte,
      });
      setGeneratedCode(built.offerCode);
      setSuccess(`Proposta gerada! Taxa da rede coberta por você: ${formatPudim(built.feeSats)} PUDIM.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar proposta.');
    }
  }

  async function handleInspect() {
    setError(null);
    setSuccess(null);
    setInspected(null);
    setInspectedNfts(new Map());
    if (!pasteCode.trim()) return;
    setBusy(true);
    try {
      const prelim = inspectAssetTradePsbt({
        offerCode: pasteCode,
        account,
        knownNfts: new Map(),
      });
      const fetched = await Promise.all(
        prelim.allNftIds.map((id) => walletApi.getNft(id).catch(() => null)),
      );
      const map = new Map<string, NftItem>();
      for (const n of fetched) {
        if (n) map.set(n.nftId.toLowerCase(), n);
      }
      const full = inspectAssetTradePsbt({
        offerCode: pasteCode,
        account,
        knownNfts: map,
      });
      setInspectedNfts(map);
      setInspected(full);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Proposta inválida.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAccept() {
    if (!inspected) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const rawTxHex = acceptAssetTradePsbt({
        offerCode: pasteCode,
        account,
        knownNfts: inspectedNfts,
      });
      const res = await walletApi.broadcast(rawTxHex);
      setSuccess(`Troca aceita e enviada! TX: ${shortenAddress(res.txid, 12, 10)}`);
      setPasteCode('');
      setInspected(null);
      setInspectedNfts(new Map());
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao aceitar troca.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyCode() {
    if (!generatedCode) return;
    await navigator.clipboard.writeText(generatedCode).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant={subMode === 'create' ? 'primary' : 'secondary'}
          onClick={() => { setSubMode('create'); setError(null); setSuccess(null); }}
        >
          Propor troca
        </Button>
        <Button
          variant={subMode === 'accept' ? 'primary' : 'secondary'}
          onClick={() => { setSubMode('accept'); setError(null); setSuccess(null); }}
        >
          Aceitar proposta
        </Button>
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

      {subMode === 'create' ? (
        <Card>
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            <h2 className="text-lg font-semibold">Troca atômica (PSBT)</h2>
          </div>
          <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            Troque até {TRADE_MAX_NFTS} NFTs não listados (com opção de incluir PUDIM). Compatível com o Pudimcoin Core.
          </p>

          <div className="mt-4 flex gap-2">
            <input
              className={`${INPUT_CLASS} flex-1 font-mono text-xs`}
              placeholder="Contraparte (@handle ou endereço)"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
            />
            <Button variant="secondary" disabled={busy || !counterparty.trim()} onClick={() => void loadCounterparty(counterparty)}>
              <Search className="h-4 w-4" />
            </Button>
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-stone-600 dark:text-stone-400">
                Seus NFTs disponíveis ({selectedMyIds.length} selecionado(s))
              </p>
              {myAvailable.length === 0 ? (
                <p className="text-xs text-stone-500 dark:text-stone-400">Nenhum NFT disponível (fora do Marketplace).</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {myAvailable.map((nft) => {
                    const checked = selectedMyIds.includes(nft.nftId);
                    return (
                      <button
                        key={nft.nftId}
                        onClick={() => toggleId(selectedMyIds, nft.nftId, setSelectedMyIds)}
                        className={`cursor-pointer rounded-xl border p-2 text-left transition ${
                          checked
                            ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-900/60'
                            : 'border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900'
                        }`}
                      >
                        <NftPreview uri={nft.uri} alt={nft.name} />
                        <p className="mt-1 truncate text-xs font-semibold">{nft.name}</p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {cpAddress && (
              <div>
                <p className="mb-1.5 text-xs font-semibold text-stone-600 dark:text-stone-400">
                  NFTs da contraparte ({selectedTheirIds.length} selecionado(s))
                </p>
                {theirAvailable.length === 0 ? (
                  <p className="text-xs text-stone-500 dark:text-stone-400">Nenhum NFT disponível para troca nesta carteira.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {theirAvailable.map((nft) => {
                      const checked = selectedTheirIds.includes(nft.nftId);
                      return (
                        <button
                          key={nft.nftId}
                          onClick={() => toggleId(selectedTheirIds, nft.nftId, setSelectedTheirIds)}
                          className={`cursor-pointer rounded-xl border p-2 text-left transition ${
                            checked
                              ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200 dark:bg-amber-950/40 dark:ring-amber-900/60'
                              : 'border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900'
                          }`}
                        >
                          <NftPreview uri={nft.uri} alt={nft.name} />
                          <p className="mt-1 truncate text-xs font-semibold">{nft.name}</p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <input
              className={INPUT_CLASS}
              placeholder="PUDIM extra oferecido por você (opcional)"
              value={offerPudim}
              onChange={(e) => setOfferPudim(e.target.value)}
            />

            <Button
              fullWidth
              disabled={busy || !cpAddress || (selectedMyIds.length === 0 && selectedTheirIds.length === 0)}
              onClick={handleGenerate}
            >
              Gerar código de troca
            </Button>

            {generatedCode && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-800/60 dark:bg-amber-950/30">
                <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Envie este código para a contraparte revisar e aceitar:
                </p>
                <textarea
                  readOnly
                  rows={4}
                  value={generatedCode}
                  className={`${INPUT_CLASS} font-mono text-[11px]`}
                />
                <Button variant="secondary" fullWidth onClick={() => void handleCopyCode()}>
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Código copiado!' : 'Copiar código PSBT'}
                </Button>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <Card>
          <h2 className="text-lg font-semibold">Aceitar proposta de troca</h2>
          <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            Cole o código PSBT recebido (da carteira web ou do Pudimcoin Core) para revisar antes de assinar.
          </p>
          <div className="mt-3 space-y-2.5">
            <textarea
              rows={4}
              placeholder="Cole aqui o código Base64 da proposta..."
              value={pasteCode}
              onChange={(e) => { setPasteCode(e.target.value); setInspected(null); }}
              className={`${INPUT_CLASS} font-mono text-xs`}
            />
            <Button variant="secondary" fullWidth disabled={busy || !pasteCode.trim()} onClick={() => void handleInspect()}>
              {busy ? 'Analisando...' : 'Revisar proposta'}
            </Button>
          </div>

          {inspected && (
            <div className="mt-4 space-y-4 border-t border-stone-100 pt-4 dark:border-stone-800">
              {inspected.unsafeReason && (
                <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{inspected.unsafeReason}</span>
                </div>
              )}

              <div>
                <p className="mb-1.5 text-xs font-semibold text-red-700 dark:text-red-400">
                  Você envia ({inspected.sendingNftIds.length} NFT(s))
                </p>
                {inspected.sendingNftIds.length === 0 ? (
                  <p className="text-xs text-stone-500 dark:text-stone-400">Nenhum NFT saindo da sua carteira.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {inspected.sendingNftIds.map((id) => {
                      const n = inspectedNfts.get(id.toLowerCase());
                      return (
                        <div key={id} className="rounded-xl border border-red-200 bg-white p-2 dark:border-red-900/60 dark:bg-stone-900">
                          {n && <NftPreview uri={n.uri} alt={n.name} />}
                          <p className="mt-1 truncate text-xs font-semibold">{n?.name ?? shortenAddress(id, 8, 6)}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Você recebe ({inspected.receivingNftIds.length} NFT(s)
                  {inspected.pudimReceivedSats > 0n ? ` + ${formatPudim(inspected.pudimReceivedSats)} PUDIM` : ''})
                </p>
                {inspected.receivingNftIds.length === 0 && inspected.pudimReceivedSats === 0n ? (
                  <p className="text-xs text-stone-500 dark:text-stone-400">Nenhum NFT ou PUDIM chegando na sua carteira.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {inspected.receivingNftIds.map((id) => {
                      const n = inspectedNfts.get(id.toLowerCase());
                      return (
                        <div key={id} className="rounded-xl border border-emerald-200 bg-white p-2 dark:border-emerald-900/60 dark:bg-stone-900">
                          {n && <NftPreview uri={n.uri} alt={n.name} />}
                          <p className="mt-1 truncate text-xs font-semibold">{n?.name ?? shortenAddress(id, 8, 6)}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <Button
                fullWidth
                disabled={busy || Boolean(inspected.unsafeReason) || inspected.myInputIndices.length === 0}
                onClick={() => void handleAccept()}
              >
                {busy ? 'Assinando e enviando...' : 'Aceitar e assinar troca'}
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
