import { passkeyLoginVerifySchema } from '@/lib/api-schema';
import { verifyLogin } from '@/server/auth/passkey';
import { setSessionCookie } from '@/server/auth/session';
import { ensureSeed } from '@/server/seed';
import { error, forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  try {
    const input = passkeyLoginVerifySchema.parse(await request.json());
    const { user, wrappedSeed, credentialId } = await verifyLogin(input);
    await setSessionCookie({
      userId: user.id,
      accountId: user.accountId,
      displayName: user.displayName,
    });
    ensureSeed();
    // The wrapped seed is only useful with the PRF output, which never leaves
    // the browser. Returning it lets the client unlock the derived NEAR key.
    return json({ authenticated: true, user, wrappedSeed, credentialId });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Passkey sign-in failed', 401);
  }
}
