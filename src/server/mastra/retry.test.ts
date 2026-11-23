import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_ATTEMPTS, streamWithRetry, type StreamRetryInfo } from './retry';

function httpError(status: number): Error {
  const error = new Error(`provider returned ${status}`);
  Object.assign(error, { status });
  return error;
}

async function* chunks(...values: string[]): AsyncGenerator<string> {
  for (const value of values) yield value;
}

async function collect(stream: AsyncGenerator<string>): Promise<string[]> {
  const seen: string[] = [];
  for await (const value of stream) seen.push(value);
  return seen;
}

describe('streamWithRetry', () => {
  it('retries a retryable failure before any output and returns the stream', async () => {
    const sleeps: number[] = [];
    const retries: StreamRetryInfo[] = [];
    let attempts = 0;

    const stream = streamWithRetry({
      maxAttempts: 3,
      random: () => 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      onRetry: (info) => retries.push(info),
      open: async (attempt) => {
        attempts = attempt;
        if (attempt < 3) throw httpError(503);
        return chunks('a', 'b');
      },
    });

    await expect(collect(stream)).resolves.toEqual(['a', 'b']);
    expect(attempts).toBe(3);
    expect(sleeps).toEqual([500, 1000]);
    expect(retries.map((info) => info.kind)).toEqual(['server', 'server']);
  });

  it('does not retry once output was emitted, so text and tool calls are not repeated', async () => {
    let opens = 0;
    const stream = streamWithRetry({
      random: () => 0,
      sleep: async () => {},
      open: async () => {
        opens += 1;
        return (async function* () {
          yield 'partial';
          throw httpError(429);
        })();
      },
    });

    await expect(collect(stream)).rejects.toThrow('429');
    expect(opens).toBe(1);
  });

  it('does not retry a non-retryable failure', async () => {
    let opens = 0;
    let sleeps = 0;
    const stream = streamWithRetry<string>({
      sleep: async () => {
        sleeps += 1;
      },
      open: async () => {
        opens += 1;
        throw httpError(401);
      },
    });

    await expect(collect(stream)).rejects.toThrow('401');
    expect(opens).toBe(1);
    expect(sleeps).toBe(0);
  });

  it('gives up after the attempt limit and throws the last error', async () => {
    let opens = 0;
    const stream = streamWithRetry<string>({
      maxAttempts: 2,
      sleep: async () => {},
      open: async () => {
        opens += 1;
        throw httpError(502);
      },
    });

    await expect(collect(stream)).rejects.toThrow('502');
    expect(opens).toBe(2);
  });

  it('stops when the run is aborted during backoff', async () => {
    const controller = new AbortController();
    const stream = streamWithRetry<string>({
      signal: controller.signal,
      sleep: async () => {
        controller.abort();
      },
      open: async () => {
        throw httpError(503);
      },
    });

    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const value of stream) seen.push(value);
      })(),
    ).rejects.toThrow('stopped');
    expect(seen).toEqual([]);
  });

  it('does not call the provider when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let opens = 0;
    const stream = streamWithRetry({
      signal: controller.signal,
      open: async () => {
        opens += 1;
        return chunks('never');
      },
    });

    await expect(collect(stream)).rejects.toThrow('stopped');
    expect(opens).toBe(0);
  });

  it('defaults to three attempts', () => {
    expect(DEFAULT_MAX_ATTEMPTS).toBe(3);
  });
});
