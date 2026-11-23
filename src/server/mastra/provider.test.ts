import { describe, expect, it } from 'vitest';
import {
  classifyModelError,
  friendlyError,
  retryDelayMs,
  MAX_RETRY_DELAY_MS,
} from './provider';

function providerError(
  message: string,
  fields: { status?: number; headers?: Record<string, string>; code?: string; name?: string } = {},
): Error {
  const error = new Error(message);
  if (fields.name) error.name = fields.name;
  Object.assign(error, {
    ...(fields.status !== undefined ? { status: fields.status } : {}),
    ...(fields.headers ? { headers: fields.headers } : {}),
    ...(fields.code ? { code: fields.code } : {}),
  });
  return error;
}

describe('classifyModelError', () => {
  it('treats a 429 as retryable and honours Retry-After', () => {
    const error = providerError('Rate limit reached', {
      status: 429,
      headers: { 'Retry-After': '3' },
    });
    const classified = classifyModelError(error);
    expect(classified.kind).toBe('rate_limit');
    expect(classified.retryable).toBe(true);
    expect(classified.retryAfterMs).toBe(3000);
    expect(classified.message).toContain('about 3s');
  });

  it('does not retry an auth rejection', () => {
    const classified = classifyModelError(
      providerError('Incorrect API key provided', { status: 401 }),
    );
    expect(classified.kind).toBe('auth');
    expect(classified.retryable).toBe(false);
    expect(classified.message).toContain('API key in Settings');
  });

  it('recognises provider auth wording without a status code', () => {
    expect(classifyModelError(new Error('invalid_api_key')).kind).toBe('auth');
    expect(classifyModelError(new Error('The API key is missing')).kind).toBe('auth');
  });

  it('keeps a 429 retryable even when the message mentions the key', () => {
    const classified = classifyModelError(
      providerError('Rate limit reached for API key on requests per minute', { status: 429 }),
    );
    expect(classified.kind).toBe('rate_limit');
    expect(classified.retryable).toBe(true);
  });

  it('does not retry a context overflow', () => {
    const classified = classifyModelError(
      providerError('This model has a maximum context length of 32000 tokens', { status: 400 }),
    );
    expect(classified.kind).toBe('context_overflow');
    expect(classified.retryable).toBe(false);
    expect(classified.message).toContain('too long for this model');
  });

  it('recognises the provider error code for context overflow', () => {
    const classified = classifyModelError(
      providerError('Bad request', { status: 400, code: 'context_length_exceeded' }),
    );
    expect(classified.kind).toBe('context_overflow');
  });

  it('does not retry an unknown model id', () => {
    const classified = classifyModelError(
      providerError('The model gpt-9 does not exist', { status: 404 }),
    );
    expect(classified.kind).toBe('model_not_found');
    expect(classified.retryable).toBe(false);
  });

  it('retries a dropped connection', () => {
    const classified = classifyModelError(new Error('read ECONNRESET'));
    expect(classified.kind).toBe('network');
    expect(classified.retryable).toBe(true);
    expect(classified.message).toContain('Could not reach the model provider');
  });

  it('retries a server error and an overloaded provider', () => {
    expect(classifyModelError(providerError('bad gateway', { status: 503 })).kind).toBe('server');
    expect(classifyModelError(providerError('overloaded', { status: 529 })).kind).toBe(
      'overloaded',
    );
    expect(classifyModelError(providerError('overloaded', { status: 529 })).retryable).toBe(true);
  });

  it('treats an abort as a stop, not a retry', () => {
    const classified = classifyModelError(providerError('aborted', { name: 'AbortError' }));
    expect(classified.kind).toBe('aborted');
    expect(classified.retryable).toBe(false);
  });

  it('keeps an unrecognised message for the operator', () => {
    expect(friendlyError(new Error('something odd happened'))).toBe('something odd happened');
  });
});

describe('retryDelayMs', () => {
  it('backs off exponentially', () => {
    expect(retryDelayMs(1, undefined, () => 0)).toBe(500);
    expect(retryDelayMs(2, undefined, () => 0)).toBe(1000);
    expect(retryDelayMs(3, undefined, () => 0)).toBe(2000);
  });

  it('adds at most a quarter step of jitter', () => {
    expect(retryDelayMs(1, undefined, () => 1)).toBe(625);
    expect(retryDelayMs(2, undefined, () => 1)).toBe(1250);
  });

  it('caps a very large backoff', () => {
    expect(retryDelayMs(20, undefined, () => 0)).toBe(MAX_RETRY_DELAY_MS);
  });

  it('lets Retry-After win', () => {
    expect(retryDelayMs(1, 4000, () => 1)).toBe(4000);
    expect(retryDelayMs(1, 10 * 60_000, () => 0)).toBe(MAX_RETRY_DELAY_MS);
  });
});
