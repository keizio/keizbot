import { createHash } from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

/**
 * NEP-413 signed-message verification.
 * Borsh: u32 tag (2^31 + 413) || string message || [u8;32] nonce ||
 * string recipient || Option<string> callback_url, then sha256, then ed25519.
 */
export const NEP413_TAG = 2 ** 31 + 413;

export interface Nep413Payload {
  message: string;
  nonce: Uint8Array;
  recipient: string;
  callbackUrl?: string;
}

export interface Nep413Proof {
  accountId: string;
  publicKey: string;
  signature: string;
  message: string;
  nonce: string;
  recipient: string;
}

function borshString(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length, 0);
  return Buffer.concat([length, bytes]);
}

export function serializeNep413(payload: Nep413Payload): Buffer {
  if (payload.nonce.length !== 32) throw new Error('NEP-413 nonce must be exactly 32 bytes');
  const tag = Buffer.alloc(4);
  tag.writeUInt32LE(NEP413_TAG, 0);
  const parts = [
    tag,
    borshString(payload.message),
    Buffer.from(payload.nonce),
    borshString(payload.recipient),
  ];
  if (payload.callbackUrl) {
    parts.push(Buffer.from([1]), borshString(payload.callbackUrl));
  } else {
    parts.push(Buffer.from([0]));
  }
  return Buffer.concat(parts);
}

export function nep413MessageHash(payload: Nep413Payload): Buffer {
  return createHash('sha256').update(serializeNep413(payload)).digest();
}

function normalizeBase64(value: string): Buffer {
  const clean = value.replace(/^ed25519:/, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export function decodePublicKey(publicKey: string): Buffer {
  const raw = publicKey.replace(/^ed25519:/, '');
  const bytes = bs58.decode(raw);
  if (bytes.length !== 32) throw new Error('Expected a 32-byte ed25519 public key');
  return Buffer.from(bytes);
}

export function verifyNep413(proof: Nep413Proof): true {
  if (!proof.accountId) throw new Error('accountId is required');
  const publicKey = decodePublicKey(proof.publicKey);
  const nonce = Buffer.from(proof.nonce, 'base64');
  if (nonce.length !== 32) throw new Error('NEP-413 nonce must be 32 bytes');
  const signature = normalizeBase64(proof.signature);
  if (signature.length !== 64) throw new Error('NEP-413 signature must be 64 bytes');
  const hash = nep413MessageHash({
    message: proof.message,
    nonce,
    recipient: proof.recipient,
  });
  const ok = nacl.sign.detached.verify(
    new Uint8Array(hash),
    new Uint8Array(signature),
    new Uint8Array(publicKey),
  );
  if (!ok) throw new Error('NEP-413 signature is invalid');
  return true;
}

export function hexImplicitAccount(publicKey: Uint8Array): string {
  return Buffer.from(publicKey).toString('hex');
}
