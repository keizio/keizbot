import { terminalSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getBot } from '@/server/store';
import { runWorkspaceCommand } from '@/server/tools/fs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The operator's own terminal. It is not model-initiated, so it is not gated. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  try {
    const input = terminalSchema.parse(await request.json());
    const result = await runWorkspaceCommand(id, input.command, input.timeoutMs);
    return json(result);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Command failed', 400);
  }
}
