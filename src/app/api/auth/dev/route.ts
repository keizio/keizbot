import { devLoginEnabled } from '@/server/auth/config';
import { ensureLocalUser, setSessionCookie } from '@/server/auth/session';
import { ensureSeed } from '@/server/seed';
import { error, forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  if (!devLoginEnabled()) return error('Local sign-in is disabled', 403);
  ensureSeed();
  const user = ensureLocalUser();
  await setSessionCookie(user);
  return json({ authenticated: true, user });
}
