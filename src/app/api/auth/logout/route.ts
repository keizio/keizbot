import { clearSessionCookie } from '@/server/auth/session';
import { forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  await clearSessionCookie();
  return json({ ok: true });
}
