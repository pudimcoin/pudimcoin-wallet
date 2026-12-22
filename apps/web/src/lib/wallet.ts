import { base64, hex } from '@scure/base';
import { HDKey } from '@scure/bip32';
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import * as btc from '@scure/btc-signer';
import {
  ASSET_FEES,
  ASSET_OPCODES,
  ASSET_UTXO_VALUE,
  buildAssetTradeOpReturnScript,
  buildCollectionCreateOpReturnScript,
  buildHandleOpReturnScript,
  buildMarketBuyOpReturnScript,
  buildMarketCancelOpReturnScript,
  buildMarketListOpReturnScript,
  buildNftBurnOpReturnScript,
  buildNftMintOpReturnScript,
  buildNftTransferOpReturnScript,
  buildNftUpdateUriOpReturnScript,
  buildProfileBioOpReturnScript,
  DUST_THRESHOLD_SATS,
  getBip84Path,
  MARKET_BUY_TICKET_REDEEM_SCRIPT,
  MARKET_BUY_TICKET_SCRIPT_PUBKEY_HEX,
  MARKET_BUY_TICKET_SCRIPT_SIG,
  parseAssetTradeOpReturnHex,
  PUDIM_NETWORKS,
  TRADE_MAX_NFTS,
  type NftItem,
  type PudimNetworkId,
  type Utxo,
} from '@pudimcoin/shared';

export interface DerivedAccount {
  network: PudimNetworkId;
  path: string;
  address: string;
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

export interface BuiltTransaction {
  rawTxHex: string;
  feeSats: bigint;
  changeSats: bigint;
  inputCount: number;
}

export function createMnemonic(words: 12 | 24 = 12): string {
  return generateMnemonic(wordlist, words === 24 ? 256 : 128);
}

export function normalizeMnemonic(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isValidMnemonic(mnemonic: string): boolean {
  return validateMnemonic(normalizeMnemonic(mnemonic), wordlist);
}

export function deriveAccount(mnemonic: string, network: PudimNetworkId, index = 0): DerivedAccount {
  const seed = mnemonicToSeedSync(normalizeMnemonic(mnemonic));
  const master = HDKey.fromMasterSeed(seed);
  const path = getBip84Path(network, index);
  const child = master.derive(path);
  if (!child.privateKey || !child.publicKey) {
    throw new Error('Failed to derive BIP84 keypair');
  }
  const payment = btc.p2wpkh(child.publicKey, PUDIM_NETWORKS[network]);
  if (!payment.address) {
    throw new Error('Failed to derive Bech32 address');
  }
  return {
    network,
    path,
    address: payment.address,
    publicKey: child.publicKey,
    privateKey: child.privateKey,
  };
}

export const WIF_SECRET_PREFIX = 'wif:';

export function isWifSecret(secret: string): boolean {
  return secret.startsWith(WIF_SECRET_PREFIX);
}

export function exportAccountWif(account: DerivedAccount): string {
  return btc.WIF(PUDIM_NETWORKS[account.network]).encode(account.privateKey);
}

export function isValidWif(wif: string, network: PudimNetworkId): boolean {
  try {
    const priv = btc.WIF(PUDIM_NETWORKS[network]).decode(wif.trim());
    return priv.length === 32;
  } catch {
    return false;
  }
}

export function deriveAccountFromWif(wif: string, network: PudimNetworkId): DerivedAccount {
  const privateKey = btc.WIF(PUDIM_NETWORKS[network]).decode(wif.trim());
  const publicKey = new HDKey({ privateKey, chainCode: new Uint8Array(32) }).publicKey;
  if (!publicKey) {
    throw new Error('Failed to derive public key from WIF');
  }
  const payment = btc.p2wpkh(publicKey, PUDIM_NETWORKS[network]);
  if (!payment.address) {
    throw new Error('Failed to derive Bech32 address from WIF');
  }
  return {
    network,
    path: 'WIF',
    address: payment.address,
    publicKey,
    privateKey,
  };
}

export function deriveAccountFromSecret(secret: string, network: PudimNetworkId, index = 0): DerivedAccount {
  if (isWifSecret(secret)) {
    return deriveAccountFromWif(secret.slice(WIF_SECRET_PREFIX.length), network);
  }
  return deriveAccount(secret, network, index);
}

export function isValidPudimAddress(address: string, network: PudimNetworkId): boolean {
  try {
    btc.Address(PUDIM_NETWORKS[network]).decode(address.trim());
    return true;
  } catch {
    return false;
  }
}

function estimateVbytes(inputs: number, outputs: number): bigint {
  // P2WPKH input ~68 vB, output ~31 vB, tx overhead ~11 vB.
  return BigInt(11 + inputs * 68 + outputs * 31);
}

export function selectSpendableUtxos(utxos: Utxo[]): Utxo[] {
  // Never spend protected asset UTXOs, unconfirmed coins, or immature coinbases.
  return utxos
    .filter((u) => !u.isAssetProtected && u.confirmations > 0 && u.mature)
    .sort((a, b) => {
      const diff = BigInt(a.valueSats) - BigInt(b.valueSats);
      return diff < 0n ? -1 : diff > 0n ? 1 : 0;
    });
}

export function buildAndSignP2wpkhTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  toAddress: string;
  amountSats: bigint;
  feeRateSatPerVbyte: number;
  sendAll?: boolean;
}): BuiltTransaction {
  const { account, toAddress, feeRateSatPerVbyte, sendAll = false } = params;
  const network = PUDIM_NETWORKS[account.network];
  const feeRate = BigInt(Math.max(1, Math.ceil(feeRateSatPerVbyte)));

  if (!isValidPudimAddress(toAddress, account.network)) {
    throw new Error('Endereço Pudimcoin inválido para esta rede.');
  }

  const spendable = selectSpendableUtxos(params.utxos);
  if (spendable.length === 0) {
    throw new Error('Nenhum saldo disponível para envio.');
  }

  let selected: Utxo[] = [];
  let totalIn = 0n;
  let feeSats = 0n;
  let sendAmount = params.amountSats;
  let changeSats = 0n;

  if (sendAll) {
    selected = spendable;
    totalIn = selected.reduce((acc, u) => acc + BigInt(u.valueSats), 0n);
    feeSats = estimateVbytes(selected.length, 1) * feeRate;
    sendAmount = totalIn - feeSats;
    if (sendAmount < DUST_THRESHOLD_SATS) {
      throw new Error('Saldo insuficiente para cobrir a taxa da rede.');
    }
  } else {
    if (sendAmount < DUST_THRESHOLD_SATS) {
      throw new Error('Valor mínimo de envio: 0,00005460 PUDIM.');
    }
    for (const u of spendable) {
      selected.push(u);
      totalIn += BigInt(u.valueSats);
      const feeWithChange = estimateVbytes(selected.length, 2) * feeRate;
      const feeNoChange = estimateVbytes(selected.length, 1) * feeRate;
      if (totalIn >= sendAmount + feeWithChange) {
        feeSats = feeWithChange;
        changeSats = totalIn - sendAmount - feeWithChange;
        if (changeSats < DUST_THRESHOLD_SATS) {
          feeSats = totalIn - sendAmount;
          changeSats = 0n;
        }
        break;
      }
      if (totalIn >= sendAmount + feeNoChange) {
        feeSats = totalIn - sendAmount;
        changeSats = 0n;
        break;
      }
    }
    if (feeSats === 0n) {
      throw new Error('Saldo insuficiente (incluindo a taxa estimada da rede).');
    }
  }

  const tx = new btc.Transaction();
  const senderScript = btc.p2wpkh(account.publicKey, network).script;

  for (const u of selected) {
    tx.addInput({
      txid: hex.decode(u.txid),
      index: u.vout,
      witnessUtxo: {
        script: senderScript,
        amount: BigInt(u.valueSats),
      },
    });
  }

  tx.addOutputAddress(toAddress.trim(), sendAmount, network);
  if (changeSats >= DUST_THRESHOLD_SATS) {
    tx.addOutputAddress(account.address, changeSats, network);
  }

  tx.sign(account.privateKey);
  tx.finalize();

  return {
    rawTxHex: hex.encode(tx.extract()),
    feeSats,
    changeSats,
    inputCount: selected.length,
  };
}

interface OutPointInput {
  txid: string;
  vout: number;
  valueSats?: bigint;
  scriptPubKeyHex?: string | null;
}

interface FixedOutput {
  address?: string;
  script?: Uint8Array;
  amountSats: bigint;
}

function buildAssetOpTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  opReturnScript: Uint8Array;
  opReturnValueSats?: bigint;
  fixedOutputs?: FixedOutput[];
  requiredAssetInput?: OutPointInput;
  minChangeSats?: bigint;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  const {
    account,
    opReturnScript,
    opReturnValueSats = 0n,
    fixedOutputs = [],
    requiredAssetInput,
    minChangeSats = DUST_THRESHOLD_SATS,
    feeRateSatPerVbyte,
  } = params;
  const network = PUDIM_NETWORKS[account.network];
  const senderScript = btc.p2wpkh(account.publicKey, network).script;
  const feeRate = BigInt(Math.max(1, Math.ceil(feeRateSatPerVbyte)));

  const fixedSum = fixedOutputs.reduce((acc, o) => acc + o.amountSats, 0n);
  const requiredOutTotal = opReturnValueSats + fixedSum;

  const selected: OutPointInput[] = [];
  let totalIn = 0n;
  if (requiredAssetInput) {
    const val = requiredAssetInput.valueSats ?? ASSET_UTXO_VALUE;
    selected.push({
      txid: requiredAssetInput.txid,
      vout: requiredAssetInput.vout,
      valueSats: val,
      scriptPubKeyHex: requiredAssetInput.scriptPubKeyHex,
    });
    totalIn += val;
  }

  const spendable = selectSpendableUtxos(params.utxos).filter(
    (u) => !(requiredAssetInput && u.txid === requiredAssetInput.txid && u.vout === requiredAssetInput.vout),
  );

  const opOutCount = 1 + fixedOutputs.length;
  const extraVbytes = BigInt(opReturnScript.length + 12);

  let feeSats = 0n;
  let changeSats = 0n;

  const tryFinalize = (): boolean => {
    const feeWithChange = (estimateVbytes(selected.length, opOutCount + 1) + extraVbytes) * feeRate;
    if (totalIn >= requiredOutTotal + feeWithChange + minChangeSats) {
      feeSats = feeWithChange;
      changeSats = totalIn - requiredOutTotal - feeWithChange;
      return true;
    }
    if (minChangeSats <= DUST_THRESHOLD_SATS) {
      const feeNoChange = (estimateVbytes(selected.length, opOutCount) + extraVbytes) * feeRate;
      if (totalIn >= requiredOutTotal + feeNoChange) {
        feeSats = totalIn - requiredOutTotal;
        changeSats = 0n;
        return true;
      }
    }
    return false;
  };

  if (selected.length === 0 || !tryFinalize()) {
    for (const u of spendable) {
      selected.push({
        txid: u.txid,
        vout: u.vout,
        valueSats: BigInt(u.valueSats),
        scriptPubKeyHex: u.scriptPubKeyHex,
      });
      totalIn += BigInt(u.valueSats);
      if (tryFinalize()) break;
    }
  }

  if (feeSats === 0n) {
    throw new Error('Saldo disponível insuficiente para esta operação (incluindo taxa da rede).');
  }

  const tx = new btc.Transaction({ allowUnknownOutputs: true });
  for (const inp of selected) {
    tx.addInput({
      txid: hex.decode(inp.txid),
      index: inp.vout,
      witnessUtxo: {
        script: inp.scriptPubKeyHex ? hex.decode(inp.scriptPubKeyHex) : senderScript,
        amount: inp.valueSats ?? ASSET_UTXO_VALUE,
      },
    });
  }

  // Consensus requires OP_RETURN at vout[0] for all PDM\0 operations.
  tx.addOutput({ script: opReturnScript, amount: opReturnValueSats });
  for (const out of fixedOutputs) {
    if (out.script) {
      tx.addOutput({ script: out.script, amount: out.amountSats });
    } else if (out.address) {
      tx.addOutputAddress(out.address.trim(), out.amountSats, network);
    }
  }
  if (changeSats >= minChangeSats) {
    tx.addOutputAddress(account.address, changeSats, network);
  }

  tx.sign(account.privateKey);
  tx.finalize();

  return {
    rawTxHex: hex.encode(tx.extract()),
    feeSats,
    changeSats,
    inputCount: selected.length,
  };
}

export function buildHandleRegisterTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  handle: string;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildHandleOpReturnScript(ASSET_OPCODES.HANDLE_REGISTER, params.handle),
    opReturnValueSats: ASSET_FEES.handleRegister,
    fixedOutputs: [{ address: params.account.address, amountSats: ASSET_UTXO_VALUE }],
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildHandleTransferTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  handle: string;
  ownerOutpoint: OutPointInput;
  toAddress: string;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  if (!isValidPudimAddress(params.toAddress, params.account.network)) {
    throw new Error('Endereço de destino inválido para esta rede.');
  }
  if (params.toAddress.trim() === params.account.address) {
    throw new Error('Você já é dono deste @handle neste endereço.');
  }
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildHandleOpReturnScript(ASSET_OPCODES.HANDLE_TRANSFER, params.handle),
    fixedOutputs: [
      { address: params.account.address, amountSats: ASSET_UTXO_VALUE },
      { address: params.toAddress.trim(), amountSats: ASSET_UTXO_VALUE },
    ],
    requiredAssetInput: params.ownerOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildHandleAcceptTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  handle: string;
  offerOutpoint: OutPointInput;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildHandleOpReturnScript(ASSET_OPCODES.HANDLE_ACCEPT, params.handle),
    fixedOutputs: [{ address: params.account.address, amountSats: ASSET_UTXO_VALUE }],
    requiredAssetInput: params.offerOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildHandleRejectTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  handle: string;
  offerOutpoint: OutPointInput;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildHandleOpReturnScript(ASSET_OPCODES.HANDLE_REJECT, params.handle),
    requiredAssetInput: params.offerOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildHandleCancelTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  handle: string;
  ownerOutpoint: OutPointInput;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildHandleOpReturnScript(ASSET_OPCODES.HANDLE_CANCEL, params.handle),
    fixedOutputs: [{ address: params.account.address, amountSats: ASSET_UTXO_VALUE }],
    requiredAssetInput: params.ownerOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildHandleBurnTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  handle: string;
  ownerOutpoint: OutPointInput;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildHandleOpReturnScript(ASSET_OPCODES.HANDLE_BURN, params.handle),
    requiredAssetInput: params.ownerOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildProfileSetBioTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  bio: string;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  // PROFILE_SET_BIO requires vout[1] >= 10,000 sats owned by the signer, so enforce change >= 10,000.
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildProfileBioOpReturnScript(params.bio),
    minChangeSats: ASSET_UTXO_VALUE,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function addressToOutputScript(address: string, networkId: PudimNetworkId): Uint8Array {
  const decoded = btc.Address(PUDIM_NETWORKS[networkId]).decode(address.trim());
  return btc.OutScript.encode(decoded);
}

export function buildCollectionCreateTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  name: string;
  description: string;
  maxSupply: number;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildCollectionCreateOpReturnScript({
      name: params.name,
      description: params.description,
      maxSupply: params.maxSupply,
    }),
    opReturnValueSats: ASSET_FEES.collectionCreate,
    fixedOutputs: [{ address: params.account.address, amountSats: ASSET_UTXO_VALUE }],
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildNftMintTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  collectionOutpoint?: OutPointInput;
  collectionId?: string | null;
  name: string;
  description: string;
  uri: string;
  contentHashHex: string;
  recipientAddress?: string;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  const recipient = (params.recipientAddress?.trim() || params.account.address);
  if (!isValidPudimAddress(recipient, params.account.network)) {
    throw new Error('Endereço destinatário inválido.');
  }
  const hasCol = Boolean(params.collectionId && params.collectionOutpoint);
  const fixedOutputs: FixedOutput[] = [{ address: recipient, amountSats: ASSET_UTXO_VALUE }];
  if (hasCol) {
    fixedOutputs.push({ address: params.account.address, amountSats: ASSET_UTXO_VALUE });
  }
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildNftMintOpReturnScript({
      collectionId: hasCol ? params.collectionId : null,
      name: params.name,
      description: params.description,
      uri: params.uri,
      contentHashHex: params.contentHashHex,
    }),
    opReturnValueSats: ASSET_FEES.nftMint,
    fixedOutputs,
    requiredAssetInput: hasCol ? params.collectionOutpoint : undefined,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildNftTransferTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  nftId: string;
  nftOutpoint: OutPointInput;
  toAddress: string;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  if (!isValidPudimAddress(params.toAddress, params.account.network)) {
    throw new Error('Endereço de destino inválido.');
  }
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildNftTransferOpReturnScript(params.nftId),
    fixedOutputs: [{ address: params.toAddress.trim(), amountSats: ASSET_UTXO_VALUE }],
    requiredAssetInput: params.nftOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildNftUpdateUriTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  nftId: string;
  nftOutpoint: OutPointInput;
  newUri: string;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildNftUpdateUriOpReturnScript(params.nftId, params.newUri),
    fixedOutputs: [{ address: params.account.address, amountSats: ASSET_UTXO_VALUE }],
    requiredAssetInput: params.nftOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildNftBurnTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  nftId: string;
  nftOutpoint: OutPointInput;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildNftBurnOpReturnScript(params.nftId),
    requiredAssetInput: params.nftOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildMarketListTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  nftId: string;
  nftOutpoint: OutPointInput;
  priceSats: bigint;
  allowedBuyerAddresses: string[];
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  const allowedBuyerScripts = params.allowedBuyerAddresses.map((addr) =>
    addressToOutputScript(addr, params.account.network),
  );
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildMarketListOpReturnScript({
      nftIdHex: params.nftId,
      priceSats: params.priceSats,
      allowedBuyerScripts,
    }),
    fixedOutputs: [
      { address: params.account.address, amountSats: ASSET_UTXO_VALUE },
      { script: hex.decode(MARKET_BUY_TICKET_SCRIPT_PUBKEY_HEX), amountSats: ASSET_UTXO_VALUE },
    ],
    requiredAssetInput: params.nftOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildMarketCancelTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  nftId: string;
  sellerListingOutpoint: OutPointInput;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  return buildAssetOpTx({
    account: params.account,
    utxos: params.utxos,
    opReturnScript: buildMarketCancelOpReturnScript(params.nftId),
    fixedOutputs: [{ address: params.account.address, amountSats: ASSET_UTXO_VALUE }],
    requiredAssetInput: params.sellerListingOutpoint,
    feeRateSatPerVbyte: params.feeRateSatPerVbyte,
  });
}

export function buildMarketBuyTx(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  nftId: string;
  ticketOutpoint: OutPointInput;
  sellerAddress: string;
  priceSats: bigint;
  feeRateSatPerVbyte: number;
}): BuiltTransaction {
  const { account, nftId, ticketOutpoint, sellerAddress, priceSats, feeRateSatPerVbyte } = params;
  const network = PUDIM_NETWORKS[account.network];
  const senderScript = btc.p2wpkh(account.publicKey, network).script;
  const feeRate = BigInt(Math.max(1, Math.ceil(feeRateSatPerVbyte)));
  const opReturnScript = buildMarketBuyOpReturnScript(nftId);

  const requiredOutTotal = ASSET_UTXO_VALUE + priceSats;
  const ticketValue = ticketOutpoint.valueSats ?? ASSET_UTXO_VALUE;
  const spendable = selectSpendableUtxos(params.utxos);

  const selected: Utxo[] = [];
  let totalIn = ticketValue;
  let feeSats = 0n;
  let changeSats = 0n;
  const extraVbytes = BigInt(opReturnScript.length + 30);

  for (const u of spendable) {
    selected.push(u);
    totalIn += BigInt(u.valueSats);
    const inputCount = 1 + selected.length;
    const feeWithChange = (estimateVbytes(inputCount, 4) + extraVbytes) * feeRate;
    const feeNoChange = (estimateVbytes(inputCount, 3) + extraVbytes) * feeRate;
    if (totalIn >= requiredOutTotal + feeWithChange) {
      feeSats = feeWithChange;
      changeSats = totalIn - requiredOutTotal - feeWithChange;
      if (changeSats < DUST_THRESHOLD_SATS) {
        feeSats = totalIn - requiredOutTotal;
        changeSats = 0n;
      }
      break;
    }
    if (totalIn >= requiredOutTotal + feeNoChange) {
      feeSats = totalIn - requiredOutTotal;
      changeSats = 0n;
      break;
    }
  }

  if (feeSats === 0n) {
    throw new Error('Saldo disponível insuficiente para comprar este NFT (incluindo taxa da rede).');
  }

  const tx = new btc.Transaction({ allowUnknownOutputs: true });
  // Input 0 spends the P2SH(OP_TRUE) buy ticket without a user signature.
  tx.addInput({
    txid: hex.decode(ticketOutpoint.txid),
    index: ticketOutpoint.vout,
    witnessUtxo: {
      script: hex.decode(MARKET_BUY_TICKET_SCRIPT_PUBKEY_HEX),
      amount: ticketValue,
    },
    redeemScript: MARKET_BUY_TICKET_REDEEM_SCRIPT,
  });

  for (const u of selected) {
    tx.addInput({
      txid: hex.decode(u.txid),
      index: u.vout,
      witnessUtxo: {
        script: u.scriptPubKeyHex ? hex.decode(u.scriptPubKeyHex) : senderScript,
        amount: BigInt(u.valueSats),
      },
    });
  }

  tx.addOutput({ script: opReturnScript, amount: 0n });
  tx.addOutputAddress(account.address, ASSET_UTXO_VALUE, network);
  tx.addOutputAddress(sellerAddress.trim(), priceSats, network);
  if (changeSats >= DUST_THRESHOLD_SATS) {
    tx.addOutputAddress(account.address, changeSats, network);
  }

  for (let i = 1; i <= selected.length; i += 1) {
    tx.signIdx(account.privateKey, i);
    tx.finalizeIdx(i);
  }
  tx.updateInput(0, { finalScriptSig: MARKET_BUY_TICKET_SCRIPT_SIG });

  return {
    rawTxHex: hex.encode(tx.extract()),
    feeSats,
    changeSats,
    inputCount: 1 + selected.length,
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function buildAssetTradeOfferPsbt(params: {
  account: DerivedAccount;
  utxos: Utxo[];
  myNfts: NftItem[];
  theirNfts: NftItem[];
  counterpartyAddress: string;
  myPudimSats: bigint;
  feeRateSatPerVbyte: number;
}): { offerCode: string; feeSats: bigint } {
  const { account, myNfts, theirNfts, counterpartyAddress, myPudimSats, feeRateSatPerVbyte } = params;
  if (myNfts.length === 0 && theirNfts.length === 0) {
    throw new Error('Selecione pelo menos um NFT para a troca.');
  }
  if (myNfts.length + theirNfts.length > TRADE_MAX_NFTS) {
    throw new Error(`Máximo de ${TRADE_MAX_NFTS} NFTs por troca.`);
  }
  if (myPudimSats < 0n) throw new Error('Valor em PUDIM inválido.');
  if (!isValidPudimAddress(counterpartyAddress, account.network)) {
    throw new Error('Endereço da contraparte inválido.');
  }

  for (const n of myNfts) {
    if (n.listed || n.ownerAddress !== account.address) {
      throw new Error(`O NFT "${n.name}" não está disponível na sua carteira.`);
    }
  }
  for (const n of theirNfts) {
    if (n.listed || n.ownerAddress !== counterpartyAddress) {
      throw new Error(`O NFT "${n.name}" não está disponível com a contraparte.`);
    }
  }

  const allNfts = [...myNfts, ...theirNfts];
  const opReturnScript = buildAssetTradeOpReturnScript(allNfts.map((n) => n.nftId));
  const network = PUDIM_NETWORKS[account.network];
  const myScript = btc.p2wpkh(account.publicKey, network).script;
  const cpScript = addressToOutputScript(counterpartyAddress, account.network);
  const feeRate = BigInt(Math.max(1, Math.ceil(feeRateSatPerVbyte)));

  const nftOutTotal = BigInt(allNfts.length) * ASSET_UTXO_VALUE;
  const requiredOutTotal = nftOutTotal + myPudimSats;
  const myNftInTotal = BigInt(myNfts.length) * ASSET_UTXO_VALUE;
  const theirNftInTotal = BigInt(theirNfts.length) * ASSET_UTXO_VALUE;

  const excluded = new Set(allNfts.map((n) => `${n.txid}:${n.vout}`));
  const spendable = selectSpendableUtxos(params.utxos).filter((u) => !excluded.has(`${u.txid}:${u.vout}`));

  const fundingInputs: Utxo[] = [];
  let totalIn = myNftInTotal + theirNftInTotal;
  let feeSats = 0n;
  let changeSats = 0n;
  const baseOutputs = 1 + allNfts.length + (myPudimSats > 0n ? 1 : 0);
  const extraVbytes = BigInt(opReturnScript.length + 30);

  const tryFit = (): boolean => {
    const inputCount = allNfts.length + fundingInputs.length;
    const feeWithChange = (estimateVbytes(inputCount, baseOutputs + 1) + extraVbytes) * feeRate;
    const feeNoChange = (estimateVbytes(inputCount, baseOutputs) + extraVbytes) * feeRate;
    if (totalIn >= requiredOutTotal + feeWithChange) {
      feeSats = feeWithChange;
      changeSats = totalIn - requiredOutTotal - feeWithChange;
      if (changeSats < DUST_THRESHOLD_SATS) {
        feeSats = totalIn - requiredOutTotal;
        changeSats = 0n;
      }
      return true;
    }
    if (totalIn >= requiredOutTotal + feeNoChange) {
      feeSats = totalIn - requiredOutTotal;
      changeSats = 0n;
      return true;
    }
    return false;
  };

  if (!tryFit()) {
    for (const u of spendable) {
      fundingInputs.push(u);
      totalIn += BigInt(u.valueSats);
      if (tryFit()) break;
    }
  }
  if (feeSats === 0n) {
    throw new Error('Saldo disponível insuficiente para criar a proposta de troca (incluindo taxa).');
  }

  const tx = new btc.Transaction({ allowUnknownOutputs: true, allowUnknownInputs: true });

  for (const n of myNfts) {
    tx.addInput({
      txid: hex.decode(n.txid),
      index: n.vout,
      witnessUtxo: {
        script: n.scriptPubKeyHex ? hex.decode(n.scriptPubKeyHex) : myScript,
        amount: ASSET_UTXO_VALUE,
      },
    });
  }
  for (const u of fundingInputs) {
    tx.addInput({
      txid: hex.decode(u.txid),
      index: u.vout,
      witnessUtxo: {
        script: u.scriptPubKeyHex ? hex.decode(u.scriptPubKeyHex) : myScript,
        amount: BigInt(u.valueSats),
      },
    });
  }
  for (const n of theirNfts) {
    tx.addInput({
      txid: hex.decode(n.txid),
      index: n.vout,
      witnessUtxo: {
        script: n.scriptPubKeyHex ? hex.decode(n.scriptPubKeyHex) : cpScript,
        amount: ASSET_UTXO_VALUE,
      },
    });
  }

  tx.addOutput({ script: opReturnScript, amount: 0n });
  for (let i = 0; i < myNfts.length; i += 1) {
    tx.addOutputAddress(counterpartyAddress.trim(), ASSET_UTXO_VALUE, network);
  }
  for (let i = 0; i < theirNfts.length; i += 1) {
    tx.addOutputAddress(account.address, ASSET_UTXO_VALUE, network);
  }
  if (myPudimSats > 0n) {
    tx.addOutputAddress(counterpartyAddress.trim(), myPudimSats, network);
  }
  if (changeSats >= DUST_THRESHOLD_SATS) {
    tx.addOutputAddress(account.address, changeSats, network);
  }

  const myInputCount = myNfts.length + fundingInputs.length;
  for (let i = 0; i < myInputCount; i += 1) {
    tx.signIdx(account.privateKey, i);
  }

  return {
    offerCode: base64.encode(tx.toPSBT()),
    feeSats,
  };
}

export interface InspectedTradePsbt {
  allNftIds: string[];
  myInputIndices: number[];
  sendingNftIds: string[];
  receivingNftIds: string[];
  pudimReceivedSats: bigint;
  unsafeReason: string | null;
}

export function inspectAssetTradePsbt(params: {
  offerCode: string;
  account: DerivedAccount;
  knownNfts: Map<string, NftItem>;
}): InspectedTradePsbt {
  const { offerCode, account, knownNfts } = params;
  let psbtBytes: Uint8Array;
  try {
    psbtBytes = base64.decode(offerCode.trim().replace(/\s+/g, ''));
  } catch {
    throw new Error('Código de troca inválido (Base64 malformado).');
  }

  let tx: btc.Transaction;
  try {
    tx = btc.Transaction.fromPSBT(psbtBytes, {
      allowUnknownOutputs: true,
      allowUnknownInputs: true,
      allowLegacyWitnessUtxo: true,
    });
  } catch {
    throw new Error('PSBT inválido ou incompatível.');
  }

  if (tx.outputsLength < 2) {
    throw new Error('PSBT não é uma troca válida de NFTs.');
  }
  const opOut = tx.getOutput(0);
  if (!opOut.script) {
    throw new Error('Saída OP_RETURN de troca ausente.');
  }
  const allNftIds = parseAssetTradeOpReturnHex(hex.encode(opOut.script));
  if (!allNftIds) {
    throw new Error('Este PSBT não é uma proposta válida de troca Pudimcoin.');
  }
  if (tx.outputsLength < 1 + allNftIds.length) {
    throw new Error('Saídas de NFT incompletas na proposta de troca.');
  }

  const network = PUDIM_NETWORKS[account.network];
  const myScript = btc.p2wpkh(account.publicKey, network).script;

  const nftByOutpoint = new Map<string, NftItem>();
  for (const id of allNftIds) {
    const rec = knownNfts.get(id.toLowerCase());
    if (rec) nftByOutpoint.set(`${rec.txid}:${rec.vout}`, rec);
  }

  const myInputIndices: number[] = [];
  const sendingNftIds: string[] = [];
  let unsafeReason: string | null = null;

  for (let i = 0; i < tx.inputsLength; i += 1) {
    const inp = tx.getInput(i);
    const wScript = inp.witnessUtxo?.script;
    if (!wScript || !bytesEqual(wScript, myScript)) continue;

    myInputIndices.push(i);
    const txid = inp.txid ? hex.encode(inp.txid) : '';
    const vout = inp.index ?? -1;
    const match = nftByOutpoint.get(`${txid}:${vout}`);
    if (!match || match.listed || match.ownerAddress !== account.address) {
      unsafeReason = 'A proposta tenta gastar um saldo ou ativo não permitido da sua carteira.';
    } else {
      sendingNftIds.push(match.nftId);
    }
  }

  const receivingNftIds: string[] = [];
  for (let i = 0; i < allNftIds.length; i += 1) {
    const out = tx.getOutput(1 + i);
    if (out.amount !== ASSET_UTXO_VALUE) {
      unsafeReason = 'Valor inválido em uma das saídas de NFT da troca.';
      break;
    }
    if (out.script && bytesEqual(out.script, myScript)) {
      receivingNftIds.push(allNftIds[i]!);
    }
  }

  let pudimReceivedSats = 0n;
  for (let i = 1 + allNftIds.length; i < tx.outputsLength; i += 1) {
    const out = tx.getOutput(i);
    if (out.script && bytesEqual(out.script, myScript) && out.amount) {
      pudimReceivedSats += out.amount;
    }
  }

  return {
    allNftIds,
    myInputIndices,
    sendingNftIds,
    receivingNftIds,
    pudimReceivedSats,
    unsafeReason,
  };
}

export function acceptAssetTradePsbt(params: {
  offerCode: string;
  account: DerivedAccount;
  knownNfts: Map<string, NftItem>;
}): string {
  const { offerCode, account, knownNfts } = params;
  const check = inspectAssetTradePsbt({ offerCode, account, knownNfts });
  if (check.unsafeReason) {
    throw new Error(check.unsafeReason);
  }
  if (check.myInputIndices.length === 0) {
    throw new Error('Nenhum NFT da sua carteira foi encontrado nesta proposta.');
  }

  const psbtBytes = base64.decode(offerCode.trim().replace(/\s+/g, ''));
  const tx = btc.Transaction.fromPSBT(psbtBytes, {
    allowUnknownOutputs: true,
    allowUnknownInputs: true,
    allowLegacyWitnessUtxo: true,
  });

  const isFinalized = (inp: ReturnType<typeof tx.getInput>): boolean =>
    Boolean(
      (inp.finalScriptWitness && inp.finalScriptWitness.length > 0) ||
        (inp.finalScriptSig && inp.finalScriptSig.length > 0),
    );

  for (const idx of check.myInputIndices) {
    if (!isFinalized(tx.getInput(idx))) {
      tx.signIdx(account.privateKey, idx);
    }
  }

  for (let i = 0; i < tx.inputsLength; i += 1) {
    if (!isFinalized(tx.getInput(i))) {
      tx.finalizeIdx(i);
    }
  }

  return hex.encode(tx.extract());
}
