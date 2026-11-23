import { chatSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getBot } from '@/server/store';
import { verifyAttachmentRef } from '@/server/attachments';
import {
  QueueFullError,
  RunBusyError,
  RunCapacityError,
  getRunManager,
} from '@/server/runs/manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** Validate every ref before the run starts, so a bad path fails the request. */
function verifyAttachments(botId: string, refs: Array<{ name: string; size: number; path: string }>) {
  return refs.map((ref) => verifyAttachmentRef(botId, ref));
}

/**
 * Start a detached run (or enqueue a follow-up). The response does not carry the
 * stream: the client subscribes to /api/runs/:id/events and can reconnect.
 */
export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const bot = getBot(id);
  if (!bot) return error('Bot not found', 404);

  let message: string;
  let attachments: Awaited<ReturnType<typeof verifyAttachments>> = [];
  try {
    const parsed = chatSchema.parse(await request.json());
    message = parsed.message;
    attachments = verifyAttachments(id, parsed.attachments ?? []);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Message is required', 400);
  }

  try {
    const result = getRunManager().startRun(
      bot,
      message,
      'chat',
      null,
      0,
      attachments,
    );
    if (result.kind === 'queued') {
      return json(
        { queued: true, item: result.item, position: result.position },
        202,
      );
    }
    return json({ runId: result.runId, userMessage: result.userMessage }, 202);
  } catch (cause) {
    if (cause instanceof RunBusyError) {
      return json(
        {
          error: 'This bot is waiting for approval. Approve or reject the pending action first.',
          reason: 'waiting_approval',
          runId: cause.runId,
        },
        409,
      );
    }
    if (cause instanceof RunCapacityError) {
      return json({ error: cause.message, code: 'capacity' }, 429);
    }
    if (cause instanceof QueueFullError) {
      return json({ error: cause.message, code: 'queue_full' }, 429);
    }
    return error(cause instanceof Error ? cause.message : 'Could not start the run', 500);
  }
}
