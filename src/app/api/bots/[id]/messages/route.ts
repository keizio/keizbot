import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { HISTORY_SCAN_LIMIT } from '@/server/runs/manager';
import { listMessages } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  // Same scan limit the run manager uses, so the Context meter and the run agree
  // about what "older messages" means.
  return json({ messages: listMessages(id, HISTORY_SCAN_LIMIT) });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  try {
    const { clearMessages } = await import('@/server/store');
    clearMessages(id);
    return json({ ok: true });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not clear messages', 400);
  }
}
