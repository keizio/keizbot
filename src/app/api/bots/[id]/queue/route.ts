import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getRunManager } from '@/server/runs/manager';
import {
  clearQueueScope,
  getBot,
  isQueuePaused,
  listQueue,
  removeQueuedMessage,
  reorderQueue,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  return json({ queue: listQueue(id), paused: isQueuePaused(id) });
}

const patchSchema = z.object({
  paused: z.boolean().optional(),
  order: z.array(z.string()).max(20).optional(),
});

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  try {
    const input = patchSchema.parse(await request.json());
    const manager = getRunManager();
    if (input.order) reorderQueue(id, input.order);
    if (input.paused !== undefined) manager.setQueuePaused(id, input.paused);
    manager.refreshBackgroundStatus();
    return json({ queue: listQueue(id), paused: isQueuePaused(id) });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not update the queue', 400);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);

  const url = new URL(request.url);
  const itemId = url.searchParams.get('id');
  const teamId = url.searchParams.get('teamId');
  if (itemId) {
    removeQueuedMessage(itemId, id);
  } else {
    clearQueueScope(id, teamId || null);
  }
  getRunManager().refreshBackgroundStatus();
  return json({ queue: listQueue(id), paused: isQueuePaused(id) });
}
