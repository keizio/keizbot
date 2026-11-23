import type { Bot } from '@/lib/types';
import { decryptSecret } from '../secrets';
import { getSetting } from '../store';

export interface ResolvedModel {
  local: boolean;
  reason: string;
  providerLabel: string;
  modelId: string;
  config: { id: `${string}/${string}`; url: string; apiKey?: string } | null;
}

function settingSecret(key: string): string {
  return decryptSecret(getSetting(key) ?? '');
}

function withProvider(provider: string, model: string): `${string}/${string}` {
  const clean = model.trim();
  if (clean.startsWith(`${provider}/`)) return clean as `${string}/${string}`;
  // Mastra treats the first path segment as the provider label. For NEAR AI the
  // prefix is `nearai/` and the remainder is the actual model id.
  return `${provider}/${clean}` as `${string}/${string}`;
}

export function resolveModel(bot: Bot): ResolvedModel {
  if (bot.provider === 'local') {
    return {
      local: true,
      reason: 'This bot is set to the offline demo provider.',
      providerLabel: 'local',
      modelId: 'keizbot-offline',
      config: null,
    };
  }

  if (bot.provider === 'nearai') {
    const apiKey = settingSecret('nearai_api_key') || process.env.NEARAI_API_KEY || '';
    // Never read bot.baseUrl here. It survives a provider switch, and sending the
    // NEAR AI key to a leftover custom endpoint is key exfiltration.
    const url = (process.env.NEAR_AI_BASE_URL || 'https://cloud-api.near.ai/v1').replace(/\/$/, '');
    const modelId = withProvider('nearai', bot.model || process.env.NEAR_AI_MODEL || 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017');
    if (!apiKey) {
      return {
        local: true,
        reason: 'No NEAR AI key is configured. Add one in Settings or set NEARAI_API_KEY in .env.',
        providerLabel: 'nearai',
        modelId,
        config: null,
      };
    }
    return {
      local: false,
      reason: '',
      providerLabel: 'nearai',
      modelId,
      config: { id: modelId, url, apiKey },
    };
  }

  if (bot.provider === 'openai') {
    const apiKey = settingSecret('openai_api_key') || process.env.OPENAI_API_KEY || '';
    const url = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    const modelId = withProvider('openai', bot.model || process.env.OPENAI_MODEL || 'gpt-4.1-mini');
    if (!apiKey) {
      return {
        local: true,
        reason: 'No OpenAI key is configured. Add one in Settings or set OPENAI_API_KEY in .env.',
        providerLabel: 'openai',
        modelId,
        config: null,
      };
    }
    return { local: false, reason: '', providerLabel: 'openai', modelId, config: { id: modelId, url, apiKey } };
  }

  // A custom endpoint gets a key only when the operator set one for custom
  // endpoints. Falling back to OPENAI_API_KEY silently hands that credential to
  // a third-party host; send no key instead.
  const apiKey = settingSecret('custom_api_key') || process.env.CUSTOM_API_KEY || '';
  const url = (bot.baseUrl || '').replace(/\/$/, '');
  const modelId = withProvider('custom', bot.model || 'model');
  if (!url) {
    return {
      local: true,
      reason: 'This bot uses a custom provider but no base URL is set.',
      providerLabel: 'custom',
      modelId,
      config: null,
    };
  }
  // Local OpenAI-compatible servers (Ollama, vLLM) often have no key. Only the
  // hosted providers require one.
  return {
    local: false,
    reason: '',
    providerLabel: 'custom',
    modelId,
    config: { id: modelId, url, ...(apiKey ? { apiKey } : {}) },
  };
}
