import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { ASSET_OPCODES, getBip84Path, isAssetOpReturnHex, PUDIM_NETWORKS } from './network.js';
import {
  buildHandleOpReturnHex,
  buildMarketListOpReturnScript,
  buildProfileBioOpReturnScript,
  isValidHandle,
  MARKET_BUY_TICKET_REDEEM_SCRIPT,
  MARKET_BUY_TICKET_SCRIPT_PUBKEY_HEX,
  parseAssetOpReturnHex,
  parseNftIdFromAssetOpReturnHex,
} from './protocol.js';

test('network prefixes match Pudimcoin chainparams', () => {
  assert.equal(PUDIM_NETWORKS.mainnet.bech32, 'pudim');
  assert.equal(PUDIM_NETWORKS.mainnet.pubKeyHash, 56);
  assert.equal(PUDIM_NETWORKS.mainnet.scriptHash, 5);
  assert.equal(PUDIM_NETWORKS.mainnet.wif, 176);
  assert.equal(PUDIM_NETWORKS.regtest.bech32, 'rpudim');
});

test('bip84 derivation path uses expected coin type', () => {
  assert.equal(getBip84Path('mainnet', 0), "m/84'/2'/0'/0/0");
  assert.equal(getBip84Path('testnet', 3), "m/84'/1'/0'/0/3");
});

test('detects PDM\\0 OP_RETURN payloads', () => {
  assert.equal(isAssetOpReturnHex('6a0b50444d0001010574657374'), true);
  assert.equal(isAssetOpReturnHex('6a4c5150444d00011100'), true);
  assert.equal(isAssetOpReturnHex('6a04deadbeef'), false);
  assert.equal(isAssetOpReturnHex('0014aabbccdd'), false);
});

test('encodes and parses handle and bio OP_RETURN scripts matching protocol.cpp', () => {
  const regHex = buildHandleOpReturnHex(ASSET_OPCODES.HANDLE_REGISTER, '@Rafael_01');
  assert.equal(regHex, '6a1050444d0001010972616661656c5f3031');
  const parsed = parseAssetOpReturnHex(regHex);
  assert.deepEqual(parsed, { version: 1, opcode: 1, handle: 'rafael_01' });

  const bioScript = buildProfileBioOpReturnScript('Olá Pudimcoin!');
  const bioHex = Array.from(bioScript, (b) => b.toString(16).padStart(2, '0')).join('');
  assert.deepEqual(parseAssetOpReturnHex(bioHex), { version: 1, opcode: ASSET_OPCODES.PROFILE_SET_BIO });

  assert.equal(isValidHandle('ab'), false);
  assert.equal(isValidHandle('.abc'), false);
  assert.equal(isValidHandle('a..b'), false);
  assert.equal(isValidHandle('pudim_2026'), true);
});

test('verifies P2SH(OP_TRUE) buy ticket script and NFT id round-trip', () => {
  const hash160 = createHash('ripemd160')
    .update(createHash('sha256').update(MARKET_BUY_TICKET_REDEEM_SCRIPT).digest())
    .digest('hex');
  assert.equal(MARKET_BUY_TICKET_SCRIPT_PUBKEY_HEX, `a914${hash160}87`);

  const nftId = '0123456789abcdef'.repeat(4);
  const script = buildMarketListOpReturnScript({
    nftIdHex: nftId,
    priceSats: 250_000_000n,
    allowedBuyerScripts: [],
  });
  const scriptHex = Array.from(script, (b) => b.toString(16).padStart(2, '0')).join('');
  assert.deepEqual(parseNftIdFromAssetOpReturnHex(scriptHex), {
    opcode: ASSET_OPCODES.MARKET_LIST,
    nftId,
  });
});
