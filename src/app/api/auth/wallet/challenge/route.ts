import { walletChallenge } from '@/server/auth/wallet';
import { forbiddenOrigin, json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  return json(walletChallenge());
}
