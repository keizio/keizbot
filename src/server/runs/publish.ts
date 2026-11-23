import type { ChatEvent } from '@/lib/types';
import { broadcastRun, type RunEventRecord } from '../tools/bus';
import { appendRunEvent } from './events';

/**
 * Persist first, broadcast second. Tools and the run manager both publish
 * through here, so there is exactly one copy of every event.
 */
export function publishRunEvent(runId: string, event: ChatEvent): RunEventRecord {
  const record = appendRunEvent(runId, event);
  broadcastRun(runId, record);
  return record;
}
