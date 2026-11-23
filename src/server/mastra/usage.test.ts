import { describe, expect, it } from 'vitest';
import { newerUsage, readUsage } from './agent';

describe('readUsage', () => {
  it('reads usage from a finish chunk', () => {
    const usage = readUsage({
      type: 'finish',
      payload: { output: { usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 } } },
    });
    expect(usage).toEqual({ inputTokens: 120, outputTokens: 30, totalTokens: 150 });
  });

  it('prefers cumulative totalUsage on step-finish', () => {
    const usage = readUsage({
      type: 'step-finish',
      payload: {
        totalUsage: { inputTokens: 900, outputTokens: 100, totalTokens: 1000 },
        output: { usage: { inputTokens: 90, outputTokens: 10, totalTokens: 100 } },
      },
    });
    expect(usage?.totalTokens).toBe(1000);
  });

  it('fills a missing total from the parts and keeps cache/reasoning counts', () => {
    const usage = readUsage({
      type: 'finish',
      payload: {
        output: {
          usage: {
            inputTokens: 40,
            outputTokens: 2,
            totalTokens: undefined,
            cachedInputTokens: 12,
            reasoningTokens: 7,
          },
        },
      },
    });
    expect(usage).toEqual({
      inputTokens: 40,
      outputTokens: 2,
      totalTokens: 42,
      cachedInputTokens: 12,
      reasoningTokens: 7,
    });
  });

  it('ignores chunks without a usage record', () => {
    expect(readUsage({ type: 'text-delta', payload: { text: 'hi' } })).toBeNull();
    expect(readUsage({ type: 'finish', payload: {} })).toBeNull();
    expect(readUsage(null)).toBeNull();
  });

  it('ignores negative or non-numeric token counts', () => {
    expect(
      readUsage({ type: 'finish', payload: { output: { usage: { inputTokens: -1 } } } }),
    ).toBeNull();
  });
});

describe('newerUsage', () => {
  it('keeps the larger cumulative total', () => {
    const first = { inputTokens: 100, outputTokens: 20, totalTokens: 120 };
    const second = { inputTokens: 300, outputTokens: 40, totalTokens: 340 };
    expect(newerUsage(first, second)).toBe(second);
    expect(newerUsage(second, first)).toBe(second);
  });

  it('never clears a known usage with a missing one', () => {
    const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
    expect(newerUsage(usage, null)).toBe(usage);
  });
});
