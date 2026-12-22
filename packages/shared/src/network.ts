export type PudimNetworkId = 'mainnet' | 'testnet' | 'regtest';

export interface PudimNetworkParams {
  id: PudimNetworkId;
  bech32: string;
  pubKeyHash: number;
  scriptHash: number;
  wif: number;
  coinType: number;
  defaultP2pPort: number;
  defaultRpcPort: number;
}

export const PUDIM_NETWORKS: Record<PudimNetworkId, PudimNetworkParams> = {
  mainnet: {
    id: 'mainnet',
    bech32: 'pudim',
    pubKeyHash: 56,
    scriptHash: 5,
    wif: 176,
    coinType: 2,
    defaultP2pPort: 8333,
    defaultRpcPort: 9332,
  },
  testnet: {
    id: 'testnet',
    bech32: 'tpudim',
    pubKeyHash: 111,
    scriptHash: 196,
    wif: 239,
    coinType: 1,
    defaultP2pPort: 18333,
    defaultRpcPort: 19332,
  },
  regtest: {
    id: 'regtest',
    bech32: 'rpudim',
    pubKeyHash: 111,
    scriptHash: 196,
    wif: 239,
    coinType: 1,
    defaultP2pPort: 18444,
    defaultRpcPort: 19443,
  },
};

export const COIN_SATS = 100_000_000n;
export const ASSET_MAGIC = new Uint8Array([0x50, 0x44, 0x4d, 0x00]); // "PDM\0"
export const ASSET_PROTOCOL_VERSION = 0x01;
export const ASSET_UTXO_VALUE = 10_000n;
export const DUST_THRESHOLD_SATS = 5_460n;
export const COINBASE_MATURITY = 50;
export const PROFILE_BIO_MAX_LEN = 250;

export const ASSET_FEES = {
  handleRegister: 50n * COIN_SATS,
  collectionCreate: 25n * COIN_SATS,
  nftMint: 10n * COIN_SATS,
} as const;

export const ASSET_OPCODES = {
  NONE: 0x00,
  HANDLE_REGISTER: 0x01,
  HANDLE_TRANSFER: 0x02,
  HANDLE_BURN: 0x03,
  HANDLE_ACCEPT: 0x04,
  HANDLE_REJECT: 0x05,
  HANDLE_CANCEL: 0x06,
  COLLECTION_CREATE: 0x10,
  NFT_MINT: 0x11,
  NFT_TRANSFER: 0x12,
  NFT_BURN: 0x13,
  NFT_UPDATE_URI: 0x14,
  MARKET_LIST: 0x20,
  MARKET_CANCEL: 0x21,
  ASSET_TRADE: 0x22,
  MARKET_BUY: 0x23,
  PROFILE_SET_BIO: 0x30,
} as const;

export function getBip84Path(network: PudimNetworkId, index = 0): string {
  const { coinType } = PUDIM_NETWORKS[network];
  return `m/84'/${coinType}'/0'/0/${index}`;
}

export function isAssetOpReturnHex(scriptPubKeyHex: string): boolean {
  const hex = scriptPubKeyHex.toLowerCase();
  if (!hex.startsWith('6a')) return false;
  // OP_RETURN payloads carry "PDM\0" immediately after the push opcode.
  const idx = hex.indexOf('50444d00');
  return idx >= 4 && idx <= 8;
}
