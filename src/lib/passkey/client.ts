'use client';

import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { PRF_SALT, prfOutputFromResults } from './crypto';

export interface PasskeyCredentialJson {
  id: string;
  rawId: string;
  type: 'public-key';
  response: Record<string, unknown>;
  authenticatorAttachment?: string;
}

function withPrf(options: Record<string, unknown>): Record<string, unknown> {
  return {
    ...options,
    extensions: {
      ...((options.extensions as Record<string, unknown> | undefined) ?? {}),
      prf: { eval: { first: PRF_SALT } },
    },
  };
}

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PRF output unlocks the NEAR seed and must never leave the browser. */
function stripPrf<T extends Record<string, unknown>>(credential: T): PasskeyCredentialJson {
  const { id, rawId, type, response, authenticatorAttachment } = credential as unknown as PasskeyCredentialJson & {
    clientExtensionResults?: unknown;
  };
  return {
    id,
    rawId,
    type,
    response,
    ...(authenticatorAttachment ? { authenticatorAttachment } : {}),
  };
}

export function passkeysSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator?.credentials?.create === 'function'
  );
}

async function prfFromAssertion(credentialId: string): Promise<Uint8Array | null> {
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const assertion = await startAuthentication({
    optionsJSON: withPrf({
      challenge: b64url(challenge),
      allowCredentials: [{ id: credentialId, type: 'public-key' }],
      userVerification: 'required',
      timeout: 60_000,
    }) as never,
  });
  return prfOutputFromResults(assertion.clientExtensionResults);
}

export async function createPasskey(
  optionsJSON: Record<string, unknown>,
): Promise<{ credential: PasskeyCredentialJson; credentialId: string; prfOutput: Uint8Array }> {
  const credential = await startRegistration({ optionsJSON: withPrf(optionsJSON) as never });
  let prfOutput = prfOutputFromResults(credential.clientExtensionResults);
  if (!prfOutput) {
    // Some authenticators only return PRF on assertion.
    prfOutput = await prfFromAssertion(credential.id);
  }
  if (!prfOutput) {
    throw new Error('This authenticator does not support the PRF extension required to wrap the NEAR key.');
  }
  return {
    credential: stripPrf(credential as unknown as Record<string, unknown>),
    credentialId: credential.id,
    prfOutput,
  };
}

export async function authenticatePasskey(
  optionsJSON: Record<string, unknown>,
): Promise<{ credential: PasskeyCredentialJson; credentialId: string; prfOutput: Uint8Array }> {
  const assertion = await startAuthentication({ optionsJSON: withPrf(optionsJSON) as never });
  const prfOutput = prfOutputFromResults(assertion.clientExtensionResults);
  if (!prfOutput) {
    throw new Error(
      'This passkey did not return a PRF result, so the local NEAR key cannot be unlocked.',
    );
  }
  return {
    credential: stripPrf(assertion as unknown as Record<string, unknown>),
    credentialId: assertion.id,
    prfOutput,
  };
}
