import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  AtSign,
  Check,
  Copy,
  History as HistoryIcon,
  Home,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Lock,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  Store,
  Sun,
  Trash2,
  User,
  Wallet,
} from 'lucide-react';
import type {
  BalanceResponse,
  CollectionItem,
  HandleStateResponse,
  MarketListingItem,
  NftItem,
  PudimNetworkId,
  StatusResponse,
  TxHistoryItem,
  Utxo,
} from '@pudimcoin/shared';
import { walletApi } from './api/client';
import { BrandLogo } from './components/BrandLogo';
import { Button } from './components/Button';
import { Card } from './components/Card';
import { HandleTab } from './components/HandleTab';
import { HistoryTab } from './components/HistoryTab';
import { MarketplaceTab } from './components/MarketplaceTab';
import { MnemonicGrid } from './components/MnemonicGrid';
import { NftsTab } from './components/NftsTab';
import { ProfileTab } from './components/ProfileTab';
import {
  decryptMnemonic,
  deleteVault,
  loadEncryptedVault,
  saveEncryptedMnemonic,
  type EncryptedVault,
} from './lib/crypto';
import { formatPudim, formatTimestamp, parsePudimToSats, shortenAddress } from './lib/format';
import {
  buildAndSignP2wpkhTx,
  createMnemonic,
  deriveAccountFromSecret,
  exportAccountWif,
  isValidMnemonic,
  isValidPudimAddress,
  isValidWif,
  isWifSecret,
  normalizeMnemonic,
  WIF_SECRET_PREFIX,
  type DerivedAccount,
} from './lib/wallet';

type TabId = 'home' | 'send' | 'receive' | 'handles' | 'nfts' | 'market' | 'profiles' | 'history' | 'settings';
type OnboardingStep = 'welcome' | 'create-show' | 'create-password' | 'import' | 'import-wif';

const AUTO_LOCK_MS = 10 * 60 * 1000;
const MIN_PASSWORD_LEN = 8;

const INPUT_CLASS =
  'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500 dark:focus:ring-amber-900/60 disabled:bg-stone-100 dark:disabled:bg-stone-800/50';

export function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() =>
    document.documentElement.classList.contains('dark'),
  );
  const [vault, setVault] = useState<EncryptedVault | null>(null);
  const [vaultChecked, setVaultChecked] = useState(false);
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [network, setNetwork] = useState<PudimNetworkId>('mainnet');
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [tab, setTab] = useState<TabId>('home');
  const [step, setStep] = useState<OnboardingStep>('welcome');
  const [draftWords, setDraftWords] = useState<string[]>([]);
  const [wordCount, setWordCount] = useState<12 | 24>(12);
  const [importInput, setImportInput] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [balance, setBalance] = useState<BalanceResponse | null>(null);
  const [handleState, setHandleState] = useState<HandleStateResponse | null>(null);
  const [nfts, setNfts] = useState<NftItem[]>([]);
  const [collections, setCollections] = useState<CollectionItem[]>([]);
  const [listings, setListings] = useState<MarketListingItem[]>([]);
  const [utxos, setUtxos] = useState<Utxo[]>([]);
  const [history, setHistory] = useState<TxHistoryItem[]>([]);
  const [syncingWallet, setSyncingWallet] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [sendAll, setSendAll] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendTxid, setSendTxid] = useState<string | null>(null);
  const [confirmSend, setConfirmSend] = useState<{
    resolvedAddr: string;
    label: string;
    amountSats: bigint;
    feeSats: bigint;
    rawTxHex: string;
  } | null>(null);

  const [revealPassword, setRevealPassword] = useState('');
  const [revealedWords, setRevealedWords] = useState<string[] | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [wifPassword, setWifPassword] = useState('');
  const [revealedWif, setRevealedWif] = useState<string | null>(null);
  const [wifError, setWifError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pendingTrade, setPendingTrade] = useState<{ counterparty: string; theirNftId: string } | null>(null);

  const lastActivityRef = useRef<number>(Date.now());
  const walletInFlightRef = useRef(false);
  const statusInFlightRef = useRef(false);

  const toggleTheme = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      localStorage.setItem('pudim-theme', next ? 'dark' : 'light');
      return next;
    });
  }, []);

  const account: DerivedAccount | null = useMemo(() => {
    if (!mnemonic) return null;
    try {
      return deriveAccountFromSecret(mnemonic, network, 0);
    } catch {
      return null;
    }
  }, [mnemonic, network]);

  const usingWif = Boolean(mnemonic && isWifSecret(mnemonic));

  useEffect(() => {
    void loadEncryptedVault()
      .then((v) => setVault(v))
      .finally(() => setVaultChecked(true));
  }, []);

  const refreshStatus = useCallback(async () => {
    if (statusInFlightRef.current) return;
    statusInFlightRef.current = true;
    try {
      const s = await walletApi.getStatus();
      setStatus(s);
      setNetwork(s.network);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'API indisponível');
    } finally {
      statusInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const onResume = () => {
      if (!document.hidden) void refreshStatus();
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('online', onResume);
    return () => {
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('online', onResume);
    };
  }, [refreshStatus]);

  const refreshWallet = useCallback(async () => {
    if (!account || walletInFlightRef.current) return;
    walletInFlightRef.current = true;
    setSyncingWallet(true);
    try {
      const [bal, utxoRes, histRes, hState, nftRes, marketRes] = await Promise.all([
        walletApi.getBalance(account.address),
        walletApi.getUtxos(account.address),
        walletApi.getHistory(account.address),
        walletApi.getHandleState(account.address),
        walletApi.getMyNfts(account.address),
        walletApi.getMarketplace(),
      ]);
      setBalance(bal);
      setUtxos(utxoRes.utxos);
      setHistory(histRes.items);
      setHandleState(hState);
      setNfts(nftRes.nfts);
      setCollections(nftRes.collections);
      setListings(marketRes.listings);
      setWalletError(null);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : 'Erro ao atualizar carteira');
    } finally {
      walletInFlightRef.current = false;
      setSyncingWallet(false);
    }
  }, [account]);

  useEffect(() => {
    if (!account) return;
    void refreshWallet();

    let source: EventSource | null = null;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;
    const stopFallback = () => {
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };
    const startFallback = () => {
      if (fallbackTimer || document.hidden) return;
      fallbackTimer = setInterval(() => {
        if (!document.hidden) {
          void refreshWallet();
          void refreshStatus();
        }
      }, 30_000);
    };
    const closeStream = () => {
      stopFallback();
      if (source) {
        source.close();
        source = null;
      }
    };
    const openStream = () => {
      if (document.hidden || source) return;
      source = new EventSource(`/api/address/${encodeURIComponent(account.address)}/events`);
      source.onopen = () => {
        stopFallback();
      };
      source.onerror = () => {
        startFallback();
      };
      source.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as
            | { type: 'block'; nodeHeight: number; indexedHeight: number }
            | { type: 'address_update' };
          if (msg.type === 'block') {
            setStatus((prev) =>
              prev
                ? {
                    ...prev,
                    nodeHeight: msg.nodeHeight,
                    indexedHeight: msg.indexedHeight,
                    synced: msg.nodeHeight > 0 && msg.indexedHeight >= msg.nodeHeight,
                  }
                : prev,
            );
          } else if (msg.type === 'address_update') {
            void refreshWallet();
          }
        } catch {
          // Ignore malformed keepalive frames.
        }
      };
    };

    openStream();
    const onVisibility = () => {
      if (document.hidden) {
        closeStream();
      } else {
        void refreshWallet();
        openStream();
      }
    };
    const onOnline = () => {
      void refreshWallet();
      void refreshStatus();
      openStream();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    return () => {
      closeStream();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [account, refreshWallet, refreshStatus]);

  useEffect(() => {
    if (!account) {
      setQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(account.address, { margin: 2, width: 220, color: { dark: '#1c1917', light: '#ffffff' } })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [account]);

  const lockWallet = useCallback(() => {
    setMnemonic(null);
    setRevealedWords(null);
    setRevealPassword('');
    setRevealError(null);
    setRevealedWif(null);
    setWifPassword('');
    setWifError(null);
    setPassword('');
    setConfirmSend(null);
    setTab('home');
  }, []);

  useEffect(() => {
    if (!mnemonic) return;
    const touch = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'scroll'];
    for (const ev of events) window.addEventListener(ev, touch, { passive: true });
    const checker = setInterval(() => {
      if (Date.now() - lastActivityRef.current > AUTO_LOCK_MS) {
        lockWallet();
      }
    }, 15_000);
    return () => {
      for (const ev of events) window.removeEventListener(ev, touch);
      clearInterval(checker);
    };
  }, [mnemonic, lockWallet]);

  async function handleCopy(text: string) {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function startCreate(words: 12 | 24) {
    setWordCount(words);
    const phrase = createMnemonic(words);
    setDraftWords(phrase.split(' '));
    setPassword('');
    setPasswordConfirm('');
    setAuthError(null);
    setStep('create-show');
  }

  async function handleSaveNewWallet() {
    if (password.length < MIN_PASSWORD_LEN) {
      setAuthError(`A senha precisa ter pelo menos ${MIN_PASSWORD_LEN} caracteres.`);
      return;
    }
    if (password !== passwordConfirm) {
      setAuthError('As senhas não coincidem.');
      return;
    }
    setBusy(true);
    setAuthError(null);
    try {
      const phrase = draftWords.join(' ');
      const saved = await saveEncryptedMnemonic(phrase, password);
      setVault(saved);
      setMnemonic(phrase);
      setDraftWords([]);
      setPassword('');
      setPasswordConfirm('');
      lastActivityRef.current = Date.now();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Erro ao salvar carteira.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportWallet() {
    const normalized = normalizeMnemonic(importInput);
    if (!isValidMnemonic(normalized)) {
      setAuthError('Frase de recuperação inválida. Confira as palavras e a ordem.');
      return;
    }
    if (password.length < MIN_PASSWORD_LEN) {
      setAuthError(`A senha precisa ter pelo menos ${MIN_PASSWORD_LEN} caracteres.`);
      return;
    }
    if (password !== passwordConfirm) {
      setAuthError('As senhas não coincidem.');
      return;
    }
    setBusy(true);
    setAuthError(null);
    try {
      const saved = await saveEncryptedMnemonic(normalized, password);
      setVault(saved);
      setMnemonic(normalized);
      setImportInput('');
      setPassword('');
      setPasswordConfirm('');
      lastActivityRef.current = Date.now();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Erro ao importar carteira.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportWif() {
    const rawWif = importInput.trim();
    if (!isValidWif(rawWif, network)) {
      setAuthError(`Chave privada WIF inválida para a rede ${network}.`);
      return;
    }
    if (password.length < MIN_PASSWORD_LEN) {
      setAuthError(`A senha precisa ter pelo menos ${MIN_PASSWORD_LEN} caracteres.`);
      return;
    }
    if (password !== passwordConfirm) {
      setAuthError('As senhas não coincidem.');
      return;
    }
    setBusy(true);
    setAuthError(null);
    try {
      const secret = `${WIF_SECRET_PREFIX}${rawWif}`;
      const saved = await saveEncryptedMnemonic(secret, password);
      setVault(saved);
      setMnemonic(secret);
      setImportInput('');
      setPassword('');
      setPasswordConfirm('');
      lastActivityRef.current = Date.now();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Erro ao importar chave privada.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevealWif() {
    if (!vault || !account) return;
    setWifError(null);
    try {
      await decryptMnemonic(vault, wifPassword);
      setRevealedWif(exportAccountWif(account));
      setWifPassword('');
    } catch {
      setWifError('Senha incorreta.');
    }
  }

  async function handleUnlock() {
    if (!vault) return;
    setBusy(true);
    setAuthError(null);
    try {
      const plain = await decryptMnemonic(vault, password);
      setMnemonic(plain);
      setPassword('');
      lastActivityRef.current = Date.now();
    } catch {
      setAuthError('Senha incorreta.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrepareSend() {
    if (!account) return;
    setSendError(null);
    setSendTxid(null);
    setBusy(true);
    try {
      const rawTarget = sendTo.trim();
      if (!rawTarget) throw new Error('Informe um endereço Pudimcoin ou @handle.');

      let resolvedAddr = rawTarget;
      let label = rawTarget;
      if (rawTarget.startsWith('@')) {
        const res = await walletApi.resolveHandle(rawTarget);
        if (!res.address) throw new Error(`O handle ${res.handle} não foi encontrado.`);
        resolvedAddr = res.address;
        label = `${res.handle} (${shortenAddress(res.address)})`;
      } else if (!isValidPudimAddress(rawTarget, account.network)) {
        throw new Error('Endereço inválido para esta rede.');
      }

      const amountSats = sendAll ? 0n : parsePudimToSats(sendAmount);
      if (!sendAll && amountSats === null) {
        throw new Error('Informe um valor válido em PUDIM.');
      }

      const feeRate = status?.suggestedFeeRateSatPerVbyte ?? 10;
      const built = buildAndSignP2wpkhTx({
        account,
        utxos,
        toAddress: resolvedAddr,
        amountSats: amountSats ?? 0n,
        feeRateSatPerVbyte: feeRate,
        sendAll,
      });

      const finalAmount = sendAll
        ? BigInt(balance?.spendableSats ?? '0') - built.feeSats
        : (amountSats ?? 0n);

      setConfirmSend({
        resolvedAddr,
        label,
        amountSats: finalAmount,
        feeSats: built.feeSats,
        rawTxHex: built.rawTxHex,
      });
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Erro ao preparar envio.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmBroadcast() {
    if (!confirmSend) return;
    setBusy(true);
    setSendError(null);
    try {
      const res = await walletApi.broadcast(confirmSend.rawTxHex);
      setSendTxid(res.txid);
      setConfirmSend(null);
      setSendTo('');
      setSendAmount('');
      setSendAll(false);
      await refreshWallet();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Transação recusada pela rede.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevealMnemonic() {
    if (!vault) return;
    setRevealError(null);
    try {
      const plain = await decryptMnemonic(vault, revealPassword);
      setRevealedWords(plain.split(' '));
      setRevealPassword('');
    } catch {
      setRevealError('Senha incorreta.');
    }
  }

  async function handleDeleteWallet() {
    await deleteVault();
    setVault(null);
    lockWallet();
    setDeleteConfirm(false);
    setStep('welcome');
  }

  const themeButton = (
    <Button
      variant="ghost"
      onClick={toggleTheme}
      title={darkMode ? 'Tema claro' : 'Tema escuro'}
      aria-label={darkMode ? 'Ativar tema claro' : 'Ativar tema escuro'}
    >
      {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </Button>
  );

  if (!vaultChecked) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <BrandLogo size={48} />
      </div>
    );
  }

  if (!vault) {
    return (
      <div className="relative mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-8">
        <div className="absolute top-4 right-4">{themeButton}</div>

        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <BrandLogo size={56} />
          <h1 className="text-2xl font-bold tracking-tight">Pudimcoin Wallet</h1>
          <p className="text-sm text-stone-500 dark:text-stone-400">
            Autocustodial, leve e segura. Suas chaves nunca saem deste aparelho.
          </p>
        </div>

        <Card>
          {step === 'welcome' && (
            <div className="space-y-3">
              <Button fullWidth onClick={() => startCreate(12)}>
                <Wallet className="h-4 w-4" />
                Criar nova carteira (12 palavras)
              </Button>
              <Button fullWidth variant="secondary" onClick={() => startCreate(24)}>
                <ShieldCheck className="h-4 w-4" />
                Criar com segurança extra (24 palavras)
              </Button>
              <Button
                fullWidth
                variant="ghost"
                onClick={() => {
                  setAuthError(null);
                  setImportInput('');
                  setPassword('');
                  setPasswordConfirm('');
                  setStep('import');
                }}
              >
                <KeyRound className="h-4 w-4" />
                Já tenho frase de recuperação
              </Button>
              <Button
                fullWidth
                variant="ghost"
                onClick={() => {
                  setAuthError(null);
                  setImportInput('');
                  setPassword('');
                  setPasswordConfirm('');
                  setStep('import-wif');
                }}
              >
                <KeyRound className="h-4 w-4" />
                Importar chave privada (WIF do Core)
              </Button>
            </div>
          )}

          {step === 'create-show' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Sua frase de recuperação ({wordCount} palavras)</h2>
                <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
                  Você pode avançar agora, mas recomendamos salvar estas palavras antes de receber moedas.
                </p>
              </div>
              <div className="flex gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <p>
                  <strong>Importante:</strong> anote esta frase em local seguro e nunca compartilhe. Se você perder acesso
                  a este aparelho ou esquecer sua senha, ela é a <strong>única forma</strong> de recuperar sua conta e seus
                  ativos.
                </p>
              </div>
              <MnemonicGrid words={draftWords} />
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setStep('welcome')}>
                  Voltar
                </Button>
                <Button fullWidth onClick={() => setStep('create-password')}>
                  Continuar
                </Button>
              </div>
            </div>
          )}

          {step === 'create-password' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Crie uma senha local</h2>
                <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
                  Ela criptografa sua carteira neste aparelho (AES-256-GCM). Não podemos recuperá-la se esquecer.
                </p>
              </div>
              <input
                type="password"
                placeholder="Senha (mínimo 8 caracteres)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={INPUT_CLASS}
              />
              <input
                type="password"
                placeholder="Repita a senha"
                value={passwordConfirm}
                onChange={(e) => setPasswordConfirm(e.target.value)}
                className={INPUT_CLASS}
              />
              {authError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{authError}</p>}
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setStep('create-show')}>
                  Voltar
                </Button>
                <Button fullWidth disabled={busy} onClick={() => void handleSaveNewWallet()}>
                  {busy ? 'Criptografando...' : 'Finalizar e abrir carteira'}
                </Button>
              </div>
            </div>
          )}

          {step === 'import' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Importar carteira</h2>
                <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
                  Cole ou digite suas 12 ou 24 palavras separadas por espaço.
                </p>
              </div>
              <textarea
                rows={3}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="palavra1 palavra2 palavra3 ..."
                value={importInput}
                onChange={(e) => setImportInput(e.target.value)}
                className={`${INPUT_CLASS} font-mono`}
              />
              <input
                type="password"
                placeholder="Nova senha local (mínimo 8 caracteres)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={INPUT_CLASS}
              />
              <input
                type="password"
                placeholder="Repita a senha"
                value={passwordConfirm}
                onChange={(e) => setPasswordConfirm(e.target.value)}
                className={INPUT_CLASS}
              />
              {authError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{authError}</p>}
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setStep('welcome')}>
                  Voltar
                </Button>
                <Button fullWidth disabled={busy} onClick={() => void handleImportWallet()}>
                  {busy ? 'Importando...' : 'Importar'}
                </Button>
              </div>
            </div>
          )}

          {step === 'import-wif' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Importar chave privada (WIF)</h2>
                <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
                  No Pudimcoin Core, execute <span className="font-mono">dumpprivkey &quot;&lt;endereço&gt;&quot;</span> e cole a chave abaixo (rede: <strong>{network}</strong>).
                </p>
              </div>
              <input
                type="password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Cole sua chave WIF aqui"
                value={importInput}
                onChange={(e) => setImportInput(e.target.value)}
                className={`${INPUT_CLASS} font-mono`}
              />
              <input
                type="password"
                placeholder="Nova senha local (mínimo 8 caracteres)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={INPUT_CLASS}
              />
              <input
                type="password"
                placeholder="Repita a senha"
                value={passwordConfirm}
                onChange={(e) => setPasswordConfirm(e.target.value)}
                className={INPUT_CLASS}
              />
              {authError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{authError}</p>}
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setStep('welcome')}>
                  Voltar
                </Button>
                <Button fullWidth disabled={busy} onClick={() => void handleImportWif()}>
                  {busy ? 'Importando...' : 'Importar WIF'}
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (!mnemonic || !account) {
    return (
      <div className="relative mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-8">
        <div className="absolute top-4 right-4">{themeButton}</div>

        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <BrandLogo size={52} />
          <h1 className="text-xl font-bold">Pudimcoin Wallet</h1>
          <p className="text-xs text-stone-500 dark:text-stone-400">Digite sua senha para desbloquear.</p>
        </div>
        <Card>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void handleUnlock();
            }}
          >
            <input
              type="password"
              autoFocus
              placeholder="Sua senha local"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={INPUT_CLASS}
            />
            {authError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{authError}</p>}
            <Button type="submit" fullWidth disabled={busy || password.length === 0}>
              <Lock className="h-4 w-4" />
              {busy ? 'Desbloqueando...' : 'Desbloquear'}
            </Button>
          </form>
        </Card>
      </div>
    );
  }

  const desktopNavItems: Array<{ id: TabId; label: string; icon: typeof Home; badge?: number }> = [
    { id: 'home', label: 'Início', icon: Home },
    { id: 'send', label: 'Enviar', icon: ArrowUpRight },
    { id: 'receive', label: 'Receber', icon: ArrowDownLeft },
    { id: 'nfts', label: 'NFTs', icon: ImageIcon },
    { id: 'market', label: 'Market', icon: Store },
    { id: 'handles', label: 'Handle', icon: AtSign, badge: handleState?.incomingOffers.length ?? 0 },
    { id: 'profiles', label: 'Perfis', icon: User },
    { id: 'history', label: 'Histórico', icon: HistoryIcon },
  ];

  const mobileMainItems: Array<{ id: TabId; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Início', icon: Home },
    { id: 'send', label: 'Enviar', icon: ArrowUpRight },
    { id: 'receive', label: 'Receber', icon: ArrowDownLeft },
    { id: 'history', label: 'Histórico', icon: HistoryIcon },
  ];

  const moreActive = tab === 'profiles' || tab === 'handles' || tab === 'nfts' || tab === 'market';
  const incomingCount = handleState?.incomingOffers.length ?? 0;

  const spendableSats = balance?.spendableSats ?? '0';
  const unconfirmedSats = BigInt(balance?.unconfirmedSats ?? '0');
  const immatureSats = BigInt(balance?.immatureSats ?? '0');
  const assetProtectedSats = BigInt(balance?.assetProtectedSats ?? '0');

  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col pb-24 sm:pb-8">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-200 bg-white/90 px-4 py-3 backdrop-blur dark:border-stone-800 dark:bg-stone-900/90">
        <div className="flex items-center gap-2.5">
          <BrandLogo size={32} />
          <div>
            <p className="text-sm font-bold leading-tight">Pudimcoin</p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              {status ? `${status.network} · bloco ${status.indexedHeight}` : statusError ? 'Offline' : 'Conectando...'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" onClick={() => void refreshWallet()} title="Atualizar" aria-label="Atualizar">
            <RefreshCw className={`h-4 w-4 ${syncingWallet ? 'animate-spin' : ''}`} />
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setMoreOpen(false);
              setTab('settings');
            }}
            title="Configurações"
            aria-label="Configurações"
            className={tab === 'settings' ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300' : ''}
          >
            <Settings className="h-4 w-4" />
          </Button>
          <Button variant="ghost" onClick={lockWallet} title="Bloquear" aria-label="Bloquear">
            <Lock className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <nav className="hidden flex-wrap justify-center gap-1 border-b border-stone-200 bg-white px-3 py-2 sm:flex dark:border-stone-800 dark:bg-stone-900">
        {desktopNavItems.map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition ${
              tab === id
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                : 'text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
            {badge ? (
              <span className="rounded-full bg-amber-600 px-1.5 text-[10px] font-bold text-white">{badge}</span>
            ) : null}
          </button>
        ))}
      </nav>

      <main className="flex-1 space-y-4 px-4 py-5">
        {walletError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
            {walletError}
          </div>
        )}

        {tab === 'home' && (
          <>
            <Card className="border-amber-200 bg-linear-to-br from-amber-50 to-white dark:border-amber-800/60 dark:from-amber-950/40 dark:to-stone-900">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-amber-800 dark:text-amber-400">Minha conta</p>
                  <p className="truncate text-lg font-bold text-stone-900 dark:text-stone-100">
                    {balance?.handle ?? 'Sem @handle ainda'}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-xs text-stone-600 dark:text-stone-400">
                    {account.address}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                  <Button variant="secondary" onClick={() => setTab('handles')}>
                    {balance?.handle ? 'Gerenciar handle' : 'Criar handle'}
                  </Button>
                  <Button variant="secondary" onClick={() => void handleCopy(account.address)}>
                    {copied ? (
                      <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {copied ? 'Copiado' : 'Copiar'}
                  </Button>
                </div>
              </div>
            </Card>

            <Card>
              <p className="text-xs font-medium text-stone-500 dark:text-stone-400">Disponível</p>
              <p className="mt-1 text-3xl font-bold tracking-tight text-stone-900 dark:text-stone-100">
                {formatPudim(spendableSats)}{' '}
                <span className="text-base font-semibold text-amber-700 dark:text-amber-400">PUDIM</span>
              </p>

              {(unconfirmedSats > 0n || immatureSats > 0n || assetProtectedSats > 0n) && (
                <div className="mt-4 space-y-1.5 border-t border-stone-100 pt-3 text-xs text-stone-600 dark:border-stone-800 dark:text-stone-400">
                  {unconfirmedSats > 0n && (
                    <div className="flex justify-between">
                      <span>A confirmar</span>
                      <span className="font-semibold text-stone-900 dark:text-stone-200">
                        {formatPudim(unconfirmedSats)} PUDIM
                      </span>
                    </div>
                  )}
                  {immatureSats > 0n && (
                    <div className="flex justify-between">
                      <span>Em liberação (mineração)</span>
                      <span className="font-semibold text-stone-900 dark:text-stone-200">
                        {formatPudim(immatureSats)} PUDIM
                      </span>
                    </div>
                  )}
                  {assetProtectedSats > 0n && (
                    <div className="flex justify-between">
                      <span>Reservado em ativos (@handle/NFT)</span>
                      <span className="font-semibold text-stone-900 dark:text-stone-200">
                        {formatPudim(assetProtectedSats)} PUDIM
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="mt-5 grid grid-cols-2 gap-3">
                <Button fullWidth onClick={() => setTab('send')}>
                  <ArrowUpRight className="h-4 w-4" />
                  Enviar
                </Button>
                <Button fullWidth variant="secondary" onClick={() => setTab('receive')}>
                  <ArrowDownLeft className="h-4 w-4" />
                  Receber
                </Button>
              </div>
            </Card>

            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">Atividade recente</h2>
                <button
                  onClick={() => setTab('history')}
                  className="cursor-pointer text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
                >
                  Ver tudo
                </button>
              </div>
              {history.length === 0 ? (
                <p className="py-4 text-center text-xs text-stone-500 dark:text-stone-400">
                  Nenhuma transação encontrada ainda.
                </p>
              ) : (
                <ul className="divide-y divide-stone-100 dark:divide-stone-800">
                  {history.slice(0, 5).map((item) => (
                    <li key={item.txid} className="flex items-center justify-between py-2.5 text-sm">
                      <div>
                        <p className="font-medium text-stone-900 dark:text-stone-100">
                          {item.isAssetTx
                            ? 'Ação de ativo (@handle/NFT)'
                            : item.direction === 'in'
                              ? 'Recebido'
                              : item.direction === 'out'
                                ? 'Enviado'
                                : 'Movimento próprio'}
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400">
                          {item.confirmations === 0 ? 'A confirmar' : `${item.confirmations} conf.`} ·{' '}
                          {formatTimestamp(item.timestamp)}
                        </p>
                      </div>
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
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}

        {tab === 'send' && (
          <Card>
            <h2 className="mb-4 text-lg font-semibold">Enviar PUDIM</h2>
            {!confirmSend ? (
              <div className="space-y-4">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
                    Para (endereço ou @handle)
                  </span>
                  <input
                    type="text"
                    placeholder="pudim1... ou @handle"
                    value={sendTo}
                    onChange={(e) => setSendTo(e.target.value)}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </label>

                <label className="block">
                  <div className="mb-1 flex items-center justify-between text-xs font-medium text-stone-700 dark:text-stone-300">
                    <span>Valor (PUDIM)</span>
                    <button
                      type="button"
                      onClick={() => setSendAll((v) => !v)}
                      className="cursor-pointer font-semibold text-amber-700 hover:underline dark:text-amber-400"
                    >
                      {sendAll ? 'Informar valor' : `Usar máximo (${formatPudim(spendableSats)})`}
                    </button>
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={sendAll}
                    placeholder={sendAll ? 'Tudo disponível menos a taxa' : '0,00'}
                    value={sendAll ? '' : sendAmount}
                    onChange={(e) => setSendAmount(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </label>

                <p className="text-xs text-stone-500 dark:text-stone-400">
                  A taxa automática (~{status?.suggestedFeeRateSatPerVbyte ?? 10} sat/vB) é calculada antes de você
                  confirmar. UTXOs de @handle e NFTs nunca são gastos por engano.
                </p>

                {sendError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{sendError}</p>}
                {sendTxid && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
                    <p className="font-semibold">Transação enviada!</p>
                    <p className="mt-1 break-all font-mono">{sendTxid}</p>
                  </div>
                )}

                <Button fullWidth disabled={busy} onClick={() => void handlePrepareSend()}>
                  Revisar envio
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm dark:border-stone-700 dark:bg-stone-800/70">
                  <div className="flex justify-between gap-2">
                    <span className="text-stone-500 dark:text-stone-400">Destino</span>
                    <span className="truncate font-mono font-medium">{confirmSend.label}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-stone-500 dark:text-stone-400">Valor</span>
                    <span className="font-semibold">{formatPudim(confirmSend.amountSats)} PUDIM</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-stone-500 dark:text-stone-400">Taxa da rede</span>
                    <span>{formatPudim(confirmSend.feeSats)} PUDIM</span>
                  </div>
                </div>
                {sendError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{sendError}</p>}
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirmSend(null)}>
                    Cancelar
                  </Button>
                  <Button fullWidth disabled={busy} onClick={() => void handleConfirmBroadcast()}>
                    {busy ? 'Assinando e enviando...' : 'Confirmar e enviar'}
                  </Button>
                </div>
              </div>
            )}
          </Card>
        )}

        {tab === 'receive' && (
          <Card className="flex flex-col items-center text-center">
            <h2 className="text-lg font-semibold">Receber PUDIM</h2>
            {balance?.handle && (
              <p className="mt-1 text-base font-bold text-amber-700 dark:text-amber-400">{balance.handle}</p>
            )}
            <div className="my-5 rounded-2xl border border-stone-200 bg-white p-3 dark:border-stone-700">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="QR Code" width={220} height={220} />
              ) : (
                <div className="flex h-[220px] w-[220px] items-center justify-center text-xs text-stone-400">
                  Gerando QR...
                </div>
              )}
            </div>
            <p className="w-full break-all rounded-xl bg-stone-100 px-3 py-2.5 font-mono text-xs text-stone-800 dark:bg-stone-800 dark:text-stone-200">
              {account.address}
            </p>
            <Button className="mt-4" fullWidth onClick={() => void handleCopy(account.address)}>
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Endereço copiado!' : 'Copiar endereço'}
            </Button>
          </Card>
        )}

        {tab === 'nfts' && (
          <NftsTab
            account={account}
            utxos={utxos}
            nfts={nfts}
            collections={collections}
            feeRateSatPerVbyte={status?.suggestedFeeRateSatPerVbyte ?? 10}
            initialTrade={pendingTrade}
            onConsumeInitialTrade={() => setPendingTrade(null)}
            onRefresh={refreshWallet}
          />
        )}

        {tab === 'market' && (
          <MarketplaceTab
            account={account}
            utxos={utxos}
            listings={listings}
            feeRateSatPerVbyte={status?.suggestedFeeRateSatPerVbyte ?? 10}
            onRefresh={refreshWallet}
          />
        )}

        {tab === 'handles' && (
          <HandleTab
            account={account}
            utxos={utxos}
            handleState={handleState}
            feeRateSatPerVbyte={status?.suggestedFeeRateSatPerVbyte ?? 10}
            onRefresh={refreshWallet}
          />
        )}

        {tab === 'profiles' && (
          <ProfileTab
            account={account}
            utxos={utxos}
            feeRateSatPerVbyte={status?.suggestedFeeRateSatPerVbyte ?? 10}
            onRefresh={refreshWallet}
            onSendTo={(target) => {
              setSendTo(target);
              setConfirmSend(null);
              setSendError(null);
              setSendTxid(null);
              setTab('send');
            }}
            onProposeTrade={(counterparty, theirNftId) => {
              setPendingTrade({ counterparty, theirNftId });
              setTab('nfts');
            }}
          />
        )}

        {tab === 'history' && <HistoryTab items={history} />}

        {tab === 'settings' && (
          <div className="space-y-4">
            <Card>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">Aparência</h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Modo atual: {darkMode ? 'Escuro' : 'Claro'}
                  </p>
                </div>
                <Button variant="secondary" onClick={toggleTheme}>
                  {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                  {darkMode ? 'Usar claro' : 'Usar escuro'}
                </Button>
              </div>
            </Card>

            {usingWif ? (
              <Card>
                <h2 className="text-sm font-semibold">Backup da carteira</h2>
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                  Esta carteira foi importada por chave privada (WIF), por isso não possui frase de 12/24 palavras. Guarde sua chave WIF abaixo em local seguro.
                </p>
              </Card>
            ) : (
              <Card>
                <h2 className="text-sm font-semibold">Frase de recuperação</h2>
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                  Confirme sua senha local para exibir suas palavras. Nunca compartilhe com ninguém.
                </p>
                {!revealedWords ? (
                  <div className="mt-3 flex gap-2">
                    <input
                      type="password"
                      placeholder="Sua senha local"
                      value={revealPassword}
                      onChange={(e) => setRevealPassword(e.target.value)}
                      className={`${INPUT_CLASS} flex-1 py-2`}
                    />
                    <Button variant="secondary" onClick={() => void handleRevealMnemonic()}>
                      Mostrar
                    </Button>
                  </div>
                ) : (
                  <div className="mt-3 space-y-3">
                    <MnemonicGrid words={revealedWords} />
                    <Button variant="secondary" fullWidth onClick={() => setRevealedWords(null)}>
                      Ocultar palavras
                    </Button>
                  </div>
                )}
                {revealError && <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">{revealError}</p>}
              </Card>
            )}

            <Card>
              <h2 className="text-sm font-semibold">Exportar chave privada (WIF para o Core)</h2>
              <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                Permite abrir este mesmo endereço (com saldo, @handle, NFTs e bio) no Pudimcoin Core. Nunca compartilhe essa chave.
              </p>
              {!revealedWif ? (
                <div className="mt-3 flex gap-2">
                  <input
                    type="password"
                    placeholder="Sua senha local"
                    value={wifPassword}
                    onChange={(e) => setWifPassword(e.target.value)}
                    className={`${INPUT_CLASS} flex-1 py-2`}
                  />
                  <Button variant="secondary" onClick={() => void handleRevealWif()}>
                    Mostrar WIF
                  </Button>
                </div>
              ) : (
                <div className="mt-3 space-y-2.5 text-xs">
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-700/70 dark:bg-amber-950/40">
                    <p className="font-medium text-amber-900 dark:text-amber-200">Sua chave WIF:</p>
                    <p className="mt-1 break-all font-mono text-[11px] text-stone-900 dark:text-stone-100">
                      {revealedWif}
                    </p>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 dark:border-stone-800 dark:bg-stone-800/60">
                    <p className="text-stone-500 dark:text-stone-400">Comando no Pudimcoin Core:</p>
                    <p className="mt-1 break-all font-mono text-[11px] text-stone-900 dark:text-stone-100">
                      importprivkey &quot;{revealedWif}&quot; &quot;&quot; true
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" fullWidth onClick={() => void handleCopy(revealedWif)}>
                      <Copy className="h-4 w-4" />
                      Copiar WIF
                    </Button>
                    <Button variant="secondary" fullWidth onClick={() => setRevealedWif(null)}>
                      Ocultar
                    </Button>
                  </div>
                </div>
              )}
              {wifError && <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">{wifError}</p>}
            </Card>

            <Card>
              <h2 className="text-sm font-semibold">Informações</h2>
              <div className="mt-2 space-y-1 text-xs text-stone-600 dark:text-stone-400">
                <p>Rede: <strong className="text-stone-900 dark:text-stone-100">{network}</strong></p>
                <p>
                  Origem:{' '}
                  <span className="font-mono">
                    {usingWif ? 'Chave privada (WIF)' : `BIP84 (${account.path})`}
                  </span>
                </p>
                <p>
                  Sincronização:{' '}
                  <strong className="text-stone-900 dark:text-stone-100">
                    {status ? `${status.indexedHeight} / ${status.nodeHeight}` : 'Offline'}
                  </strong>
                </p>
              </div>
              <Button className="mt-4" variant="secondary" fullWidth onClick={lockWallet}>
                <Lock className="h-4 w-4" />
                Bloquear carteira agora
              </Button>
            </Card>

            <Card className="border-red-200 dark:border-red-900/70">
              <h2 className="text-sm font-semibold text-red-700 dark:text-red-400">Remover carteira deste aparelho</h2>
              <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
                Apaga apenas o cofre criptografado local. Você poderá restaurar usando sua frase de recuperação.
              </p>
              {!deleteConfirm ? (
                <Button className="mt-3" variant="danger" onClick={() => setDeleteConfirm(true)}>
                  <Trash2 className="h-4 w-4" />
                  Remover carteira
                </Button>
              ) : (
                <div className="mt-3 flex gap-2">
                  <Button variant="secondary" onClick={() => setDeleteConfirm(false)}>
                    Cancelar
                  </Button>
                  <Button variant="danger" onClick={() => void handleDeleteWallet()}>
                    Confirmar remoção
                  </Button>
                </div>
              )}
            </Card>
          </div>
        )}
      </main>

      {moreOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/30 backdrop-blur-[1px] sm:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="safe-pb absolute right-0 bottom-0 left-0 space-y-2 rounded-t-2xl border-t border-stone-200 bg-white p-4 shadow-xl dark:border-stone-800 dark:bg-stone-900"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-1 text-xs font-semibold text-stone-500 dark:text-stone-400">Mais opções</p>
            <button
              onClick={() => {
                setTab('market');
                setMoreOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium ${
                tab === 'market'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-stone-50 text-stone-900 hover:bg-stone-100 dark:bg-stone-800 dark:text-stone-100'
              }`}
            >
              <Store className="h-5 w-5" />
              Marketplace
            </button>
            <button
              onClick={() => {
                setTab('nfts');
                setMoreOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium ${
                tab === 'nfts'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-stone-50 text-stone-900 hover:bg-stone-100 dark:bg-stone-800 dark:text-stone-100'
              }`}
            >
              <ImageIcon className="h-5 w-5" />
              Meus NFTs ({nfts.length})
            </button>
            <button
              onClick={() => {
                setTab('profiles');
                setMoreOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium ${
                tab === 'profiles'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-stone-50 text-stone-900 hover:bg-stone-100 dark:bg-stone-800 dark:text-stone-100'
              }`}
            >
              <User className="h-5 w-5" />
              Perfis e busca de usuários
            </button>
            <button
              onClick={() => {
                setTab('handles');
                setMoreOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium ${
                tab === 'handles'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-stone-50 text-stone-900 hover:bg-stone-100 dark:bg-stone-800 dark:text-stone-100'
              }`}
            >
              <span className="flex items-center gap-3">
                <AtSign className="h-5 w-5" />
                Meu @handle
              </span>
              {incomingCount > 0 && (
                <span className="rounded-full bg-amber-600 px-2 py-0.5 text-xs font-bold text-white">
                  {incomingCount}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      <nav className="safe-pb fixed right-0 bottom-0 left-0 z-10 grid grid-cols-5 border-t border-stone-200 bg-white/95 px-2 pt-2 backdrop-blur sm:hidden dark:border-stone-800 dark:bg-stone-900/95">
        {mobileMainItems.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => {
              setMoreOpen(false);
              setTab(id);
            }}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] font-medium ${
              tab === id ? 'text-amber-700 dark:text-amber-400' : 'text-stone-500 dark:text-stone-400'
            }`}
          >
            <Icon className="h-5 w-5" />
            {label}
          </button>
        ))}
        <button
          onClick={() => setMoreOpen((v) => !v)}
          className={`relative flex flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] font-medium ${
            moreActive || moreOpen ? 'text-amber-700 dark:text-amber-400' : 'text-stone-500 dark:text-stone-400'
          }`}
        >
          <LayoutGrid className="h-5 w-5" />
          Mais
          {incomingCount > 0 && (
            <span className="absolute top-0.5 right-3 h-2 w-2 rounded-full bg-amber-600" />
          )}
        </button>
      </nav>
    </div>
  );
}
