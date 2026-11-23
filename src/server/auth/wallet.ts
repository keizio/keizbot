import { randomBytes } from 'node:crypto';
import { appOrigin } from './config';
import { verifyNep413, type Nep413Proof } from './nep413';
import { saveChallenge, takeChallenge, upsertUser, type StoredUser } from './store';

export interface WalletChallenge {
  message: string;
  nonce: string;
  recipient: string;
}

export function walletChallenge(): WalletChallenge {
  const nonce = randomBytes(32);
  const recipient = appOrigin();
  const message = [
    'Sign in to keizbot',
    '',
    'This request proves you own this NEAR account.',
    'It does not authorise a transaction or transfer any funds.',
    '',
    `Nonce: ${nonce.toString('hex')}`,
  ].join('\n');
  saveChallenge(nonce.toString('base64'), 'wallet', JSON.stringify({ message, recipient }), 5 * 60 * 1000);
  return { message, nonce: nonce.toString('base64'), recipient };
}

export function verifyWalletLogin(proof: Nep413Proof): StoredUser {
  const challenge = takeChallenge(proof.nonce, 'wallet');
  if (!challenge) throw new Error('Unknown or expired wallet challenge');
  const stored = JSON.parse(challenge.payload) as { message: string; recipient: string };
  if (stored.recipient !== proof.recipient) throw new Error('NEP-413 recipient mismatch');
  if (stored.message !== proof.message) throw new Error('NEP-413 message mismatch');
  verifyNep413(proof);
  return upsertUser(proof.accountId, `${proof.accountId.slice(0, 10)}…${proof.accountId.slice(-6)}`, 'wallet');
}
