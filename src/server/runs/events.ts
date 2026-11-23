import type { ChatEvent } from '@/lib/types';
import { db, now } from '../db';
import type { RunEventRecord } from '../tools/bus';

declare global {
  // eslint-disable-next-line no-var
  var __keizbotRunSeq: Map<string, number> | undefined;
  // eslint-disable-next-line no-var
  var __keizbotSeqPruned: boolean | undefined;
}

function seqMap(): Map<string, number> {
  if (!globalThis.__keizbotRunSeq) globalThis.__keizbotRunSeq = new Map();
  return globalThis.__keizbotRunSeq;
}

/**
 * Every event is appended before it is broadcast. The SSE route replays this
 * table, so a run survives navigation, reloads and a minimized window.
 */
export function appendRunEvent(runId: string, event: ChatEvent): RunEventRecord {
  const map = seqMap();
  let seq = map.get(runId);
  if (!seq) {
    const row = db()
      .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM run_events WHERE run_id = ?')
      .get(runId) as { seq?: number } | undefined;
    seq = Number(row?.seq ?? 0) + 1;
  } else {
    seq += 1;
  }
  map.set(runId, seq);
  const at = now();
  db()
    .prepare(
      'INSERT INTO run_events (run_id, seq, type, payload, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(runId, seq, event.type, JSON.stringify(event), at);
  return { seq, event, at };
}

type EventRow = {
  seq: number;
  payload: string;
  created_at: string;
};

export function listRunEvents(runId: string, after = 0): RunEventRecord[] {
  const rows = db()
    .prepare(
      'SELECT seq, payload, created_at FROM run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC',
    )
    .all(runId, after) as EventRow[];
  const out: RunEventRecord[] = [];
  for (const row of rows) {
    try {
      out.push({
        seq: Number(row.seq),
        event: JSON.parse(row.payload) as ChatEvent,
        at: row.created_at,
      });
    } catch {
      // A corrupt row must not break replay for the rest of the run.
    }
  }
  return out;
}

/** Drop replay logs for completed runs after a week; live history is in messages. */
export function pruneRunEvents(): void {
  if (globalThis.__keizbotSeqPruned) return;
  globalThis.__keizbotSeqPruned = true;
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  db()
    .prepare(
      `DELETE FROM run_events WHERE run_id IN (
         SELECT id FROM runs
         WHERE ended_at IS NOT NULL AND ended_at < ?
           AND status NOT IN ('queued', 'running', 'waiting_approval')
       )`,
    )
    .run(cutoff);
}
