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
