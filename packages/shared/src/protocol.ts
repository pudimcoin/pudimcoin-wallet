import { ASSET_MAGIC, ASSET_OPCODES, ASSET_PROTOCOL_VERSION, PROFILE_BIO_MAX_LEN } from './network.js';

export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@/, '').toLowerCase();
}

export function isValidHandle(normalized: string): boolean {
  if (normalized.length < 3 || normalized.length > 30) return false;
  if (normalized.startsWith('.') || normalized.endsWith('.')) return false;
  let prevDot = false;
  for (const ch of normalized) {
    const ok =
      (ch >= 'a' && ch <= 'z') ||
      (ch >= '0' && ch <= '9') ||
      ch === '_' ||
      ch === '-' ||
      ch === '.';
    if (!ok) return false;
    if (ch === '.') {
      if (prevDot) return false;
      prevDot = true;
    } else {
      prevDot = false;
    }
  }
  return true;
}

export function isValidProfileBio(bio: string): boolean {
  const bytes = new TextEncoder().encode(bio);
  if (bytes.length > PROFILE_BIO_MAX_LEN) return false;
  return !bytes.includes(0);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function encodePushData(data: Uint8Array): Uint8Array {
  if (data.length <= 75) {
    const out = new Uint8Array(1 + data.length);
    out[0] = data.length;
    out.set(data, 1);
    return out;
  }
  if (data.length <= 255) {
    const out = new Uint8Array(2 + data.length);
    out[0] = 0x4c; // OP_PUSHDATA1
    out[1] = data.length;
    out.set(data, 2);
    return out;
  }
  const out = new Uint8Array(3 + data.length);
  out[0] = 0x4d; // OP_PUSHDATA2
  out[1] = data.length & 0xff;
  out[2] = (data.length >> 8) & 0xff;
  out.set(data, 3);
  return out;
}

export function buildHandleOpReturnScript(opcode: number, handleInput: string): Uint8Array {
  const norm = normalizeHandle(handleInput);
  if (!isValidHandle(norm)) {
    throw new Error('Handle inválido. Use 3 a 30 caracteres (a-z, 0-9, _ - .).');
  }
  const nameBytes = new TextEncoder().encode(norm);
  const payload = new Uint8Array(7 + nameBytes.length);
  payload.set(ASSET_MAGIC, 0);
  payload[4] = ASSET_PROTOCOL_VERSION;
  payload[5] = opcode;
  payload[6] = nameBytes.length;
  payload.set(nameBytes, 7);
  const push = encodePushData(payload);
  const script = new Uint8Array(1 + push.length);
  script[0] = 0x6a; // OP_RETURN
  script.set(push, 1);
  return script;
}

export function buildProfileBioOpReturnScript(bio: string): Uint8Array {
  const bioBytes = new TextEncoder().encode(bio);
  if (bioBytes.length > PROFILE_BIO_MAX_LEN || bioBytes.includes(0)) {
    throw new Error(`A bio precisa ter no máximo ${PROFILE_BIO_MAX_LEN} bytes UTF-8.`);
  }
  const payload = new Uint8Array(7 + bioBytes.length);
  payload.set(ASSET_MAGIC, 0);
  payload[4] = ASSET_PROTOCOL_VERSION;
  payload[5] = ASSET_OPCODES.PROFILE_SET_BIO;
  payload[6] = bioBytes.length;
  payload.set(bioBytes, 7);
  const push = encodePushData(payload);
  const script = new Uint8Array(1 + push.length);
  script[0] = 0x6a; // OP_RETURN
  script.set(push, 1);
  return script;
}

export interface ParsedAssetOpReturn {
  version: number;
  opcode: number;
  handle?: string;
}

export function parseAssetOpReturnHex(scriptPubKeyHex: string): ParsedAssetOpReturn | null {
  const bytes = hexToBytes(scriptPubKeyHex);
  if (!bytes || bytes.length < 8 || bytes[0] !== 0x6a) return null;

  let offset = 1;
  let dataLen = 0;
  const pushOp = bytes[offset++];
  if (pushOp === undefined) return null;
  if (pushOp <= 75) {
    dataLen = pushOp;
  } else if (pushOp === 0x4c) {
    const l = bytes[offset++];
    if (l === undefined) return null;
    dataLen = l;
  } else if (pushOp === 0x4d) {
    const lo = bytes[offset++];
    const hi = bytes[offset++];
    if (lo === undefined || hi === undefined) return null;
    dataLen = lo | (hi << 8);
  } else {
    return null;
  }

  if (offset + dataLen > bytes.length || dataLen < 6) return null;
  const data = bytes.subarray(offset, offset + dataLen);
  if (
    data[0] !== ASSET_MAGIC[0] ||
    data[1] !== ASSET_MAGIC[1] ||
    data[2] !== ASSET_MAGIC[2] ||
    data[3] !== ASSET_MAGIC[3]
  ) {
    return null;
  }

  const version = data[4] ?? 0;
  const opcode = data[5] ?? 0;
  if (
    opcode === ASSET_OPCODES.HANDLE_REGISTER ||
    opcode === ASSET_OPCODES.HANDLE_TRANSFER ||
    opcode === ASSET_OPCODES.HANDLE_BURN ||
    opcode === ASSET_OPCODES.HANDLE_ACCEPT ||
    opcode === ASSET_OPCODES.HANDLE_REJECT ||
    opcode === ASSET_OPCODES.HANDLE_CANCEL
  ) {
    if (data.length < 7) return null;
    const hLen = data[6] ?? 0;
    if (7 + hLen > data.length) return null;
    const handle = new TextDecoder().decode(data.subarray(7, 7 + hLen));
    return { version, opcode, handle };
  }

  return { version, opcode };
}

export function buildHandleOpReturnHex(opcode: number, handleInput: string): string {
  return bytesToHex(buildHandleOpReturnScript(opcode, handleInput));
}

function uint256HexToLE(hexId: string): Uint8Array {
  if (!/^[0-9a-fA-F]{64}$/.test(hexId)) {
    throw new Error('Identificador de 256 bits inválido.');
  }
  const bytes = hexToBytes(hexId);
  if (!bytes || bytes.length !== 32) {
    throw new Error('Identificador de 256 bits inválido.');
  }
  return bytes.reverse();
}

function uint256LEToHex(le: Uint8Array): string {
  return bytesToHex(new Uint8Array(le).reverse());
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function encodeString8(text: string, maxLen: number, label: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > maxLen || bytes.includes(0)) {
    throw new Error(`${label} inválido (máximo ${maxLen} bytes).`);
  }
  const out = new Uint8Array(1 + bytes.length);
  out[0] = bytes.length;
  out.set(bytes, 1);
  return out;
}

function encodeUint32LE(value: number): Uint8Array {
  const out = new Uint8Array(4);
  out[0] = value & 0xff;
  out[1] = (value >>> 8) & 0xff;
  out[2] = (value >>> 16) & 0xff;
  out[3] = (value >>> 24) & 0xff;
  return out;
}

function encodeUint64LE(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let v = value;
  for (let i = 0; i < 8; i += 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function wrapOpReturn(payload: Uint8Array): Uint8Array {
  const push = encodePushData(payload);
  const script = new Uint8Array(1 + push.length);
  script[0] = 0x6a; // OP_RETURN
  script.set(push, 1);
  return script;
}

function assetHeader(opcode: number): Uint8Array {
  return new Uint8Array([...ASSET_MAGIC, ASSET_PROTOCOL_VERSION, opcode]);
}

export function buildCollectionCreateOpReturnScript(params: {
  name: string;
  description: string;
  maxSupply: number;
}): Uint8Array {
  if (params.name.trim().length < 1) throw new Error('Informe o nome da coleção.');
  if (!Number.isInteger(params.maxSupply) || params.maxSupply < 0 || params.maxSupply > 0xffffffff) {
    throw new Error('Quantidade máxima inválida.');
  }
  return wrapOpReturn(
    concatBytes([
      assetHeader(ASSET_OPCODES.COLLECTION_CREATE),
      encodeString8(params.name.trim(), 64, 'Nome da coleção'),
      encodeString8(params.description.trim(), 160, 'Descrição'),
      encodeUint32LE(params.maxSupply),
    ]),
  );
}

export function buildNftMintOpReturnScript(params: {
  collectionId?: string | null;
  name: string;
  description: string;
  uri: string;
  contentHashHex: string;
}): Uint8Array {
  if (params.name.trim().length < 1) throw new Error('Informe o nome do NFT.');
  if (!/^[0-9a-fA-F]{64}$/.test(params.contentHashHex)) {
    throw new Error('Hash SHA-256 do conteúdo inválida (64 caracteres hex).');
  }
  const hasCol = Boolean(params.collectionId && params.collectionId.length === 64);
  const parts: Uint8Array[] = [
    assetHeader(ASSET_OPCODES.NFT_MINT),
    new Uint8Array([hasCol ? 1 : 0]),
  ];
  if (hasCol && params.collectionId) {
    parts.push(uint256HexToLE(params.collectionId));
  }
  parts.push(
    encodeString8(params.name.trim(), 64, 'Nome do NFT'),
    encodeString8(params.description.trim(), 160, 'Descrição'),
    encodeString8(params.uri.trim(), 180, 'URI'),
    uint256HexToLE(params.contentHashHex),
  );
  return wrapOpReturn(concatBytes(parts));
}

export function buildNftTransferOpReturnScript(nftIdHex: string): Uint8Array {
  return wrapOpReturn(concatBytes([assetHeader(ASSET_OPCODES.NFT_TRANSFER), uint256HexToLE(nftIdHex)]));
}

export function buildNftBurnOpReturnScript(nftIdHex: string): Uint8Array {
  return wrapOpReturn(concatBytes([assetHeader(ASSET_OPCODES.NFT_BURN), uint256HexToLE(nftIdHex)]));
}

export function buildNftUpdateUriOpReturnScript(nftIdHex: string, newUri: string): Uint8Array {
  return wrapOpReturn(
    concatBytes([
      assetHeader(ASSET_OPCODES.NFT_UPDATE_URI),
      uint256HexToLE(nftIdHex),
      encodeString8(newUri.trim(), 180, 'Novo link (URI)'),
    ]),
  );
}

export function buildMarketListOpReturnScript(params: {
  nftIdHex: string;
  priceSats: bigint;
  allowedBuyerScripts: Uint8Array[];
}): Uint8Array {
  if (params.priceSats <= 0n) throw new Error('Preço precisa ser maior que zero.');
  if (params.allowedBuyerScripts.length > 5) {
    throw new Error('Máximo de 5 compradores permitidos.');
  }
  const parts: Uint8Array[] = [
    assetHeader(ASSET_OPCODES.MARKET_LIST),
    uint256HexToLE(params.nftIdHex),
    encodeUint64LE(params.priceSats),
    new Uint8Array([params.allowedBuyerScripts.length]),
  ];
  for (const s of params.allowedBuyerScripts) {
    parts.push(new Uint8Array([s.length]), s);
  }
  return wrapOpReturn(concatBytes(parts));
}

export function buildMarketCancelOpReturnScript(nftIdHex: string): Uint8Array {
  return wrapOpReturn(concatBytes([assetHeader(ASSET_OPCODES.MARKET_CANCEL), uint256HexToLE(nftIdHex)]));
}

export function buildMarketBuyOpReturnScript(nftIdHex: string): Uint8Array {
  return wrapOpReturn(concatBytes([assetHeader(ASSET_OPCODES.MARKET_BUY), uint256HexToLE(nftIdHex)]));
}

export const TRADE_MAX_NFTS = 10;

export function buildAssetTradeOpReturnScript(nftIds: string[]): Uint8Array {
  if (nftIds.length === 0 || nftIds.length > TRADE_MAX_NFTS) {
    throw new Error(`A troca precisa ter entre 1 e ${TRADE_MAX_NFTS} NFTs.`);
  }
  const seen = new Set<string>();
  const parts: Uint8Array[] = [
    assetHeader(ASSET_OPCODES.ASSET_TRADE),
    new Uint8Array([nftIds.length]),
  ];
  for (const id of nftIds) {
    const norm = id.trim().toLowerCase();
    if (seen.has(norm)) throw new Error('NFT duplicado na troca.');
    seen.add(norm);
    parts.push(uint256HexToLE(norm));
  }
  return wrapOpReturn(concatBytes(parts));
}

function readString8(data: Uint8Array, pos: number): { value: string; next: number } | null {
  const len = data[pos];
  if (len === undefined || pos + 1 + len > data.length) return null;
  return { value: new TextDecoder().decode(data.subarray(pos + 1, pos + 1 + len)), next: pos + 1 + len };
}

function readUint64LE(data: Uint8Array, pos: number): { value: bigint; next: number } | null {
  if (pos + 8 > data.length) return null;
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) {
    value = (value << 8n) | BigInt(data[pos + i] ?? 0);
  }
  return { value, next: pos + 8 };
}

function extractAssetPayloadData(scriptPubKeyHex: string): Uint8Array | null {
  const bytes = hexToBytes(scriptPubKeyHex);
  if (!bytes || bytes.length < 8 || bytes[0] !== 0x6a) return null;
  let offset = 1;
  const pushOp = bytes[offset++];
  if (pushOp === undefined) return null;
  let dataLen = 0;
  if (pushOp <= 75) {
    dataLen = pushOp;
  } else if (pushOp === 0x4c) {
    dataLen = bytes[offset++] ?? 0;
  } else if (pushOp === 0x4d) {
    dataLen = (bytes[offset++] ?? 0) | ((bytes[offset++] ?? 0) << 8);
  } else {
    return null;
  }
  if (offset + dataLen > bytes.length || dataLen < 6) return null;
  const data = bytes.subarray(offset, offset + dataLen);
  if (
    data[0] !== ASSET_MAGIC[0] ||
    data[1] !== ASSET_MAGIC[1] ||
    data[2] !== ASSET_MAGIC[2] ||
    data[3] !== ASSET_MAGIC[3]
  ) {
    return null;
  }
  return data;
}

export function parseAssetTradeOpReturnHex(scriptPubKeyHex: string): string[] | null {
  const data = extractAssetPayloadData(scriptPubKeyHex);
  if (!data || data[5] !== ASSET_OPCODES.ASSET_TRADE || data.length < 7) return null;
  const count = data[6] ?? 0;
  if (count === 0 || count > TRADE_MAX_NFTS) return null;
  let pos = 7;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    if (pos + 32 > data.length) return null;
    const id = uint256LEToHex(data.subarray(pos, pos + 32));
    pos += 32;
    if (seen.has(id) || /^0+$/.test(id)) return null;
    seen.add(id);
    ids.push(id);
  }
  if (pos !== data.length) return null;
  return ids;
}

export interface DecodedAssetDetails {
  opcode: number;
  label: string;
  handle?: string;
  name?: string;
  description?: string;
  uri?: string;
  nftId?: string;
  nftIds?: string[];
  priceSats?: string;
  restricted?: boolean;
  bio?: string;
}

export function decodeAssetDetailsFromOpReturnHex(scriptPubKeyHex: string): DecodedAssetDetails | null {
  const data = extractAssetPayloadData(scriptPubKeyHex);
  if (!data) return null;
  const opcode = data[5] ?? 0;

  if (
    opcode === ASSET_OPCODES.HANDLE_REGISTER ||
    opcode === ASSET_OPCODES.HANDLE_TRANSFER ||
    opcode === ASSET_OPCODES.HANDLE_BURN ||
    opcode === ASSET_OPCODES.HANDLE_ACCEPT ||
    opcode === ASSET_OPCODES.HANDLE_REJECT ||
    opcode === ASSET_OPCODES.HANDLE_CANCEL
  ) {
    const h = readString8(data, 6);
    if (!h) return null;
    const labels: Record<number, string> = {
      [ASSET_OPCODES.HANDLE_REGISTER]: 'Handle registrado',
      [ASSET_OPCODES.HANDLE_TRANSFER]: 'Transferência de handle proposta',
      [ASSET_OPCODES.HANDLE_BURN]: 'Handle queimado',
      [ASSET_OPCODES.HANDLE_ACCEPT]: 'Transferência de handle aceita',
      [ASSET_OPCODES.HANDLE_REJECT]: 'Transferência de handle recusada',
      [ASSET_OPCODES.HANDLE_CANCEL]: 'Transferência de handle cancelada',
    };
    return { opcode, label: labels[opcode] ?? 'Ação de handle', handle: `@${h.value}` };
  }

  if (opcode === ASSET_OPCODES.COLLECTION_CREATE) {
    const name = readString8(data, 6);
    const desc = name ? readString8(data, name.next) : null;
    return {
      opcode,
      label: 'Coleção criada',
      name: name?.value,
      description: desc?.value,
    };
  }

  if (opcode === ASSET_OPCODES.NFT_MINT) {
    const hasCol = data[6] === 1;
    let pos = hasCol ? 7 + 32 : 7;
    const name = readString8(data, pos);
    const desc = name ? readString8(data, name.next) : null;
    const uri = desc ? readString8(data, desc.next) : null;
    return {
      opcode,
      label: 'NFT criado',
      name: name?.value,
      description: desc?.value,
      uri: uri?.value,
    };
  }

  if (opcode === ASSET_OPCODES.NFT_TRANSFER || opcode === ASSET_OPCODES.NFT_BURN) {
    if (data.length < 38) return null;
    const nftId = uint256LEToHex(data.subarray(6, 38));
    return {
      opcode,
      label: opcode === ASSET_OPCODES.NFT_TRANSFER ? 'NFT transferido' : 'NFT queimado',
      nftId,
    };
  }

  if (opcode === ASSET_OPCODES.NFT_UPDATE_URI) {
    if (data.length < 39) return null;
    const nftId = uint256LEToHex(data.subarray(6, 38));
    const uri = readString8(data, 38);
    return { opcode, label: 'Link de NFT atualizado', nftId, uri: uri?.value };
  }

  if (opcode === ASSET_OPCODES.MARKET_LIST) {
    if (data.length < 47) return null;
    const nftId = uint256LEToHex(data.subarray(6, 38));
    const price = readUint64LE(data, 38);
    const buyerCount = price ? (data[price.next] ?? 0) : 0;
    return {
      opcode,
      label: 'NFT anunciado no Marketplace',
      nftId,
      priceSats: price?.value.toString(),
      restricted: buyerCount > 0,
    };
  }

  if (opcode === ASSET_OPCODES.MARKET_CANCEL || opcode === ASSET_OPCODES.MARKET_BUY) {
    if (data.length < 38) return null;
    const nftId = uint256LEToHex(data.subarray(6, 38));
    return {
      opcode,
      label: opcode === ASSET_OPCODES.MARKET_BUY ? 'NFT comprado no Marketplace' : 'Anúncio de NFT cancelado',
      nftId,
    };
  }

  if (opcode === ASSET_OPCODES.ASSET_TRADE) {
    const nftIds = parseAssetTradeOpReturnHex(scriptPubKeyHex);
    if (!nftIds) return null;
    return { opcode, label: 'Troca atômica de NFTs', nftIds };
  }

  if (opcode === ASSET_OPCODES.PROFILE_SET_BIO) {
    const bio = readString8(data, 6);
    if (!bio) return null;
    return { opcode, label: 'Bio do perfil atualizada', bio: bio.value };
  }

  return { opcode, label: 'Ação de ativo' };
}

// P2SH(OP_TRUE): anyone-can-spend buy ticket enforced by consensus to pay listing.price to seller.
export const MARKET_BUY_TICKET_REDEEM_SCRIPT = new Uint8Array([0x51]);
export const MARKET_BUY_TICKET_SCRIPT_SIG = new Uint8Array([0x01, 0x51]);
export const MARKET_BUY_TICKET_SCRIPT_PUBKEY_HEX = 'a914da1745e9b549bd0bfa1a569971c77eba30cd5a4b87';

export function parseNftIdFromAssetOpReturnHex(scriptPubKeyHex: string): { opcode: number; nftId?: string } | null {
  const bytes = hexToBytes(scriptPubKeyHex);
  if (!bytes || bytes.length < 8 || bytes[0] !== 0x6a) return null;
  let offset = 1;
  const pushOp = bytes[offset++];
  if (pushOp === undefined) return null;
  let dataLen = 0;
  if (pushOp <= 75) {
    dataLen = pushOp;
  } else if (pushOp === 0x4c) {
    dataLen = bytes[offset++] ?? 0;
  } else if (pushOp === 0x4d) {
    dataLen = (bytes[offset++] ?? 0) | ((bytes[offset++] ?? 0) << 8);
  } else {
    return null;
  }
  if (offset + dataLen > bytes.length || dataLen < 6) return null;
  const data = bytes.subarray(offset, offset + dataLen);
  if (
    data[0] !== ASSET_MAGIC[0] ||
    data[1] !== ASSET_MAGIC[1] ||
    data[2] !== ASSET_MAGIC[2] ||
    data[3] !== ASSET_MAGIC[3]
  ) {
    return null;
  }
  const opcode = data[5] ?? 0;
  if (
    (opcode === ASSET_OPCODES.MARKET_LIST ||
      opcode === ASSET_OPCODES.MARKET_CANCEL ||
      opcode === ASSET_OPCODES.MARKET_BUY) &&
    data.length >= 38
  ) {
    return { opcode, nftId: uint256LEToHex(data.subarray(6, 38)) };
  }
  return { opcode };
}
