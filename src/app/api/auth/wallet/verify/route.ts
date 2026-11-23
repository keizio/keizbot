import { walletVerifySchema } from '@/lib/api-schema';
import { setSessionCookie } from '@/server/auth/session';
import { verifyWalletLogin } from '@/server/auth/wallet';
import { ensureSeed } from '@/server/seed';
import { error, forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  try {
    const input = walletVerifySchema.parse(await request.json());
    const user = verifyWalletLogin(input);
    await setSessionCookie({
      userId: user.id,
      accountId: user.accountId,
      displayName: user.displayName,
    });
    ensureSeed();
    return json({ authenticated: true, user });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Wallet sign-in failed', 401);
  }
}
