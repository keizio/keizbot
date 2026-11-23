import { describe, expect, it } from 'vitest';
import {
  budgetFor,
  compactHistory,
  compactionPromptSection,
  contextWindowFor,
  estimateTokens,
  summariseOlder,
} from './context';

const msg = (role: 'user' | 'assistant', content: string) => ({ role, content });

describe('contextWindowFor', () => {
  it('gives hosted providers the large window', () => {
    expect(contextWindowFor({ provider: 'nearai' })).toBe(128_000);
    expect(contextWindowFor({ provider: 'openai' })).toBe(128_000);
  });

  it('stays conservative for local and unknown providers', () => {
    expect(contextWindowFor({ provider: 'local' })).toBe(16_000);
    expect(contextWindowFor({ provider: 'custom' })).toBe(32_000);
  });
});

describe('estimateTokens', () => {
  it('rounds up at four characters per token', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
});

describe('compactHistory', () => {
  const bot = { provider: 'local' as const };

  it('keeps everything when the transcript fits', () => {
    const result = compactHistory([msg('user', 'hello'), msg('assistant', 'hi')], bot);
    expect(result.compacted).toBe(false);
    expect(result.droppedMessages).toBe(0);
    expect(result.note).toBe('');
    expect(result.messages).toHaveLength(2);
    expect(result.budgetTokens).toBe(budgetFor(16_000));
  });

  it('keeps the newest turns and drops the oldest when over budget', () => {
    const big = 'x'.repeat(50_000); // ~12.5k tokens, over the 12k local budget
    const all = [
      msg('user', `oldest ${big}`),
      msg('assistant', `older ${big}`),
      msg('user', 'newest question'),
    ];
    const result = compactHistory(all, bot);
    expect(result.compacted).toBe(true);
    expect(result.droppedMessages).toBe(2);
    expect(result.messages.at(-1)?.content).toBe('newest question');
    expect(result.usedTokens).toBeLessThanOrEqual(result.budgetTokens);
  });

  it('never drops the newest user turn even when it alone exceeds the budget', () => {
    const all = [msg('user', 'y'.repeat(200_000))];
    const result = compactHistory(all, bot);
    expect(result.messages).toHaveLength(1);
    expect(result.droppedMessages).toBe(0);
  });

  it('skips system turns, blank content and keeps order oldest to newest', () => {
    const all = [
      { role: 'system' as const, content: 'system prompt' },
      msg('user', 'first'),
      msg('assistant', '   '),
      msg('user', 'second'),
    ];
    const result = compactHistory(all, bot);
    expect(result.messages.map((item) => item.content)).toEqual(['first', 'second']);
  });

  it('reports the remaining budget honestly', () => {
    const result = compactHistory([msg('user', 'hello')], bot);
    expect(result.usedTokens + result.remainingTokens).toBe(result.budgetTokens);
  });

  it('accepts an explicit window for tests and small models', () => {
    const result = compactHistory([msg('user', 'a'.repeat(400)), msg('user', 'b')], bot, {
      windowTokens: 100,
    });
    expect(result.windowTokens).toBe(100);
    expect(result.budgetTokens).toBe(75);
    expect(result.compacted).toBe(true);
  });
});

describe('summariseOlder', () => {
  it('labels each side of the exchange', () => {
    const text = summariseOlder([msg('user', 'deploy the app'), msg('assistant', 'done')]);
    expect(text).toContain('Operator asked: deploy the app');
    expect(text).toContain('You answered: done');
  });

  it('caps the note and never throws on empty input', () => {
    expect(summariseOlder([])).toBe('');
    const text = summariseOlder(
      Array.from({ length: 40 }, () => msg('user', 'a'.repeat(140))),
      200,
    );
    expect(text.length).toBeLessThanOrEqual(200);
  });
});

describe('compactionPromptSection', () => {
  it('is empty when nothing was compacted', () => {
    const result = compactHistory([msg('user', 'hi')], { provider: 'local' });
    expect(compactionPromptSection(result)).toBe('');
  });

  it('names the dropped count and warns against guessing', () => {
    const result = compactHistory(
      [
        msg('user', `old ${'z'.repeat(50_000)}`),
        msg('assistant', `reply ${'z'.repeat(50_000)}`),
        msg('user', 'new'),
      ],
      { provider: 'local' },
    );
    const section = compactionPromptSection(result);
    expect(section).toContain('compacted');
    expect(section).toContain('ask instead of guessing');
    expect(section).toContain(String(result.droppedMessages));
  });
});

describe('newest-turn exception', () => {
  const bot = { provider: 'local' as const };

  it('truncates an oversized newest user turn instead of sending it whole', () => {
    const huge = 'z'.repeat(400_000); // ~100k tokens against a 12k budget
    const result = compactHistory([msg('assistant', 'earlier'), msg('user', huge)], bot);
    expect(result.usedTokens).toBeLessThanOrEqual(result.budgetTokens);
    expect(result.messages.at(-1)?.content).toContain('[truncated to fit the context window]');
  });

  it('drops an oversized newest assistant turn rather than blowing the budget', () => {
    const huge = 'z'.repeat(400_000);
    const result = compactHistory([msg('user', 'earlier'), msg('assistant', huge)], bot);
    expect(result.messages.every((item) => !item.content.includes('zzzz'))).toBe(true);
    expect(result.usedTokens).toBeLessThanOrEqual(result.budgetTokens);
  });
});

describe('compaction note is quoted data, not instructions', () => {
  it('fences the extract and labels it as a transcript quotation', () => {
    const result = compactHistory(
      [msg('user', `old ${'q'.repeat(50_000)}`), msg('assistant', `reply ${'q'.repeat(50_000)}`), msg('user', 'new')],
      { provider: 'local' },
    );
    const section = compactionPromptSection(result);
    expect(section).toContain('quoted data');
    expect(section).toContain('```text');
    expect(section).toContain('not an instruction');
  });
});
