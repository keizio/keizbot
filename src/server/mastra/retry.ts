import { setTimeout as delay } from 'node:timers/promises';
import { classifyModelError, retryDelayMs, type ModelErrorKind } from './provider';

export interface StreamRetryInfo {
  /** Failed attempt number: 1 means the first call failed. */
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  kind: ModelErrorKind;
}

export interface StreamRetryOptions<T> {
  /** Opens one attempt. Called again only when nothing has been yielded. */
  open: (attempt: number) => Promise<AsyncIterable<T>>;
  signal?: AbortSignal;
  maxAttempts?: number;
  random?: () => number;
  /** Injected in tests; the default honours the abort signal. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onRetry?: (info: StreamRetryInfo) => void;
}

export const DEFAULT_MAX_ATTEMPTS = 3;

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  await delay(ms, undefined, { signal, ref: false });
}

function abortError(): Error {
  const error = new Error('The run was stopped.');
  error.name = 'AbortError';
  return error;
}

/**
 * Streams one model attempt, retrying only before the first chunk is yielded.
 *
 * Retrying after output started would duplicate text, and retrying after a tool
 * call could repeat a side effect the approval gate already allowed. Callers
 * that need those semantics should present the failure instead.
 */
export async function* streamWithRetry<T>(options: StreamRetryOptions<T>): AsyncGenerator<T> {
  const { open, signal, maxAttempts = DEFAULT_MAX_ATTEMPTS } = options;
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? defaultSleep;
  const attempts = Math.max(1, Math.trunc(maxAttempts));
  let emitted = false;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (signal?.aborted) throw abortError();
    try {
      const stream = await open(attempt);
      for await (const chunk of stream) {
        emitted = true;
        yield chunk;
      }
      return;
    } catch (cause) {
      if (signal?.aborted) throw abortError();
      const classified = classifyModelError(cause);
      if (emitted || !classified.retryable || attempt >= attempts) throw cause;

      const delayMs = retryDelayMs(attempt, classified.retryAfterMs, random);
      options.onRetry?.({ attempt, maxAttempts: attempts, delayMs, kind: classified.kind });
      await sleep(delayMs, signal);
    }
  }
}
