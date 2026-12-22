import assert from 'node:assert/strict';
import test from 'node:test';
import { getBip84Path, isAssetOpReturnHex, PUDIM_NETWORKS } from './network.js';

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
