import { terminalSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, unauthorized } from '@/server/http';
import { getBot } from '@/server/store';
import { runWorkspaceCommand } from '@/server/tools/fs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

type TerminalEvent =
  | { type: 'start'; command: string }
  | { type: 'stdout'; data: string }
  | { type: 'stderr'; data: string }
  | {
      type: 'exit';
      code: number;
      durationMs: number;
      timedOut: boolean;
      cancelled?: boolean;
      truncated?: boolean;
    }
  | { type: 'error'; message: string };

/**
 * Operator terminal stream. This is intentionally not the agent approval path:
 * the operator is running the command in their own workspace.
 */
export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);

  let input: { command: string; timeoutMs: number };
  try {
    input = terminalSchema.parse(await request.json());
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'A command is required', 400);
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  const onRequestAbort = () => abort.abort();
  request.signal.addEventListener('abort', onRequestAbort, { once: true });
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: TerminalEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };

      send({ type: 'start', command: input.command });
      try {
        const result = await runWorkspaceCommand(id, input.command, input.timeoutMs, {
          signal: abort.signal,
          onOutput: (target, data) => send({ type: target, data }),
        });
        send({
          type: 'exit',
          code: result.code,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
          cancelled: result.cancelled,
          truncated: result.truncated,
        });
      } catch (cause) {
        send({ type: 'error', message: cause instanceof Error ? cause.message : 'Command failed' });
      } finally {
        closed = true;
        request.signal.removeEventListener('abort', onRequestAbort);
        try {
          controller.close();
        } catch {
          // The client may already have closed the response.
        }
      }
    },
    cancel() {
      closed = true;
      request.signal.removeEventListener('abort', onRequestAbort);
      abort.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
