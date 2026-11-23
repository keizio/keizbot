/**
 * Provider failure handling for a model call.
 *
 * The point is to retry only what is safe to retry: rate limits, overload and
 * dropped connections. An auth error, a bad model id or a context overflow will
 * fail the same way on every attempt, so retrying it only burns time and tokens.
 * A tool that already ran may have written files, so the stream wrapper refuses
 * to retry once anything has been emitted.
 */

export type ModelErrorKind =
  | 'rate_limit'
  | 'overloaded'
  | 'server'
  | 'network'
  | 'timeout'
  | 'context_overflow'
  | 'auth'
  | 'model_not_found'
  | 'aborted'
  | 'unknown';

export interface ClassifiedModelError {
  kind: ModelErrorKind;
  /** Safe to try again with the same input and nothing emitted yet. */
  retryable: boolean;
  /** Provider-supplied wait, in milliseconds. */
  retryAfterMs?: number;
  /** Operator-facing sentence. Never includes a key or a request body. */
  message: string;
}

const RETRYABLE: ReadonlySet<ModelErrorKind> = new Set<ModelErrorKind>([
  'rate_limit',
  'overloaded',
  'server',
  'network',
  'timeout',
]);

export const MAX_RETRY_DELAY_MS = 30_000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function messageOf(raw: unknown): string {
  if (raw instanceof Error) {
    const cause = (raw as { cause?: unknown }).cause;
    const extra =
      cause instanceof Error && cause.message && cause.message !== raw.message
        ? ` ${cause.message}`
        : '';
    return `${raw.message}${extra}`;
  }
  if (typeof raw === 'string') return raw;
  const record = asRecord(raw);
  if (record && typeof record.message === 'string') return record.message;
  return 'Unknown provider error';
}

function statusOf(raw: unknown): number | null {
  if (raw instanceof Error) {
    const record = raw as unknown as Record<string, unknown>;
    const direct = record.status ?? record.statusCode;
    if (typeof direct === 'number') return direct;
    const response = asRecord(record.response);
    const nested = response?.status;
    return typeof nested === 'number' ? nested : null;
  }
  const record = asRecord(raw);
  if (!record) return null;
  const direct = record.status ?? record.statusCode;
  if (typeof direct === 'number') return direct;
  const nested = asRecord(record.response)?.status;
  return typeof nested === 'number' ? nested : null;
}

function errorCode(raw: unknown): string {
  const record = raw instanceof Error ? (raw as unknown as Record<string, unknown>) : asRecord(raw);
  if (!record) return '';
  const direct = record.code;
  if (typeof direct === 'string') return direct.toLowerCase();
  const nested = asRecord(record.error)?.code;
  return typeof nested === 'string' ? nested.toLowerCase() : '';
}

function headerValue(headers: unknown, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as { get?: unknown }).get === 'function') {
    try {
      const value = (headers as Headers).get(name);
      if (value) return value;
    } catch {
      return null;
    }
  }
  const record = asRecord(headers);
  if (!record) return null;
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === name.toLowerCase()) {
      const value = record[key];
      return typeof value === 'string' ? value : String(value);
    }
  }
  return null;
}

/** `Retry-After` in seconds, or an HTTP date. Negative and huge values are clamped. */
function retryAfterOf(raw: unknown): number | undefined {
  const record =
    raw instanceof Error ? (raw as unknown as Record<string, unknown>) : (asRecord(raw) ?? {});
  const headers = record.headers ?? asRecord(record.response)?.headers;
  const rawHeader = headerValue(headers, 'retry-after');
  if (!rawHeader) return undefined;

  const seconds = Number(rawHeader);
  if (Number.isFinite(seconds)) {
    const ms = Math.round(seconds * 1000);
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, ms));
  }
  const date = Date.parse(rawHeader);
  if (!Number.isFinite(date)) return undefined;
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, date - Date.now()));
}

function snippet(text: string): string {
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

export function classifyModelError(raw: unknown): ClassifiedModelError {
  const text = messageOf(raw);
  const lower = text.toLowerCase();
  const status = statusOf(raw);
  const code = errorCode(raw);
  const record =
    raw instanceof Error ? (raw as unknown as Record<string, unknown>) : (asRecord(raw) ?? {});
  const name = typeof record.name === 'string' ? record.name.toLowerCase() : '';

  const make = (kind: ModelErrorKind, message: string): ClassifiedModelError => ({
    kind,
    retryable: RETRYABLE.has(kind),
    ...(kind === 'rate_limit' || kind === 'overloaded' || kind === 'server'
      ? { retryAfterMs: retryAfterOf(raw) }
      : {}),
    message,
  });

  if (name === 'aborterror' || code === 'abort_err' || /\b(aborted|abort)\b/.test(lower)) {
    return make('aborted', 'Run cancelled.');
  }
  if (
    /context[ _-]?(length|window)|maximum context|too many tokens|prompt is too long|reduce the length|token limit|context_length_exceeded/.test(
      lower,
    ) ||
    code === 'context_length_exceeded' ||
    status === 413
  ) {
    return make(
      'context_overflow',
      'The conversation is too long for this model. Start a new chat, or switch this bot to a model with a larger context window.',
    );
  }
  if (status === 429 || /rate[ _-]?limit|too many requests|quota exceeded|resource[ _-]?exhausted/.test(lower)) {
    const wait = retryAfterOf(raw);
    return make(
      'rate_limit',
      wait && wait > 0
        ? `The model provider is rate limiting requests. Try again in about ${Math.ceil(wait / 1000)}s.`
        : 'The model provider is rate limiting requests. Wait a moment and try again.',
    );
  }
  if (
    status === 401 ||
    status === 403 ||
    /unauthori[sz]ed|invalid[ _-]?api[ _-]?key|incorrect api key|api key (?:is )?(?:not valid|invalid|missing)|forbidden|permission denied/.test(
      lower,
    )
  ) {
    return make(
      'auth',
      'The model provider rejected the request. Check the API key in Settings, or switch this bot to the offline provider.',
    );
  }
  if (status === 404 || /model[^.]{0,24}not found|unknown model|model[^.]{0,24}does not exist/.test(lower)) {
    return make(
      'model_not_found',
      `The provider does not recognise this model id. Check the model name in the bot settings. (${snippet(text)})`,
    );
  }
  if (status === 529 || /overloaded|server is busy|at capacity|temporarily unavailable/.test(lower)) {
    return make('overloaded', 'The model provider had a temporary problem. Try again shortly.');
  }
  if (status !== null && status >= 500 && status <= 599) {
    return make('server', 'The model provider had a temporary problem. Try again shortly.');
  }
  if (/timed?[ _-]?out|timeout|etimedout|und_err_connect_timeout/.test(lower)) {
    return make('timeout', 'The model provider did not respond in time. Try again.');
  }
  if (
    /enotfound|econnrefused|econnreset|eai_again|epipe|socket hang up|network error|connection reset|fetch failed|other side closed/.test(
      lower,
    )
  ) {
    return make(
      'network',
      `Could not reach the model provider. Check the base URL and your network. (${snippet(text)})`,
    );
  }
  return make('unknown', text.length > 0 ? text : 'Agent run failed');
}

/** Operator-facing sentence; the run manager never shows a raw provider stack. */
export function friendlyError(raw: unknown): string {
  return classifyModelError(raw).message;
}

/**
 * Exponential backoff with a quarter of the step as random jitter, so parallel
 * runs do not retry in lockstep. A provider `Retry-After` wins.
 */
export function retryDelayMs(
  attempt: number,
  retryAfterMs?: number,
  random: () => number = Math.random,
): number {
  if (retryAfterMs !== undefined) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, Math.round(retryAfterMs)));
  }
  const base = 500 * 2 ** Math.max(0, attempt - 1);
  const jitter = base * 0.25 * random();
  return Math.min(MAX_RETRY_DELAY_MS, Math.round(base + jitter));
}
