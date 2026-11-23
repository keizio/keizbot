import { passkeyRegisterVerifySchema } from '@/lib/api-schema';
import { verifySignup } from '@/server/auth/passkey';
import { setSessionCookie } from '@/server/auth/session';
import { ensureSeed } from '@/server/seed';
import { error, forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  try {
    const input = passkeyRegisterVerifySchema.parse(await request.json());
    const { user, accountId } = await verifySignup(input);
    await setSessionCookie({ userId: user.id, accountId, displayName: user.displayName });
    ensureSeed();
    return json({ authenticated: true, user, accountId });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Passkey setup failed', 400);
  }
}
