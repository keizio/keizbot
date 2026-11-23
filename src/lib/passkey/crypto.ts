'use client';

import { ed25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import bs58 from 'bs58';

export const PRF_SALT = sha256(new TextEncoder().encode('keizbot:passkey:prf:v1'));
const SEED_WRAP_INFO = new TextEncoder().encode('keizbot:passkey:seed-wrap:v1');
const NEP413_TAG = 2 ** 31 + 413;

export interface WrappedSeed {
  v: 1;
  nonce: string;
  ciphertext: string;
}

export interface DerivedNearKey {
  seed: Uint8Array;
  publicKey: Uint8Array;
  nearPublicKey: string;
  accountId: string;
}

export function b64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromB64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function b64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomSeed(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

export function deriveNearKey(seed: Uint8Array): DerivedNearKey {
  if (seed.length !== 32) throw new Error('The NEAR seed must be 32 bytes');
  const publicKey = ed25519.getPublicKey(seed);
  return {
    seed,
    publicKey,
    nearPublicKey: `ed25519:${bs58.encode(publicKey)}`,
    accountId: Array.from(publicKey)
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join(''),
  };
}

async function deriveWrapKey(prfOutput: Uint8Array, credentialId: string): Promise<CryptoKey> {
  if (prfOutput.length < 32) throw new Error('The authenticator returned a short PRF output');
  const raw = hkdf(
    sha256,
    prfOutput.subarray(0, 32),
    sha256(new TextEncoder().encode(`keizbot:credential:${credentialId}`)),
    SEED_WRAP_INFO,
    32,
  );
  return crypto.subtle.importKey('raw', raw as unknown as BufferSource, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

function aad(accountId: string, credentialId: string): Uint8Array {
  return new TextEncoder().encode(`keizbot:seed:${accountId}:${credentialId}`);
}

export async function wrapSeed(
  seed: Uint8Array,
  prfOutput: Uint8Array,
  accountId: string,
  credentialId: string,
): Promise<WrappedSeed> {
  const key = await deriveWrapKey(prfOutput, credentialId);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce as unknown as BufferSource, additionalData: aad(accountId, credentialId) as unknown as BufferSource },
    key,
    seed as unknown as BufferSource,
  );
  return { v: 1, nonce: b64(nonce), ciphertext: b64(new Uint8Array(ciphertext)) };
}

export async function unwrapSeed(
  wrapped: WrappedSeed,
  prfOutput: Uint8Array,
  accountId: string,
  credentialId: string,
): Promise<Uint8Array> {
  const key = await deriveWrapKey(prfOutput, credentialId);
  const seed = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromB64(wrapped.nonce) as unknown as BufferSource,
      additionalData: aad(accountId, credentialId) as unknown as BufferSource,
    },
    key,
    fromB64(wrapped.ciphertext) as unknown as BufferSource,
  );
  return new Uint8Array(seed);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function borshString(value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value);
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, bytes.length, true);
  return concat([length, bytes]);
}

function serializeNep413(message: string, nonce: Uint8Array, recipient: string): Uint8Array {
  const tag = new Uint8Array(4);
  new DataView(tag.buffer).setUint32(0, NEP413_TAG, true);
  return concat([tag, borshString(message), nonce, borshString(recipient), new Uint8Array([0])]);
}

export interface Nep413Proof {
  accountId: string;
  publicKey: string;
  signature: string;
  message: string;
  nonce: string;
  recipient: string;
}

export function signNep413(input: {
  seed: Uint8Array;
  message: string;
  recipient: string;
  nonce?: Uint8Array;
}): Nep413Proof {
  const key = deriveNearKey(input.seed);
  const nonce = input.nonce ?? crypto.getRandomValues(new Uint8Array(32));
  const hash = sha256(serializeNep413(input.message, nonce, input.recipient));
  const signature = ed25519.sign(hash, input.seed);
  return {
    accountId: key.accountId,
    publicKey: key.nearPublicKey,
    signature: b64(signature),
    message: input.message,
    nonce: b64(nonce),
    recipient: input.recipient,
  };
}

export function prfOutputFromResults(results: unknown): Uint8Array | null {
  const prf = (results as { prf?: { results?: { first?: ArrayBuffer | Uint8Array } } }).prf;
  const first = prf?.results?.first;
  if (!first) return null;
  return first instanceof Uint8Array ? first : new Uint8Array(first);
}

export function storeUnlockedSeed(seed: Uint8Array, accountId: string): void {
  sessionStorage.setItem('keizbot:seed', b64url(seed));
  sessionStorage.setItem('keizbot:account', accountId);
}

export function readUnlockedSeed(): Uint8Array | null {
  const value = sessionStorage.getItem('keizbot:seed');
  if (!value) return null;
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    return fromB64(padded);
  } catch {
    return null;
  }
}

export function clearUnlockedSeed(): void {
  sessionStorage.removeItem('keizbot:seed');
  sessionStorage.removeItem('keizbot:account');
}
