import { getSession } from '@/server/auth/session';
import { forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getRunManager } from '@/server/runs/manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const cancelled = getRunManager().cancelRun(id, true);
  if (!cancelled) {
    return json({ error: 'Run is not active', code: 'not_active' }, 409);
  }
  return json({ ok: true });
}
