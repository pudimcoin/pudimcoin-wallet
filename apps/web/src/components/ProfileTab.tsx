import { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, ArrowUpRight, Check, Copy, Search, User, X } from 'lucide-react';
import {
  PROFILE_BIO_MAX_LEN,
  type NftItem,
  type ProfileResponse,
  type UserSearchItem,
  type Utxo,
} from '@pudimcoin/shared';
import { walletApi } from '../api/client';
import { shortenAddress } from '../lib/format';
import { buildProfileSetBioTx, type DerivedAccount } from '../lib/wallet';
import { Button } from './Button';
import { Card } from './Card';
import { NftPreview } from './NftPreview';

const INPUT_CLASS =
  'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500 dark:focus:ring-amber-900/60';

interface ProfileTabProps {
  account: DerivedAccount;
  utxos: Utxo[];
  feeRateSatPerVbyte: number;
  onRefresh: () => Promise<void>;
  onSendTo: (target: string) => void;
  onProposeTrade?: (counterparty: string, theirNftId: string) => void;
}

export function ProfileTab({
  account,
  utxos,
  feeRateSatPerVbyte,
  onRefresh,
  onSendTo,
  onProposeTrade,
}: ProfileTabProps) {
  const [myProfile, setMyProfile] = useState<ProfileResponse | null>(null);
  const [bioDraft, setBioDraft] = useState('');
  const [bioBusy, setBioBusy] = useState(false);
  const [bioMsg, setBioMsg] = useState<string | null>(null);
  const [bioErr, setBioErr] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<UserSearchItem[]>([]);
  const [selectedUser, setSelectedUser] = useState<ProfileResponse | null>(null);
  const [selectedUserNfts, setSelectedUserNfts] = useState<NftItem[]>([]);
  const [selectedNft, setSelectedNft] = useState<NftItem | null>(null);
  const [loadingUserNfts, setLoadingUserNfts] = useState(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const loadMyProfile = useCallback(async () => {
    try {
      const p = await walletApi.getProfile(account.address);
      setMyProfile(p);
      setBioDraft(p.bio);
    } catch {
      setMyProfile(null);
    }
  }, [account.address]);

  useEffect(() => {
    void loadMyProfile();
  }, [loadMyProfile]);

  const byteCount = new TextEncoder().encode(bioDraft).length;

  async function handleSaveBio() {
    setBioBusy(true);
    setBioErr(null);
    setBioMsg(null);
    try {
      const built = buildProfileSetBioTx({
        account,
        utxos,
        bio: bioDraft,
        feeRateSatPerVbyte,
      });
      const res = await walletApi.broadcast(built.rawTxHex);
      setBioMsg(`Bio atualizada! Aguardando confirmação (TX: ${shortenAddress(res.txid, 10, 8)})`);
      await onRefresh();
    } catch (err) {
      setBioErr(err instanceof Error ? err.message : 'Erro ao atualizar bio.');
    } finally {
      setBioBusy(false);
    }
  }

  async function handleSearch() {
    setSearchBusy(true);
    setSelectedUser(null);
    try {
      const res = await walletApi.searchUsers(searchQuery);
      setResults(res.users);
    } catch {
      setResults([]);
    } finally {
      setSearchBusy(false);
    }
  }

  useEffect(() => {
    void handleSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function openProfile(query: string) {
    setSelectedNft(null);
    setSelectedUserNfts([]);
    setLoadingUserNfts(true);
    try {
      const p = await walletApi.getProfile(query);
      setSelectedUser(p);
      const nftRes = await walletApi.getMyNfts(p.address).catch(() => ({ nfts: [] }));
      setSelectedUserNfts(nftRes.nfts);
    } catch {
      setSelectedUser(null);
    } finally {
      setLoadingUserNfts(false);
    }
  }

  async function handleCopy(text: string) {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedAddr(true);
    setTimeout(() => setCopiedAddr(false), 1800);
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-center gap-2">
          <User className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          <h2 className="text-lg font-semibold">Meu perfil</h2>
        </div>
        <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
          Sua bio fica vinculada ao seu endereço na blockchain (funciona mesmo sem @handle).
        </p>

        <div className="mt-3 space-y-2">
          <textarea
            rows={3}
            placeholder="Escreva uma descrição curta para o seu perfil..."
            value={bioDraft}
            onChange={(e) => setBioDraft(e.target.value)}
            className={INPUT_CLASS}
          />
          <div className="flex items-center justify-between text-xs">
            <span className={byteCount > PROFILE_BIO_MAX_LEN ? 'font-semibold text-red-600 dark:text-red-400' : 'text-stone-500 dark:text-stone-400'}>
              {byteCount} / {PROFILE_BIO_MAX_LEN} bytes
            </span>
            {myProfile?.bioUpdatedHeight ? (
              <span className="text-stone-500 dark:text-stone-400">Bloco {myProfile.bioUpdatedHeight}</span>
            ) : null}
          </div>
          {bioErr && <p className="text-xs font-medium text-red-600 dark:text-red-400">{bioErr}</p>}
          {bioMsg && (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{bioMsg}</p>
          )}
          <Button
            fullWidth
            disabled={bioBusy || byteCount > PROFILE_BIO_MAX_LEN}
            onClick={() => void handleSaveBio()}
          >
            {bioBusy ? 'Salvando bio...' : 'Salvar bio na blockchain'}
          </Button>
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-sm font-semibold">Buscar usuários</h2>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSearch();
          }}
        >
          <input
            type="text"
            placeholder="Buscar por @handle ou endereço"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={`${INPUT_CLASS} flex-1 py-2`}
          />
          <Button type="submit" variant="secondary" disabled={searchBusy}>
            <Search className="h-4 w-4" />
          </Button>
        </form>

        {selectedUser ? (
          <div className="mt-4 space-y-4 rounded-xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-800/60 dark:bg-amber-950/30">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-lg font-bold text-stone-900 dark:text-stone-100">
                  {selectedUser.handle ?? shortenAddress(selectedUser.address)}
                </p>
                <p className="break-all font-mono text-xs text-stone-600 dark:text-stone-400">
                  {selectedUser.address}
                </p>
              </div>
              <Button variant="ghost" onClick={() => { setSelectedUser(null); setSelectedNft(null); }}>
                Voltar
              </Button>
            </div>
            <p className="text-sm text-stone-700 dark:text-stone-300">
              {selectedUser.bio || 'Sem bio definida.'}
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => void handleCopy(selectedUser.address)}>
                {copiedAddr ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copiedAddr ? 'Copiado' : 'Copiar'}
              </Button>
              <Button fullWidth onClick={() => onSendTo(selectedUser.handle ?? selectedUser.address)}>
                <ArrowUpRight className="h-4 w-4" />
                Enviar PUDIM
              </Button>
            </div>

            <div className="border-t border-amber-200/70 pt-3 dark:border-amber-800/50">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-600 dark:text-stone-400">
                NFTs de {selectedUser.handle ?? shortenAddress(selectedUser.address, 6, 4)}
              </h3>
              {loadingUserNfts ? (
                <p className="py-3 text-center text-xs text-stone-500 dark:text-stone-400">Carregando NFTs...</p>
              ) : selectedNft ? (
                <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-3 dark:border-stone-800 dark:bg-stone-900">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-bold">{selectedNft.name}</p>
                    <Button variant="ghost" onClick={() => setSelectedNft(null)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <NftPreview uri={selectedNft.uri} alt={selectedNft.name} />
                    <div className="space-y-2 text-xs">
                      <p className="text-stone-700 dark:text-stone-300">
                        {selectedNft.description || 'Sem descrição.'}
                      </p>
                      <p className="text-stone-500 dark:text-stone-400">
                        {selectedNft.listed ? 'À venda no Marketplace' : 'Disponível para troca'}
                      </p>
                      {!selectedNft.listed &&
                        selectedUser.address !== account.address &&
                        onProposeTrade && (
                          <Button
                            fullWidth
                            onClick={() =>
                              onProposeTrade(selectedUser.handle ?? selectedUser.address, selectedNft.nftId)
                            }
                          >
                            <ArrowLeftRight className="h-4 w-4" />
                            Propor troca
                          </Button>
                        )}
                    </div>
                  </div>
                </div>
              ) : selectedUserNfts.length === 0 ? (
                <p className="py-2 text-xs text-stone-500 dark:text-stone-400">Nenhum NFT encontrado neste perfil.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {selectedUserNfts.map((nft) => (
                    <button
                      key={nft.nftId}
                      onClick={() => setSelectedNft(nft)}
                      className="cursor-pointer rounded-xl border border-stone-200 bg-white p-2 text-left transition hover:border-amber-400 dark:border-stone-800 dark:bg-stone-900 dark:hover:border-amber-600"
                    >
                      <NftPreview uri={nft.uri} alt={nft.name} />
                      <p className="mt-1.5 truncate text-xs font-semibold">{nft.name}</p>
                      {nft.listed && (
                        <p className="truncate text-[10px] font-medium text-amber-700 dark:text-amber-400">
                          No Marketplace
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-stone-100 dark:divide-stone-800">
            {results.length === 0 ? (
              <li className="py-4 text-center text-xs text-stone-500 dark:text-stone-400">
                Nenhum usuário encontrado.
              </li>
            ) : (
              results.map((u) => (
                <li key={u.address} className="flex items-center justify-between gap-2 py-2.5">
                  <button
                    onClick={() => void openProfile(u.handle ?? u.address)}
                    className="min-w-0 flex-1 cursor-pointer text-left"
                  >
                    <p className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                      {u.handle ?? shortenAddress(u.address)}
                    </p>
                    <p className="truncate text-xs text-stone-500 dark:text-stone-400">
                      {u.bio || shortenAddress(u.address, 10, 8)}
                    </p>
                  </button>
                  <Button variant="ghost" onClick={() => void openProfile(u.handle ?? u.address)}>
                    Ver
                  </Button>
                </li>
              ))
            )}
          </ul>
        )}
      </Card>
    </div>
  );
}
