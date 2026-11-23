import { getSession } from '@/server/auth/session';
import { json, unauthorized } from '@/server/http';
import { listApprovals } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  return json({ approvals: listApprovals(id) });
}
