import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { beforeAll, describe, expect, it } from 'vitest';
import { nep413MessageHash } from './nep413';
import { walletChallenge, verifyWalletLogin } from './wallet';
import { registrationOptions } from './passkey';

beforeAll(async () => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-auth-'));
  process.env.WEBAUTHN_RP_ID = 'localhost';
  process.env.WEBAUTHN_ORIGINS = 'http://localhost:43117';
  const { resetDb } = await import('../db');
  resetDb();
});

function signChallenge(seedByte: number) {
  const challenge = walletChallenge();
  const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(seedByte));
  const hash = nep413MessageHash({
    message: challenge.message,
    nonce: Buffer.from(challenge.nonce, 'base64'),
    recipient: challenge.recipient,
  });
  const signature = nacl.sign.detached(hash, keyPair.secretKey);
  return {
    challenge,
    proof: {
      accountId: `${'a'.repeat(54)}.near`,
      publicKey: `ed25519:${bs58.encode(keyPair.publicKey)}`,
      signature: Buffer.from(signature).toString('base64'),
      message: challenge.message,
      nonce: challenge.nonce,
      recipient: challenge.recipient,
    },
  };
}

describe('wallet login', () => {
  it('accepts a valid NEP-413 signature and creates a user', () => {
    const { proof } = signChallenge(7);
    const user = verifyWalletLogin(proof);
    expect(user.accountId).toBe(proof.accountId);
    expect(user.authKind).toBe('wallet');
  });

  it('rejects a replayed nonce', () => {
    const { proof } = signChallenge(8);
    verifyWalletLogin(proof);
    expect(() => verifyWalletLogin(proof)).toThrow(/Unknown or expired/);
  });

  it('rejects a tampered message', () => {
    const { proof } = signChallenge(9);
    expect(() => verifyWalletLogin({ ...proof, message: `${proof.message} ` })).toThrow();
  });
});

describe('passkey options', () => {
  it('returns discoverable registration options bound to localhost', async () => {
    const seed = new Uint8Array(32).fill(3);
    const keyPair = nacl.sign.keyPair.fromSeed(seed);
    const accountId = Buffer.from(keyPair.publicKey).toString('hex');
    const options = await registrationOptions({
      accountId,
      nearPublicKey: `ed25519:${bs58.encode(keyPair.publicKey)}`,
    });
    expect(options.rp.id).toBe('localhost');
    expect(options.challenge.length).toBeGreaterThan(20);
    expect(options.authenticatorSelection?.residentKey).toBe('required');
  });

  it('rejects a mismatched implicit account', async () => {
    const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(4));
    await expect(
      registrationOptions({
        accountId: 'a'.repeat(64),
        nearPublicKey: `ed25519:${bs58.encode(keyPair.publicKey)}`,
      }),
    ).rejects.toThrow(/does not match/);
  });
});
