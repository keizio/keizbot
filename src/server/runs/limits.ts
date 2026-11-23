/**
 * Wall-clock bound for one agent run.
 *
 * The abort signal only fires when the operator stops a run. A provider that
 * accepts the request and then stalls would otherwise keep the bot "running"
 * forever, holding its queue and a slot under the four-run cap. The deadline is
 * a separate signal so a timeout is reported as a failure, not as a cancel.
 */

export const DEFAULT_RUN_TIMEOUT_MS = 15 * 60_000;
export const MIN_RUN_TIMEOUT_MS = 10_000;
export const MAX_RUN_TIMEOUT_MS = 2 * 60 * 60_000;

/** Reads `KEIZBOT_RUN_TIMEOUT_MS`, clamped so a typo cannot disable the bound. */
export function runTimeoutMs(raw: string | undefined = process.env.KEIZBOT_RUN_TIMEOUT_MS): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_RUN_TIMEOUT_MS;
  return Math.min(MAX_RUN_TIMEOUT_MS, Math.max(MIN_RUN_TIMEOUT_MS, Math.round(value)));
}

export function timeoutMessage(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return `The run stopped after ${minutes} minute${minutes === 1 ? '' : 's'} without finishing. The provider may be slow, or the task too large. Try again, or raise KEIZBOT_RUN_TIMEOUT_MS.`;
}

export interface RunDeadline {
  readonly ms: number;
  readonly timedOut: boolean;
  clear(): void;
}

/**
 * Starts the clock. The callback runs once; after `clear()` it never runs, so a
 * finished run cannot abort the next one through a stale timer.
 */
export function startDeadline(ms: number, onTimeout: () => void): RunDeadline {
  let timedOut = false;
  let cleared = false;
  const timer = setTimeout(() => {
    if (cleared) return;
    timedOut = true;
    onTimeout();
  }, ms);
  (timer as { unref?: () => void }).unref?.();

  return {
    ms,
    get timedOut() {
      return timedOut;
    },
    clear() {
      cleared = true;
      clearTimeout(timer);
    },
  };
}
