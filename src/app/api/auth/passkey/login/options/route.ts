import { authenticationOptions } from '@/server/auth/passkey';
import { error, forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  try {
    const options = await authenticationOptions();
    return json({ options });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not start passkey sign-in', 400);
  }
}
