import { getSession } from '@/server/auth/session';
import { json, unauthorized } from '@/server/http';
import { getRunManager } from '@/server/runs/manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSession();
  if (!user) return unauthorized();
  return json(getRunManager().getSnapshot());
}
