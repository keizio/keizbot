import type { Bot, ProviderKind } from './types';

export interface ProviderOption {
  value: ProviderKind;
  label: string;
  hint: string;
  /** Default model id for this provider. */
  model: string;
}

export const PROVIDER_OPTIONS: ProviderOption[] = [
  {
    value: 'nearai',
    label: 'NEAR AI',
    hint: 'TEE-backed',
    model: 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
  },
  { value: 'openai', label: 'OpenAI', hint: 'API key', model: 'gpt-4.1-mini' },
  { value: 'custom', label: 'Custom', hint: 'Ollama, vLLM…', model: 'model' },
  { value: 'local', label: 'Offline', hint: 'no key needed', model: 'keizbot-offline' },
];

export function providerLabel(provider: ProviderKind): string {
  return PROVIDER_OPTIONS.find((option) => option.value === provider)?.label ?? provider;
}

/** Short model name for a chip: drop the provider prefix Mastra needs. */
export function shortModel(bot: Pick<Bot, 'provider' | 'model'>): string {
  if (bot.provider === 'local') return 'offline';
  return bot.model.replace(/^[^/]+\//, '');
}

/**
 * The model id to use after the operator picks a different provider.
 *
 * A default is only substituted when the current id is empty or is itself one
 * of the known defaults. A hand-typed id is preserved, because switching
 * provider to test the same model on another endpoint is a real workflow.
 */
export function nextModelFor(currentModel: string, next: ProviderKind): string | null {
  const option = PROVIDER_OPTIONS.find((item) => item.value === next);
  if (!option) return null;
  const trimmed = currentModel.trim();
  if (!trimmed) return option.model;
  const isDefault = PROVIDER_OPTIONS.some((item) => item.model === trimmed);
  return isDefault ? option.model : null;
}

/** Whether the switcher has anything to save. */
export function isModelDirty(
  bot: Pick<Bot, 'provider' | 'model' | 'baseUrl'>,
  draft: { provider: ProviderKind; model: string; baseUrl: string },
): boolean {
  if (draft.provider !== bot.provider) return true;
  if (draft.model.trim() !== bot.model) return true;
  // Base URL is only meaningful for endpoints the operator can point elsewhere.
  if (draft.provider !== 'nearai' && draft.baseUrl.trim() !== (bot.baseUrl ?? '')) return true;
  return false;
}
