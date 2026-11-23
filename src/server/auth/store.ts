import { db, now } from '../db';

export interface StoredUser {
  id: string;
  accountId: string;
  displayName: string;
  authKind: string;
}

export interface StoredCredential {
  id: string;
  userId: string;
  accountId: string;
  publicKey: string;
  counter: number;
  transports: string[];
  wrappedSeed: string;
  nearPublicKey: string;
}

type Row = Record<string, unknown>;

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function getUserByAccountId(accountId: string): StoredUser | null {
  const row = db().prepare('SELECT * FROM users WHERE account_id = ?').get(accountId) as Row | undefined;
  if (!row) return null;
  return {
    id: asString(row.id),
    accountId: asString(row.account_id),
    displayName: asString(row.display_name),
    authKind: asString(row.auth_kind),
  };
}

export function upsertUser(
  accountId: string,
  displayName: string,
  authKind: string,
): StoredUser {
  const existing = getUserByAccountId(accountId);
  if (existing) return existing;
  const id = `usr_${crypto.randomUUID()}`;
  db()
    .prepare(
      'INSERT INTO users (id, account_id, display_name, auth_kind, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(id, accountId, displayName.slice(0, 80), authKind, now());
  return { id, accountId, displayName, authKind };
}

export function getCredential(credentialId: string): StoredCredential | null {
  const row = db().prepare('SELECT * FROM credentials WHERE id = ?').get(credentialId) as
    | Row
    | undefined;
  if (!row) return null;
  let transports: string[] = [];
  try {
    transports = JSON.parse(asString(row.transports, '[]')) as string[];
  } catch {
    transports = [];
  }
  return {
    id: asString(row.id),
    userId: asString(row.user_id),
    accountId: asString(row.account_id),
    publicKey: asString(row.public_key),
    counter: Number(row.counter ?? 0),
    transports,
    wrappedSeed: asString(row.wrapped_seed),
    nearPublicKey: asString(row.near_public_key),
  };
}

export function saveCredential(input: {
  credentialId: string;
  userId: string;
  accountId: string;
  publicKey: string;
  counter: number;
  transports: string[];
  wrappedSeed: string;
  nearPublicKey: string;
}): void {
  db()
    .prepare(
      `INSERT INTO credentials
       (id, user_id, account_id, public_key, counter, transports, wrapped_seed, near_public_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.credentialId,
      input.userId,
      input.accountId,
      input.publicKey,
      input.counter,
      JSON.stringify(input.transports),
      input.wrappedSeed,
      input.nearPublicKey,
      now(),
    );
}

export function updateCredentialCounter(credentialId: string, counter: number): void {
  db()
    .prepare('UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?')
    .run(counter, now(), credentialId);
}

export function saveChallenge(
  id: string,
  kind: string,
  payload: string,
  ttlMs = 5 * 60 * 1000,
): void {
  db()
    .prepare('INSERT OR REPLACE INTO auth_challenges (id, kind, payload, expires_at, used) VALUES (?, ?, ?, ?, 0)')
    .run(id, kind, payload, Date.now() + ttlMs);
}

/** Atomically claim a challenge so a replay cannot succeed. */
export function takeChallenge(
  id: string,
  kind: string,
): { payload: string } | null {
  const row = db()
    .prepare('SELECT * FROM auth_challenges WHERE id = ? AND kind = ? AND used = 0')
    .get(id, kind) as Row | undefined;
  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) return null;
  const claimed = db()
    .prepare('UPDATE auth_challenges SET used = 1 WHERE id = ? AND used = 0')
    .run(id);
  if (Number(claimed.changes) !== 1) return null;
  return { payload: asString(row.payload) };
}

export function pruneChallenges(): void {
  db().prepare('DELETE FROM auth_challenges WHERE expires_at < ?').run(Date.now());
}
