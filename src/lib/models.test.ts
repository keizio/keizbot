import { describe, expect, it } from 'vitest';
import { PROVIDER_OPTIONS, isModelDirty, nextModelFor, providerLabel, shortModel } from './models';

describe('shortModel', () => {
  it('drops the provider prefix Mastra needs', () => {
    expect(shortModel({ provider: 'openai', model: 'openai/gpt-4.1-mini' })).toBe('gpt-4.1-mini');
  });

  it('reports offline regardless of the stored model id', () => {
    expect(shortModel({ provider: 'local', model: 'anything' })).toBe('offline');
  });

  it('keeps a bare model id intact', () => {
    expect(shortModel({ provider: 'openai', model: 'gpt-4.1-mini' })).toBe('gpt-4.1-mini');
  });
});

describe('providerLabel', () => {
  it('maps every provider to a display name', () => {
    for (const option of PROVIDER_OPTIONS) {
      expect(providerLabel(option.value)).toBe(option.label);
    }
  });
});

describe('nextModelFor', () => {
  it('substitutes the default when the field is empty', () => {
    expect(nextModelFor('', 'openai')).toBe('gpt-4.1-mini');
  });

  it('substitutes when the current id is a known default', () => {
    expect(nextModelFor('gpt-4.1-mini', 'local')).toBe('keizbot-offline');
    expect(nextModelFor('gpt-4.1-mini', 'openai')).toBe('gpt-4.1-mini');
  });

  it('preserves a hand-typed model id', () => {
    expect(nextModelFor('ollama/qwen3:8b', 'custom')).toBeNull();
  });

  it('ignores whitespace around a default', () => {
    expect(nextModelFor('  gpt-4.1-mini  ', 'custom')).toBe('model');
  });
});

describe('isModelDirty', () => {
  const bot = { provider: 'openai' as const, model: 'gpt-4.1-mini', baseUrl: '' };

  it('is clean when nothing changed', () => {
    expect(isModelDirty(bot, { provider: 'openai', model: bot.model, baseUrl: '' })).toBe(false);
  });

  it('is dirty on a provider change', () => {
    expect(isModelDirty(bot, { provider: 'custom', model: bot.model, baseUrl: '' })).toBe(true);
  });

  it('is dirty on a model change', () => {
    expect(isModelDirty(bot, { provider: 'openai', model: 'other-model', baseUrl: '' })).toBe(true);
  });

  it('sees base URL edits', () => {
    expect(isModelDirty(bot, { provider: 'openai', model: bot.model, baseUrl: 'http://x' })).toBe(true);
  });

  it('sees base URL edits on custom endpoints', () => {
    const custom = { provider: 'custom' as const, model: 'model', baseUrl: 'http://127.0.0.1:11434/v1' };
    expect(isModelDirty(custom, { provider: 'custom', model: 'model', baseUrl: 'http://x' })).toBe(true);
  });

  it('treats a whitespace-only model edit as no change', () => {
    expect(isModelDirty(bot, { provider: 'openai', model: ` ${bot.model} `, baseUrl: '' })).toBe(false);
  });
});
