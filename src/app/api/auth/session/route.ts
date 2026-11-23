import { getSession } from '@/server/auth/session';
import { json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSession();
  return json({ authenticated: Boolean(user), user });
}
