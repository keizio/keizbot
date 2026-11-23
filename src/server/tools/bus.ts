import type { ChatEvent } from '@/lib/types';

export interface RunEventRecord {
  seq: number;
  event: ChatEvent;
  at: string;
}

type Listener = (record: RunEventRecord) => void;

declare global {
  // eslint-disable-next-line no-var
  var __keizbotRunListeners: Map<string, Set<Listener>> | undefined;
}

function bus(): Map<string, Set<Listener>> {
  if (!globalThis.__keizbotRunListeners) globalThis.__keizbotRunListeners = new Map();
  return globalThis.__keizbotRunListeners;
}

export function subscribeRun(runId: string, listener: Listener): () => void {
  const listeners = bus().get(runId) ?? new Set<Listener>();
  listeners.add(listener);
  bus().set(runId, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) bus().delete(runId);
  };
}

export function broadcastRun(runId: string, record: RunEventRecord): void {
  const listeners = bus().get(runId);
  if (!listeners) return;
  for (const listener of listeners) {
    try {
      listener(record);
    } catch {
      // A dead SSE controller must not break the agent loop.
    }
  }
}
