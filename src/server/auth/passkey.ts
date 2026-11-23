import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { createHash } from 'node:crypto';
import { webauthnConfig } from './config';
import { decodePublicKey, verifyNep413, type Nep413Proof } from './nep413';
import {
  getCredential,
  saveChallenge,
  saveCredential,
  takeChallenge,
  updateCredentialCounter,
  upsertUser,
  type StoredUser,
} from './store';

const HEX_IMPLICIT = /^[0-9a-f]{64}$/i;
const MAX_WRAPPED = 4096;

export interface PasskeyCredentialJson {
  id: string;
  rawId: string;
  type: 'public-key';
  response: Record<string, unknown>;
  authenticatorAttachment?: string;
}

export interface WrappedSeed {
  v: 1;
  nonce: string;
  ciphertext: string;
}

function assertNoPrf(value: unknown): void {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    for (const [key, child] of Object.entries(current as Record<string, unknown>)) {
      if (key.toLowerCase() === 'prf') {
        throw new Error('PRF extension results must stay in the browser');
      }
      if (child && typeof child === 'object') stack.push(child);
    }
  }
}

function assertWrappedSeed(value: unknown): WrappedSeed {
  const candidate = value as Partial<WrappedSeed> | undefined;
  if (
    !candidate ||
    candidate.v !== 1 ||
    typeof candidate.nonce !== 'string' ||
    typeof candidate.ciphertext !== 'string' ||
    !candidate.nonce ||
    !candidate.ciphertext ||
    candidate.nonce.length + candidate.ciphertext.length > MAX_WRAPPED
  ) {
    throw new Error('wrappedSeed is invalid');
  }
  return { v: 1, nonce: candidate.nonce, ciphertext: candidate.ciphertext };
}

function assertImplicitKey(accountId: string, nearPublicKey: string): void {
  if (!HEX_IMPLICIT.test(accountId)) {
    throw new Error('Passkey accounts must be implicit NEAR accounts (hex ed25519 public key)');
  }
  const bytes = decodePublicKey(nearPublicKey);
  if (bytes.toString('hex').toLowerCase() !== accountId.toLowerCase()) {
    throw new Error('accountId does not match nearPublicKey');
  }
}

export async function registrationOptions(input: {
  accountId: string;
  nearPublicKey: string;
}) {
  assertImplicitKey(input.accountId, input.nearPublicKey);
  const rp = webauthnConfig();
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpId,
    userName: input.accountId.slice(0, 64),
    userDisplayName: 'keizbot operator',
    userID: createHash('sha256').update(`keizbot:passkey-user:v1:${input.accountId}`).digest(),
    attestationType: 'none',
    excludeCredentials: [],
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
    },
  });
  saveChallenge(options.challenge, 'registration', JSON.stringify(input));
  return options;
}

export interface SignupVerifyInput {
  accountId: string;
  nearPublicKey: string;
  challenge: string;
  credential: PasskeyCredentialJson;
  wrappedSeed: WrappedSeed;
  proof: Nep413Proof;
}

export async function verifySignup(input: SignupVerifyInput): Promise<{
  user: StoredUser;
  accountId: string;
}> {
  assertNoPrf(input.credential);
  assertImplicitKey(input.accountId, input.nearPublicKey);
  if (input.proof.accountId !== input.accountId || input.proof.publicKey !== input.nearPublicKey) {
    throw new Error('The NEP-413 proof does not match this passkey account');
  }
  verifyNep413(input.proof);

  const challenge = takeChallenge(input.challenge, 'registration');
  if (!challenge) throw new Error('Unknown or expired passkey challenge');
  const stored = JSON.parse(challenge.payload) as { accountId: string; nearPublicKey: string };
  if (stored.accountId !== input.accountId || stored.nearPublicKey !== input.nearPublicKey) {
    throw new Error('Passkey challenge does not belong to this account');
  }

  const rp = webauthnConfig();
  const verified = await verifyRegistrationResponse({
    response: input.credential as unknown as RegistrationResponseJSON,
    expectedChallenge: input.challenge,
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpId,
    requireUserPresence: true,
    requireUserVerification: true,
  });
  if (!verified.verified || !verified.registrationInfo) {
    throw new Error('Passkey registration could not be verified');
  }

  const info = verified.registrationInfo;
  const user = upsertUser(input.accountId, `near:${input.accountId.slice(0, 10)}…`, 'passkey');
  saveCredential({
    credentialId: info.credential.id,
    userId: user.id,
    accountId: input.accountId,
    publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
    counter: info.credential.counter,
    transports: info.credential.transports ?? [],
    wrappedSeed: JSON.stringify(assertWrappedSeed(input.wrappedSeed)),
    nearPublicKey: input.nearPublicKey,
  });
  return { user, accountId: input.accountId };
}

export async function authenticationOptions() {
  const rp = webauthnConfig();
  const options = await generateAuthenticationOptions({
    rpID: rp.rpId,
    allowCredentials: [],
    userVerification: 'required',
  });
  saveChallenge(options.challenge, 'authentication', '{}');
  return options;
}

export async function verifyLogin(input: {
  challenge: string;
  credential: PasskeyCredentialJson;
}): Promise<{ user: StoredUser; wrappedSeed: WrappedSeed; credentialId: string }> {
  assertNoPrf(input.credential);
  const stored = getCredential(input.credential.id);
  if (!stored) throw new Error('Passkey sign-in failed');

  const challenge = takeChallenge(input.challenge, 'authentication');
  if (!challenge) throw new Error('Unknown or expired passkey challenge');

  const rp = webauthnConfig();
  const verified = await verifyAuthenticationResponse({
    response: input.credential as unknown as AuthenticationResponseJSON,
    expectedChallenge: input.challenge,
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpId,
    credential: {
      id: stored.id,
      publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
      counter: stored.counter,
      transports: stored.transports as never,
    },
    requireUserVerification: true,
  });
  if (!verified.verified) throw new Error('Passkey sign-in failed');
  updateCredentialCounter(stored.id, verified.authenticationInfo.newCounter);

  const user = upsertUser(stored.accountId, `near:${stored.accountId.slice(0, 10)}…`, 'passkey');
  return {
    user,
    wrappedSeed: JSON.parse(stored.wrappedSeed) as WrappedSeed,
    credentialId: stored.id,
  };
}
