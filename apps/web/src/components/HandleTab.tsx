import { useState } from 'react';
import { AtSign, CheckCircle2, Flame, Send, XCircle } from 'lucide-react';
import {
  ASSET_FEES,
  type CheckHandleResponse,
  type HandleOffer,
  type HandleStateResponse,
  type Utxo,
} from '@pudimcoin/shared';
import { walletApi } from '../api/client';
import { formatPudim, shortenAddress } from '../lib/format';
import {
  buildHandleAcceptTx,
  buildHandleBurnTx,
  buildHandleCancelTx,
  buildHandleRegisterTx,
  buildHandleRejectTx,
  buildHandleTransferTx,
  isValidPudimAddress,
  type DerivedAccount,
} from '../lib/wallet';
import { Button } from './Button';
import { Card } from './Card';

const INPUT_CLASS =
  'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500 dark:focus:ring-amber-900/60';

interface HandleTabProps {
  account: DerivedAccount;
  utxos: Utxo[];
  handleState: HandleStateResponse | null;
  feeRateSatPerVbyte: number;
  onRefresh: () => Promise<void>;
}

export function HandleTab({ account, utxos, handleState, feeRateSatPerVbyte, onRefresh }: HandleTabProps) {
  const [query, setQuery] = useState('');
  const [checkResult, setCheckResult] = useState<CheckHandleResponse | null>(null);
  const [transferTo, setTransferTo] = useState('');
  const [confirmBurn, setConfirmBurn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const owned = handleState?.owned ?? null;
  const incoming = handleState?.incomingOffers ?? [];
  const outgoing = handleState?.outgoingOffer ?? null;

  async function runAction(label: string, fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const txid = await fn();
      setSuccess(`${label} enviado! TX: ${shortenAddress(txid, 12, 10)}`);
      setConfirmBurn(false);
      setCheckResult(null);
      setQuery('');
      setTransferTo('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operação falhou.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheck() {
    const clean = query.trim().replace(/^@/, '').toLowerCase();
    if (!clean) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await walletApi.checkHandle(clean);
      setCheckResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao consultar handle.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister() {
    if (!checkResult?.available) return;
    await runAction(`Registro de ${checkResult.handle}`, async () => {
      const built = buildHandleRegisterTx({
        account,
        utxos,
        handle: checkResult.normalized,
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      return res.txid;
    });
  }

  async function handleTransfer() {
    if (!owned) return;
    await runAction(`Proposta de transferência de ${owned.handle}`, async () => {
      const raw = transferTo.trim();
      if (!raw) throw new Error('Informe o endereço ou @handle de destino.');
      let targetAddr = raw;
      if (raw.startsWith('@')) {
        const res = await walletApi.resolveHandle(raw);
        if (!res.address) throw new Error(`O handle ${res.handle} não foi encontrado.`);
        targetAddr = res.address;
      } else if (!isValidPudimAddress(raw, account.network)) {
        throw new Error('Endereço de destino inválido.');
      }
      const built = buildHandleTransferTx({
        account,
        utxos,
        handle: owned.name,
        ownerOutpoint: { txid: owned.txid, vout: owned.vout, scriptPubKeyHex: owned.scriptPubKeyHex },
        toAddress: targetAddr,
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      return res.txid;
    });
  }

  async function handleAccept(offer: HandleOffer) {
    await runAction(`Aceite de ${offer.handle}`, async () => {
      const built = buildHandleAcceptTx({
        account,
        utxos,
        handle: offer.name,
        offerOutpoint: { txid: offer.offerTxid, vout: offer.offerVout, scriptPubKeyHex: offer.offerScriptPubKeyHex },
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      return res.txid;
    });
  }

  async function handleReject(offer: HandleOffer) {
    await runAction(`Recusa de ${offer.handle}`, async () => {
      const built = buildHandleRejectTx({
        account,
        utxos,
        handle: offer.name,
        offerOutpoint: { txid: offer.offerTxid, vout: offer.offerVout, scriptPubKeyHex: offer.offerScriptPubKeyHex },
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      return res.txid;
    });
  }

  async function handleCancel() {
    if (!owned) return;
    await runAction(`Cancelamento da transferência de ${owned.handle}`, async () => {
      const built = buildHandleCancelTx({
        account,
        utxos,
        handle: owned.name,
        ownerOutpoint: { txid: owned.txid, vout: owned.vout, scriptPubKeyHex: owned.scriptPubKeyHex },
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      return res.txid;
    });
  }

  async function handleBurn() {
    if (!owned) return;
    await runAction(`Queima de ${owned.handle}`, async () => {
      const built = buildHandleBurnTx({
        account,
        utxos,
        handle: owned.name,
        ownerOutpoint: { txid: owned.txid, vout: owned.vout, scriptPubKeyHex: owned.scriptPubKeyHex },
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      return res.txid;
    });
  }

  return (
    <div className="space-y-4">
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

      {incoming.length > 0 && (
        <Card className="border-amber-300 dark:border-amber-700/70">
          <h2 className="mb-3 text-sm font-semibold">Transferências de @handle recebidas</h2>
          <div className="space-y-3">
            {incoming.map((offer) => (
              <div
                key={offer.offerTxid}
                className="flex flex-col gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3 dark:border-stone-700 dark:bg-stone-800/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base font-bold text-stone-900 dark:text-stone-100">{offer.handle}</span>
                  <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400">
                    de {shortenAddress(offer.fromAddress, 8, 6)}
                  </span>
                </div>
                {owned && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    Este endereço já possui {owned.handle}. Transfira ou queime o atual para aceitar outro.
                  </p>
                )}
                <div className="flex gap-2">
                  <Button disabled={busy || Boolean(owned)} onClick={() => void handleAccept(offer)}>
                    <CheckCircle2 className="h-4 w-4" />
                    Aceitar
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={() => void handleReject(offer)}>
                    <XCircle className="h-4 w-4" />
                    Recusar
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {!owned ? (
        <Card>
          <div className="flex items-center gap-2">
            <AtSign className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            <h2 className="text-lg font-semibold">Registrar seu @handle</h2>
          </div>
          <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            Um nome único na blockchain para receber PUDIM mais fácil. Taxa fixa queimada:{' '}
            <strong>{formatPudim(ASSET_FEES.handleRegister)} PUDIM</strong>.
          </p>

          <div className="mt-4 flex gap-2">
            <input
              type="text"
              placeholder="ex.: meu.nome"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCheckResult(null);
              }}
              className={`${INPUT_CLASS} flex-1 font-mono`}
            />
            <Button variant="secondary" disabled={busy || !query.trim()} onClick={() => void handleCheck()}>
              Verificar
            </Button>
          </div>

          {checkResult && (
            <div className="mt-4 space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm dark:border-stone-700 dark:bg-stone-800/60">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold">{checkResult.handle}</span>
                {!checkResult.valid ? (
                  <span className="text-xs font-semibold text-red-600 dark:text-red-400">Formato inválido</span>
                ) : checkResult.available ? (
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Disponível</span>
                ) : (
                  <span className="text-xs font-semibold text-red-600 dark:text-red-400">Já registrado</span>
                )}
              </div>
              {checkResult.valid && checkResult.available && (
                <Button fullWidth disabled={busy} onClick={() => void handleRegister()}>
                  Registrar {checkResult.handle} ({formatPudim(checkResult.burnFeeSats)} PUDIM)
                </Button>
              )}
            </div>
          )}
        </Card>
      ) : (
        <>
          <Card>
            <p className="text-xs font-medium text-stone-500 dark:text-stone-400">Seu handle atual</p>
            <p className="mt-0.5 text-2xl font-bold text-stone-900 dark:text-stone-100">{owned.handle}</p>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Registrado no bloco {owned.registeredHeight}
            </p>

            {owned.hasOutgoingOffer && outgoing ? (
              <div className="mt-4 space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200">
                <p>
                  Transferência pendente para <span className="font-mono font-semibold">{shortenAddress(outgoing.toAddress, 10, 8)}</span>.
                  Aguardando o destinatário aceitar ou recusar.
                </p>
                <Button variant="secondary" disabled={busy} onClick={() => void handleCancel()}>
                  Cancelar transferência
                </Button>
              </div>
            ) : (
              <div className="mt-4 space-y-3 border-t border-stone-100 pt-4 dark:border-stone-800">
                <h3 className="text-sm font-semibold">Transferir {owned.handle}</h3>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  A outra pessoa precisa aceitar a proposta para receber o @handle.
                </p>
                <input
                  type="text"
                  placeholder="Endereço de destino ou @handle"
                  value={transferTo}
                  onChange={(e) => setTransferTo(e.target.value)}
                  className={`${INPUT_CLASS} font-mono`}
                />
                <Button fullWidth disabled={busy || !transferTo.trim()} onClick={() => void handleTransfer()}>
                  <Send className="h-4 w-4" />
                  Propor transferência
                </Button>
              </div>
            )}
          </Card>

          {!owned.hasOutgoingOffer && (
            <Card className="border-red-200 dark:border-red-900/70">
              <h3 className="text-sm font-semibold text-red-700 dark:text-red-400">Queimar {owned.handle}</h3>
              <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
                Remove este @handle permanentemente da blockchain. A ação não pode ser desfeita.
              </p>
              {!confirmBurn ? (
                <Button className="mt-3" variant="danger" disabled={busy} onClick={() => setConfirmBurn(true)}>
                  <Flame className="h-4 w-4" />
                  Queimar handle
                </Button>
              ) : (
                <div className="mt-3 flex gap-2">
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirmBurn(false)}>
                    Cancelar
                  </Button>
                  <Button variant="danger" disabled={busy} onClick={() => void handleBurn()}>
                    Confirmar queima
                  </Button>
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
