import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ExternalLink, Flame, Layers, Link2, Plus, Send, Store, X } from 'lucide-react';
import {
  ASSET_FEES,
  type CollectionItem,
  type MediaHashJobResponse,
  type NftItem,
  type Utxo,
} from '@pudimcoin/shared';
import { walletApi } from '../api/client';
import { formatPudim, parsePudimToSats, shortenAddress } from '../lib/format';
import {
  buildCollectionCreateTx,
  buildMarketCancelTx,
  buildMarketListTx,
  buildNftBurnTx,
  buildNftMintTx,
  buildNftTransferTx,
  buildNftUpdateUriTx,
  isValidPudimAddress,
  type DerivedAccount,
} from '../lib/wallet';
import { Button } from './Button';
import { Card } from './Card';
import { NftPreview, normalizeSafeMediaUrl } from './NftPreview';
import { TradesPanel } from './TradesPanel';

const INPUT_CLASS =
  'w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500 dark:focus:ring-amber-900/60';

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatHashProgress(job: MediaHashJobResponse): string {
  if (job.status === 'queued') {
    return job.position > 0
      ? `Na fila do servidor (posição ${job.position})...`
      : 'Na fila do servidor...';
  }
  const done = formatBytes(job.bytesRead);
  if (job.totalBytes && job.totalBytes > 0) {
    const pct = Math.min(100, Math.round((job.bytesRead / job.totalBytes) * 100));
    return `Baixando e calculando SHA-256... ${done} / ${formatBytes(job.totalBytes)} (${pct}%)`;
  }
  return `Baixando e calculando SHA-256... ${done}`;
}

interface NftsTabProps {
  account: DerivedAccount;
  utxos: Utxo[];
  nfts: NftItem[];
  collections: CollectionItem[];
  feeRateSatPerVbyte: number;
  initialTrade?: { counterparty: string; theirNftId: string } | null;
  onConsumeInitialTrade?: () => void;
  onRefresh: () => Promise<void>;
}

export function NftsTab({
  account,
  utxos,
  nfts,
  collections,
  feeRateSatPerVbyte,
  initialTrade,
  onConsumeInitialTrade,
  onRefresh,
}: NftsTabProps) {
  const [selected, setSelected] = useState<NftItem | null>(null);
  const [mode, setMode] = useState<'gallery' | 'mint' | 'collection' | 'trades'>(() =>
    initialTrade ? 'trades' : 'gallery',
  );
  const [tradeTarget, setTradeTarget] = useState<{ counterparty: string; theirNftId: string } | null>(
    initialTrade ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [colName, setColName] = useState('');
  const [colDesc, setColDesc] = useState('');
  const [colMax, setColMax] = useState('0');

  const [mintName, setMintName] = useState('');
  const [mintDesc, setMintDesc] = useState('');
  const [mintSource, setMintSource] = useState<'catbox' | 'link'>('catbox');
  const [mintUri, setMintUri] = useState('');
  const [mintHash, setMintHash] = useState('');
  const [mintColId, setMintColId] = useState('');
  const [mintTo, setMintTo] = useState('');
  const [uploading, setUploading] = useState(false);
  const [hashing, setHashing] = useState(false);
  const [hashProgress, setHashProgress] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialTrade) {
      setTradeTarget(initialTrade);
      setMode('trades');
      setSelected(null);
      onConsumeInitialTrade?.();
    }
  }, [initialTrade, onConsumeInitialTrade]);

  const [transferTo, setTransferTo] = useState('');
  const [newUri, setNewUri] = useState('');
  const [listPrice, setListPrice] = useState('');
  const [allowedBuyersInput, setAllowedBuyersInput] = useState('');
  const [confirmBurn, setConfirmBurn] = useState(false);

  async function resolveTarget(raw: string): Promise<string> {
    const t = raw.trim();
    if (t.startsWith('@')) {
      const r = await walletApi.resolveHandle(t);
      if (!r.address) throw new Error(`Handle ${r.handle} não encontrado.`);
      return r.address;
    }
    if (!isValidPudimAddress(t, account.network)) {
      throw new Error(`Endereço inválido: ${t}`);
    }
    return t;
  }

  async function runAction(label: string, fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const txid = await fn();
      setSuccess(`${label} enviado! TX: ${shortenAddress(txid, 12, 10)}`);
      setConfirmBurn(false);
      setSelected(null);
      setMode('gallery');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operação falhou.');
    } finally {
      setBusy(false);
    }
  }

  async function fetchServerHash(url: string): Promise<string> {
    setHashing(true);
    setHashProgress('Enviando link para a fila do servidor...');
    try {
      let job = await walletApi.enqueueMediaHash(url.trim());
      while (job.status === 'queued' || job.status === 'downloading') {
        if (!mountedRef.current) throw new Error('Operação cancelada.');
        setHashProgress(formatHashProgress(job));
        await new Promise((r) => setTimeout(r, 1000));
        job = await walletApi.getMediaHashJob(job.jobId);
      }
      if (job.status === 'error' || !job.sha256) {
        throw new Error(job.error ?? 'Falha ao gerar SHA-256 no servidor.');
      }
      return job.sha256;
    } finally {
      if (mountedRef.current) {
        setHashing(false);
        setHashProgress(null);
      }
    }
  }

  async function handleServerHash() {
    if (!mintUri.trim()) {
      setError('Informe o link do arquivo antes de calcular a hash.');
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      const sha256 = await fetchServerHash(mintUri);
      setMintHash(sha256);
      setSuccess('SHA-256 calculado pelo servidor!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao calcular SHA-256 no servidor.');
    }
  }

  async function handleCatboxUpload(file: File | null) {
    if (!file) return;
    if (file.size > 200 * 1024 * 1024) {
      setError('O arquivo excede o limite de 200 MB do Catbox.');
      return;
    }
    setUploading(true);
    setError(null);
    setSuccess(null);
    try {
      const uploaded = await walletApi.uploadMedia(file);
      setMintUri(uploaded.uri);
      setMintHash(uploaded.sha256);
      setSuccess('Arquivo enviado para o Catbox e hash SHA-256 preenchida automaticamente!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha no upload para o Catbox.');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateCollection() {
    await runAction('Criação da coleção', async () => {
      const maxSupply = Number.parseInt(colMax || '0', 10);
      const built = buildCollectionCreateTx({
        account,
        utxos,
        name: colName,
        description: colDesc,
        maxSupply: Number.isNaN(maxSupply) ? 0 : maxSupply,
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      setColName('');
      setColDesc('');
      setColMax('0');
      return res.txid;
    });
  }

  async function handleMint() {
    await runAction('Criação do NFT', async () => {
      const recipient = mintTo.trim() ? await resolveTarget(mintTo) : account.address;
      const col = mintColId ? collections.find((c) => c.collectionId === mintColId) : undefined;
      const built = buildNftMintTx({
        account,
        utxos,
        collectionId: col?.collectionId ?? null,
        collectionOutpoint: col
          ? { txid: col.txid, vout: col.vout, scriptPubKeyHex: col.scriptPubKeyHex }
          : undefined,
        name: mintName,
        description: mintDesc,
        uri: mintUri,
        contentHashHex: mintHash.trim().toLowerCase(),
        recipientAddress: recipient,
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      setMintName('');
      setMintDesc('');
      setMintUri('');
      setMintHash('');
      setMintTo('');
      return res.txid;
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button variant={mode === 'gallery' ? 'primary' : 'secondary'} onClick={() => setMode('gallery')}>
          Meus NFTs ({nfts.length})
        </Button>
        <Button variant={mode === 'mint' ? 'primary' : 'secondary'} onClick={() => setMode('mint')}>
          <Plus className="h-4 w-4" />
          Criar NFT
        </Button>
        <Button variant={mode === 'collection' ? 'primary' : 'secondary'} onClick={() => setMode('collection')}>
          <Layers className="h-4 w-4" />
          Coleções ({collections.length})
        </Button>
        <Button variant={mode === 'trades' ? 'primary' : 'secondary'} onClick={() => setMode('trades')}>
          <ArrowLeftRight className="h-4 w-4" />
          Trocas
        </Button>
      </div>

      {mode === 'trades' && (
        <TradesPanel
          account={account}
          utxos={utxos}
          myNfts={nfts}
          feeRateSatPerVbyte={feeRateSatPerVbyte}
          initialCounterparty={tradeTarget?.counterparty}
          initialTheirNftId={tradeTarget?.theirNftId}
          onRefresh={onRefresh}
        />
      )}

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

      {mode === 'collection' && (
        <div className="space-y-4">
          <Card>
            <h2 className="text-lg font-semibold">Nova coleção</h2>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Taxa fixa queimada: <strong>{formatPudim(ASSET_FEES.collectionCreate)} PUDIM</strong>. Use 0 para limite ilimitado.
            </p>
            <div className="mt-3 space-y-2.5">
              <input className={INPUT_CLASS} placeholder="Nome da coleção" value={colName} onChange={(e) => setColName(e.target.value)} />
              <input className={INPUT_CLASS} placeholder="Descrição (opcional)" value={colDesc} onChange={(e) => setColDesc(e.target.value)} />
              <input className={INPUT_CLASS} type="number" min="0" placeholder="Máximo de NFTs (0 = ilimitado)" value={colMax} onChange={(e) => setColMax(e.target.value)} />
              <Button fullWidth disabled={busy || !colName.trim()} onClick={() => void handleCreateCollection()}>
                Criar coleção ({formatPudim(ASSET_FEES.collectionCreate)} PUDIM)
              </Button>
            </div>
          </Card>

          {collections.length > 0 && (
            <Card>
              <h3 className="mb-2 text-sm font-semibold">Minhas coleções</h3>
              <ul className="divide-y divide-stone-100 dark:divide-stone-800">
                {collections.map((c) => (
                  <li key={c.collectionId} className="flex items-center justify-between py-2 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{c.name}</p>
                      <p className="truncate text-xs text-stone-500 dark:text-stone-400">{c.description || 'Sem descrição'}</p>
                    </div>
                    <span className="shrink-0 text-xs font-medium text-stone-600 dark:text-stone-400">
                      {c.mintedCount} / {c.maxSupply === 0 ? '∞' : c.maxSupply}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      {mode === 'mint' && (
        <Card>
          <h2 className="text-lg font-semibold">Criar NFT</h2>
          <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            Taxa fixa queimada: <strong>{formatPudim(ASSET_FEES.nftMint)} PUDIM</strong>. Envie um arquivo pelo Catbox ou informe um link para gerar a hash SHA-256 automaticamente.
          </p>
          <div className="mt-4 space-y-2.5">
            <input className={INPUT_CLASS} placeholder="Nome do NFT" value={mintName} onChange={(e) => setMintName(e.target.value)} />
            <input className={INPUT_CLASS} placeholder="Descrição (opcional)" value={mintDesc} onChange={(e) => setMintDesc(e.target.value)} />
            {collections.length > 0 && (
              <select className={INPUT_CLASS} value={mintColId} onChange={(e) => setMintColId(e.target.value)}>
                <option value="">Sem coleção (NFT avulso)</option>
                {collections.map((c) => (
                  <option key={c.collectionId} value={c.collectionId}>
                    {c.name} ({c.mintedCount}/{c.maxSupply === 0 ? '∞' : c.maxSupply})
                  </option>
                ))}
              </select>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant={mintSource === 'catbox' ? 'primary' : 'secondary'}
                onClick={() => {
                  if (mintSource !== 'catbox') {
                    setMintSource('catbox');
                    setMintUri('');
                    setMintHash('');
                    setError(null);
                    setSuccess(null);
                  }
                }}
              >
                Upload Catbox (200 MB)
              </Button>
              <Button
                variant={mintSource === 'link' ? 'primary' : 'secondary'}
                onClick={() => {
                  if (mintSource !== 'link') {
                    setMintSource('link');
                    setMintUri('');
                    setMintHash('');
                    setError(null);
                    setSuccess(null);
                  }
                }}
              >
                Informar link
              </Button>
            </div>
            {mintSource === 'catbox' ? (
              <div className="space-y-2.5">
                <label className="block rounded-xl border border-dashed border-stone-300 bg-stone-50 p-3 text-xs text-stone-600 dark:border-stone-700 dark:bg-stone-800/50 dark:text-stone-400">
                  Selecione um arquivo (imagem, GIF, áudio ou outro, máx. 200 MB):
                  <input
                    type="file"
                    disabled={uploading}
                    onChange={(e) => void handleCatboxUpload(e.target.files?.[0] ?? null)}
                    className="mt-1.5 block w-full text-xs"
                  />
                  {uploading && <p className="mt-1.5 font-medium text-amber-700 dark:text-amber-400">Enviando para o Catbox...</p>}
                </label>
                {mintUri && (
                  <p className="truncate rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600 dark:border-stone-800 dark:bg-stone-800/60 dark:text-stone-300">
                    Arquivo enviado: <span className="font-mono">{mintUri}</span>
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-600 dark:border-stone-800 dark:bg-stone-800/50 dark:text-stone-400">
                  O servidor baixa o arquivo (limite de <strong>500 MB</strong>) para gerar a hash SHA-256. Acima de 500 MB, crie o NFT pelo <strong>Pudimcoin Core</strong>.
                </p>
                <div className="flex gap-2">
                  <input
                    className={INPUT_CLASS}
                    placeholder="Link do arquivo (https://... ou ipfs://...)"
                    value={mintUri}
                    onChange={(e) => {
                      setMintUri(e.target.value);
                      setMintHash('');
                    }}
                  />
                  <Button
                    variant="secondary"
                    className="shrink-0 whitespace-nowrap"
                    disabled={hashing || busy || !mintUri.trim()}
                    onClick={() => void handleServerHash()}
                  >
                    {hashing ? 'Calculando...' : 'Gerar hash'}
                  </Button>
                </div>
                {hashing && hashProgress && (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{hashProgress}</p>
                )}
              </div>
            )}
            <input
              className={`${INPUT_CLASS} bg-stone-50 font-mono text-xs text-stone-600 dark:bg-stone-800/60 dark:text-stone-300`}
              placeholder="Hash SHA-256 (preenchida automaticamente)"
              value={mintHash}
              readOnly
              aria-readonly="true"
            />
            <input
              className={`${INPUT_CLASS} font-mono`}
              placeholder="Destinatário (opcional — vazio = sua carteira)"
              value={mintTo}
              onChange={(e) => setMintTo(e.target.value)}
            />
            <Button fullWidth disabled={busy || !mintName.trim() || !mintUri.trim() || mintHash.trim().length !== 64} onClick={() => void handleMint()}>
              Criar NFT ({formatPudim(ASSET_FEES.nftMint)} PUDIM)
            </Button>
          </div>
        </Card>
      )}

      {mode === 'gallery' && (
        <>
          {selected ? (
            <Card>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="truncate text-lg font-bold">{selected.name}</h2>
                <Button variant="ghost" onClick={() => { setSelected(null); setConfirmBurn(false); }}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <NftPreview uri={selected.uri} alt={selected.name} />
                <div className="space-y-2 text-xs">
                  <p className="text-sm text-stone-700 dark:text-stone-300">{selected.description || 'Sem descrição.'}</p>
                  <p className="text-stone-500 dark:text-stone-400">
                    Criador: <strong className="text-stone-900 dark:text-stone-100">{selected.creatorHandle ?? shortenAddress(selected.creatorAddress, 8, 6)}</strong>
                  </p>
                  <p className="break-all font-mono text-[11px] text-stone-500 dark:text-stone-400">SHA-256: {selected.contentHash}</p>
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
                  {selected.listed && (
                    <div className="mt-2 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-700/70 dark:bg-amber-950/40">
                      <p className="font-semibold text-amber-900 dark:text-amber-200">Este NFT está anunciado no Marketplace.</p>
                      <Button
                        fullWidth
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void runAction('Cancelamento do anúncio', async () => {
                            const built = buildMarketCancelTx({
                              account,
                              utxos,
                              nftId: selected.nftId,
                              sellerListingOutpoint: { txid: selected.txid, vout: selected.vout, scriptPubKeyHex: selected.scriptPubKeyHex },
                              feeRateSatPerVbyte,
                            });
                            return (await walletApi.broadcast(built.rawTxHex)).txid;
                          })
                        }
                      >
                        Cancelar venda
                      </Button>
                    </div>
                  )}
                </div>
              </div>

              {!selected.listed && (
                <div className="mt-5 grid gap-4 border-t border-stone-100 pt-4 sm:grid-cols-2 dark:border-stone-800">
                  <div className="space-y-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                      <Store className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      Vender no Marketplace
                    </h3>
                    <input className={INPUT_CLASS} placeholder="Preço em PUDIM" value={listPrice} onChange={(e) => setListPrice(e.target.value)} />
                    <input
                      className={`${INPUT_CLASS} text-xs`}
                      placeholder="Restringir compradores (opcional, até 5 separados por vírgula)"
                      value={allowedBuyersInput}
                      onChange={(e) => setAllowedBuyersInput(e.target.value)}
                    />
                    <Button
                      fullWidth
                      disabled={busy || !listPrice.trim()}
                      onClick={() =>
                        void runAction('Anúncio no Marketplace', async () => {
                          const priceSats = parsePudimToSats(listPrice);
                          if (!priceSats) throw new Error('Informe um preço válido em PUDIM.');
                          const rawBuyers = allowedBuyersInput
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean);
                          const allowedBuyerAddresses = await Promise.all(rawBuyers.map((b) => resolveTarget(b)));
                          const built = buildMarketListTx({
                            account,
                            utxos,
                            nftId: selected.nftId,
                            nftOutpoint: { txid: selected.txid, vout: selected.vout, scriptPubKeyHex: selected.scriptPubKeyHex },
                            priceSats,
                            allowedBuyerAddresses,
                            feeRateSatPerVbyte,
                          });
                          setListPrice('');
                          setAllowedBuyersInput('');
                          return (await walletApi.broadcast(built.rawTxHex)).txid;
                        })
                      }
                    >
                      Anunciar venda
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                      <Send className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      Transferir gratuitamente
                    </h3>
                    <input className={`${INPUT_CLASS} font-mono text-xs`} placeholder="Endereço ou @handle" value={transferTo} onChange={(e) => setTransferTo(e.target.value)} />
                    <Button
                      fullWidth
                      variant="secondary"
                      disabled={busy || !transferTo.trim()}
                      onClick={() =>
                        void runAction('Transferência do NFT', async () => {
                          const dest = await resolveTarget(transferTo);
                          const built = buildNftTransferTx({
                            account,
                            utxos,
                            nftId: selected.nftId,
                            nftOutpoint: { txid: selected.txid, vout: selected.vout, scriptPubKeyHex: selected.scriptPubKeyHex },
                            toAddress: dest,
                            feeRateSatPerVbyte,
                          });
                          setTransferTo('');
                          return (await walletApi.broadcast(built.rawTxHex)).txid;
                        })
                      }
                    >
                      Enviar NFT
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                      <Link2 className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      Atualizar link (mesma hash)
                    </h3>
                    <input className={INPUT_CLASS} placeholder="Novo link (https://...)" value={newUri} onChange={(e) => setNewUri(e.target.value)} />
                    {hashing && hashProgress && (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{hashProgress}</p>
                    )}
                    <Button
                      fullWidth
                      variant="secondary"
                      disabled={busy || hashing || !newUri.trim()}
                      onClick={() =>
                        void runAction('Atualização de link', async () => {
                          const remoteHash = await fetchServerHash(newUri);
                          if (remoteHash.toLowerCase() !== selected.contentHash.toLowerCase()) {
                            throw new Error('A hash SHA-256 do novo link não confere com a hash original deste NFT.');
                          }
                          const built = buildNftUpdateUriTx({
                            account,
                            utxos,
                            nftId: selected.nftId,
                            nftOutpoint: { txid: selected.txid, vout: selected.vout, scriptPubKeyHex: selected.scriptPubKeyHex },
                            newUri,
                            feeRateSatPerVbyte,
                          });
                          setNewUri('');
                          return (await walletApi.broadcast(built.rawTxHex)).txid;
                        })
                      }
                    >
                      Salvar novo link
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-red-700 dark:text-red-400">
                      <Flame className="h-4 w-4" />
                      Queimar NFT
                    </h3>
                    {!confirmBurn ? (
                      <Button fullWidth variant="danger" disabled={busy} onClick={() => setConfirmBurn(true)}>
                        Queimar permanentemente
                      </Button>
                    ) : (
                      <div className="flex gap-2">
                        <Button variant="secondary" disabled={busy} onClick={() => setConfirmBurn(false)}>
                          Cancelar
                        </Button>
                        <Button
                          fullWidth
                          variant="danger"
                          disabled={busy}
                          onClick={() =>
                            void runAction('Queima do NFT', async () => {
                              const built = buildNftBurnTx({
                                account,
                                utxos,
                                nftId: selected.nftId,
                                nftOutpoint: { txid: selected.txid, vout: selected.vout, scriptPubKeyHex: selected.scriptPubKeyHex },
                                feeRateSatPerVbyte,
                              });
                              return (await walletApi.broadcast(built.rawTxHex)).txid;
                            })
                          }
                        >
                          Confirmar
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </Card>
          ) : nfts.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-sm text-stone-500 dark:text-stone-400">
                Você ainda não possui NFTs nesta carteira.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {nfts.map((nft) => (
                <button
                  key={nft.nftId}
                  onClick={() => { setSelected(nft); setError(null); setSuccess(null); setConfirmBurn(false); }}
                  className="cursor-pointer rounded-2xl border border-stone-200 bg-white p-2.5 text-left transition hover:border-amber-400 dark:border-stone-800 dark:bg-stone-900 dark:hover:border-amber-600"
                >
                  <NftPreview uri={nft.uri} alt={nft.name} />
                  <p className="mt-2 truncate text-sm font-semibold">{nft.name}</p>
                  <p className="truncate text-[11px] text-stone-500 dark:text-stone-400">
                    {nft.listed ? 'À venda no Marketplace' : nft.creatorHandle ?? shortenAddress(nft.creatorAddress, 6, 4)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
