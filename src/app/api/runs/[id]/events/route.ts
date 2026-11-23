import { getSession } from '@/server/auth/session';
import { error, json, sseHeaders, unauthorized } from '@/server/http';
import { listRunEvents } from '@/server/runs/events';
import { getRun } from '@/server/store';
import { subscribeRun, type RunEventRecord } from '@/server/tools/bus';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

function frame(record: RunEventRecord): Uint8Array {
  return new TextEncoder().encode(
    `id: ${record.seq}\ndata: ${JSON.stringify(record.event)}\n\n`,
  );
}

/**
 * Replay + live stream. Closing this response only unsubscribes; it never
 * cancels the run. A reload, bot switch or hidden window can reconnect with
 * `?after=<lastSeq>` and continue exactly where it left off.
 */
export async function GET(request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const run = getRun(id);
  if (!run) return error('Run not found', 404);

  const url = new URL(request.url);
  const after = Math.max(
    0,
    Number(url.searchParams.get('after') ?? request.headers.get('last-event-id') ?? 0) || 0,
  );

  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (record: RunEventRecord) => {
        if (closed) return;
        try {
          controller.enqueue(frame(record));
        } catch {
          closed = true;
          cleanup();
        }
      };

      const cleanup = () => {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        unsubscribe?.();
        unsubscribe = null;
      };

      const finish = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {
          // The client may have already disconnected.
        }
      };

      const history = listRunEvents(id, after);
      for (const record of history) send(record);

      // If the run is already terminal, replay is the whole story.
      // The status check also covers an empty replay (after >= last seq).
      const terminal = run.status !== 'queued' && run.status !== 'running';
      if (terminal || history.some((record) => record.event.type === 'done')) {
        finish();
        return;
      }

      unsubscribe = subscribeRun(id, (record) => {
        send(record);
        if (record.event.type === 'done') finish();
      });

      heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(new TextEncoder().encode(': ping\n\n'));
        } catch {
          closed = true;
          cleanup();
        }
      }, 15_000);
      if (closed) {
        clearInterval(heartbeat);
        heartbeat = null;
      }

      request.signal.addEventListener('abort', () => {
        cleanup();
        closed = true;
      });
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
    },
  });

  return new Response(stream, { headers: sseHeaders() });
}
