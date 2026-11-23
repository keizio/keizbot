import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { describe, expect, it } from 'vitest';
import { nep413MessageHash, serializeNep413, verifyNep413 } from './nep413';

function makeProof(seed: number, nonceByte: number, message = 'Sign in to keizbot') {
  const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(seed));
  const nonce = new Uint8Array(32).fill(nonceByte);
  const recipient = 'http://localhost:43117';
  const hash = nep413MessageHash({ message, nonce, recipient });
  const signature = nacl.sign.detached(hash, keyPair.secretKey);
  return {
    accountId: Buffer.from(keyPair.publicKey).toString('hex'),
    publicKey: `ed25519:${bs58.encode(keyPair.publicKey)}`,
    signature: Buffer.from(signature).toString('base64'),
    message,
    nonce: Buffer.from(nonce).toString('base64'),
    recipient,
  };
}

describe('NEP-413', () => {
  it('serializes the Borsh tag as 2^31+413 little-endian', () => {
    const bytes = serializeNep413({ message: 'hi', nonce: new Uint8Array(32), recipient: 'x' });
    expect(bytes.readUInt32LE(0)).toBe(2 ** 31 + 413);
  });

  it('verifies a valid ed25519 signature', () => {
    expect(verifyNep413(makeProof(1, 2))).toBe(true);
  });

  it('rejects a tampered message', () => {
    const proof = makeProof(1, 2);
    expect(() => verifyNep413({ ...proof, message: 'Send 100 NEAR' })).toThrow(/invalid/);
  });

  it('rejects a tampered recipient', () => {
    const proof = makeProof(1, 2);
    expect(() => verifyNep413({ ...proof, recipient: 'https://evil.example' })).toThrow(/invalid/);
  });

  it('rejects a reused nonce with a different signature payload', () => {
    const proof = makeProof(1, 2);
    const other = makeProof(9, 2, 'another message');
    expect(() => verifyNep413({ ...proof, signature: other.signature })).toThrow(/invalid/);
  });
});
