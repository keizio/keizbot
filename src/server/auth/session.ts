import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { db, now } from '../db';
import { sessionSecret } from '../secrets';
import { getUserByAccountId } from './store';

export const SESSION_COOKIE = 'keizbot_session';
const MAX_AGE = 60 * 60 * 24 * 30;

export interface SessionUser {
  userId: string;
  accountId: string;
  displayName: string;
}

function secret(): string {
  return sessionSecret();
}

function sign(value: string): string {
  return createHmac('sha256', secret()).update(value).digest('base64url');
}

export function createToken(user: SessionUser): string {
  const payload = Buffer.from(
    JSON.stringify({ u: user.userId, a: user.accountId, n: user.displayName, t: Date.now() }),
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function readToken(token: string): SessionUser | null {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: string;
      a?: string;
      n?: string;
      t?: number;
    };
    if (!data.u || !data.a || !data.t) return null;
    if (Date.now() - data.t > MAX_AGE * 1000) return null;
    return { userId: data.u, accountId: data.a, displayName: data.n || data.a };
  } catch {
    return null;
  }
}

export async function setSessionCookie(user: SessionUser): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, createToken(user), {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: false, // localhost desktop app
    maxAge: MAX_AGE,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export async function getSession(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = readToken(token);
  if (!session) return null;
  const user = getUserByAccountId(session.accountId);
  if (!user) return null;
  return { userId: user.id, accountId: user.accountId, displayName: user.displayName };
}

/** Test/bootstrapping helper: make sure a session user exists. */
export function ensureLocalUser(accountId = 'local.keizbot'): SessionUser {
  let user = getUserByAccountId(accountId);
  if (!user) {
    const id = `usr_${crypto.randomUUID()}`;
    db()
      .prepare('INSERT INTO users (id, account_id, display_name, auth_kind, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, accountId, 'Local operator', 'dev', now());
    user = { id, accountId, displayName: 'Local operator', authKind: 'dev' };
  }
  return { userId: user.id, accountId: user.accountId, displayName: user.displayName };
}
