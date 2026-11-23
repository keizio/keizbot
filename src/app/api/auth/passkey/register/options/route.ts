import { passkeyRegisterOptionsSchema } from '@/lib/api-schema';
import { registrationOptions } from '@/server/auth/passkey';
import { error, forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  try {
    const input = passkeyRegisterOptionsSchema.parse(await request.json());
    const options = await registrationOptions(input);
    return json({ options });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not start passkey setup', 400);
  }
}
