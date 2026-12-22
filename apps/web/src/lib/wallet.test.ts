import { hex } from '@scure/base';
import * as btc from '@scure/btc-signer';
import { PUDIM_NETWORKS } from '@pudimcoin/shared';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAndSignP2wpkhTx,
  buildHandleRegisterTx,
  buildHandleTransferTx,
  buildProfileSetBioTx,
  createMnemonic,
  deriveAccount,
  isValidMnemonic,
  isValidPudimAddress,
  selectSpendableUtxos,
} from './wallet.js';

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('generates and validates BIP39 12-word and 24-word mnemonics', () => {
  const m12 = createMnemonic(12);
  const m24 = createMnemonic(24);
  assert.equal(m12.split(' ').length, 12);
  assert.equal(m24.split(' ').length, 24);
  assert.equal(isValidMnemonic(m12), true);
  assert.equal(isValidMnemonic(m24), true);
  assert.equal(isValidMnemonic('invalid phrase here'), false);
});

test('derives deterministic pudim1 mainnet and rpudim1 regtest Bech32 addresses', () => {
  const main = deriveAccount(TEST_MNEMONIC, 'mainnet', 0);
  const reg = deriveAccount(TEST_MNEMONIC, 'regtest', 0);
  assert.ok(main.address.startsWith('pudim1'));
  assert.ok(reg.address.startsWith('rpudim1'));
  assert.equal(isValidPudimAddress(main.address, 'mainnet'), true);
  assert.equal(isValidPudimAddress(main.address, 'regtest'), false);
});

test('excludes protected asset UTXOs, unconfirmed, and immature coinbases from coin selection', () => {
  const utxos = [
    {
      txid: '11'.repeat(32),
      vout: 0,
      valueSats: '10000',
      scriptPubKeyHex: '0014' + 'aa'.repeat(20),
      height: 10,
      confirmations: 100,
      coinbase: false,
      mature: true,
      isAssetProtected: true,
    },
    {
      txid: '22'.repeat(32),
      vout: 0,
      valueSats: '50000000',
      scriptPubKeyHex: '0014' + 'aa'.repeat(20),
      height: null,
      confirmations: 0,
      coinbase: false,
      mature: false,
      isAssetProtected: false,
    },
    {
      txid: '33'.repeat(32),
      vout: 0,
      valueSats: '50000000',
      scriptPubKeyHex: '0014' + 'aa'.repeat(20),
      height: 99,
      confirmations: 2,
      coinbase: true,
      mature: false,
      isAssetProtected: false,
    },
    {
      txid: '44'.repeat(32),
      vout: 1,
      valueSats: '200000000',
      scriptPubKeyHex: '0014' + 'aa'.repeat(20),
      height: 5,
      confirmations: 95,
      coinbase: false,
      mature: true,
      isAssetProtected: false,
    },
  ];
  const spendable = selectSpendableUtxos(utxos);
  assert.equal(spendable.length, 1);
  assert.equal(spendable[0]?.txid, '44'.repeat(32));
});

test('builds and signs a valid P2WPKH transaction without touching asset UTXOs', () => {
  const sender = deriveAccount(TEST_MNEMONIC, 'regtest', 0);
  const receiver = deriveAccount(TEST_MNEMONIC, 'regtest', 1);
  const built = buildAndSignP2wpkhTx({
    account: sender,
    utxos: [
      {
        txid: 'aa'.repeat(32),
        vout: 0,
        valueSats: '10000',
        scriptPubKeyHex: '0014' + '11'.repeat(20),
        height: 10,
        confirmations: 50,
        coinbase: false,
        mature: true,
        isAssetProtected: true,
      },
      {
        txid: 'bb'.repeat(32),
        vout: 0,
        valueSats: '500000000',
        scriptPubKeyHex: '0014' + '11'.repeat(20),
        height: 10,
        confirmations: 50,
        coinbase: false,
        mature: true,
        isAssetProtected: false,
      },
    ],
    toAddress: receiver.address,
    amountSats: 100_000_000n,
    feeRateSatPerVbyte: 10,
  });
  assert.equal(built.inputCount, 1);
  assert.ok(built.feeSats > 0n);
  assert.ok(built.changeSats > 399_000_000n);
  assert.match(built.rawTxHex, /^[0-9a-f]+$/);
});

test('builds handle register, handle transfer, and profile bio transactions', () => {
  const sender = deriveAccount(TEST_MNEMONIC, 'regtest', 0);
  const receiver = deriveAccount(TEST_MNEMONIC, 'regtest', 1);
  const senderScriptHex = hex.encode(btc.p2wpkh(sender.publicKey, PUDIM_NETWORKS.regtest).script);
  const fundingUtxo = {
    txid: 'cc'.repeat(32),
    vout: 0,
    valueSats: '10000000000',
    scriptPubKeyHex: senderScriptHex,
    height: 10,
    confirmations: 50,
    coinbase: false,
    mature: true,
    isAssetProtected: false,
  };

  const reg = buildHandleRegisterTx({
    account: sender,
    utxos: [fundingUtxo],
    handle: '@pudimuser',
    feeRateSatPerVbyte: 10,
  });
  assert.ok(reg.changeSats > 4_999_000_000n);
  assert.match(reg.rawTxHex, /^[0-9a-f]+$/);

  const tr = buildHandleTransferTx({
    account: sender,
    utxos: [fundingUtxo],
    handle: '@pudimuser',
    ownerOutpoint: { txid: 'dd'.repeat(32), vout: 1 },
    toAddress: receiver.address,
    feeRateSatPerVbyte: 10,
  });
  assert.equal(tr.inputCount, 2);
  assert.match(tr.rawTxHex, /^[0-9a-f]+$/);

  const bio = buildProfileSetBioTx({
    account: sender,
    utxos: [fundingUtxo],
    bio: 'Amante de pudim!',
    feeRateSatPerVbyte: 10,
  });
  assert.ok(bio.changeSats >= 10_000n);
  assert.match(bio.rawTxHex, /^[0-9a-f]+$/);
});
