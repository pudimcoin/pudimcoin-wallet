import { gcm } from '@noble/ciphers/aes';
import { pbkdf2Async } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha256';

const DB_NAME = 'pudimcoin-wallet-vault';
const STORE_NAME = 'vault';
const RECORD_KEY = 'primary';
const PBKDF2_ITERATIONS = 600_000;

export interface EncryptedVault {
  version: 1;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  iterations: number;
  createdAt: number;
}

function getSubtle(): SubtleCrypto | null {
  return typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle ? globalThis.crypto.subtle : null;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKeyBytes(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const enc = new TextEncoder().encode(password);
  return pbkdf2Async(sha256, enc, salt, { c: iterations, dkLen: 32 });
}

async function deriveWebCryptoKey(
  subtle: SubtleCrypto,
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveEncryptedMnemonic(mnemonic: string, password: string): Promise<EncryptedVault> {
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const plaintext = new TextEncoder().encode(mnemonic);
  const subtle = getSubtle();
  const ciphertext = subtle
    ? new Uint8Array(
        await subtle.encrypt(
          { name: 'AES-GCM', iv },
          await deriveWebCryptoKey(subtle, password, salt, PBKDF2_ITERATIONS),
          plaintext,
        ),
      )
    : gcm(await deriveKeyBytes(password, salt, PBKDF2_ITERATIONS), iv).encrypt(plaintext);

  const vault: EncryptedVault = {
    version: 1,
    saltB64: toBase64(salt),
    ivB64: toBase64(iv),
    ciphertextB64: toBase64(ciphertext),
    iterations: PBKDF2_ITERATIONS,
    createdAt: Date.now(),
  };

  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(vault, RECORD_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save vault'));
  });
  db.close();
  return vault;
}

export async function loadEncryptedVault(): Promise<EncryptedVault | null> {
  const db = await openVaultDb();
  const vault = await new Promise<EncryptedVault | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
    req.onsuccess = () => resolve((req.result as EncryptedVault | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to read vault'));
  });
  db.close();
  return vault;
}

export async function decryptMnemonic(vault: EncryptedVault, password: string): Promise<string> {
  const salt = fromBase64(vault.saltB64);
  const iv = fromBase64(vault.ivB64);
  const ciphertext = fromBase64(vault.ciphertextB64);
  const subtle = getSubtle();
  const plaintext = subtle
    ? new Uint8Array(
        await subtle.decrypt(
          { name: 'AES-GCM', iv },
          await deriveWebCryptoKey(subtle, password, salt, vault.iterations),
          ciphertext,
        ),
      )
    : gcm(await deriveKeyBytes(password, salt, vault.iterations), iv).decrypt(ciphertext);
  return new TextDecoder().decode(plaintext);
}

export async function deleteVault(): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(RECORD_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete vault'));
  });
  db.close();
}
