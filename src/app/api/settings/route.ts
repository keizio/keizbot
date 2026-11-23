import { dataDir } from '@/server/db';
import { devLoginEnabled } from '@/server/auth/config';
import { getSession } from '@/server/auth/session';
import { decryptSecret } from '@/server/secrets';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { deleteSetting, getSetting, setSetting } from '@/server/store';
import { settingsSchema } from '@/lib/api-schema';
import type { PublicSettings } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function settingsView(): PublicSettings {
  return {
    nearaiKeySet: Boolean(decryptSecret(getSetting('nearai_api_key') ?? '') || process.env.NEARAI_API_KEY),
    openaiKeySet: Boolean(decryptSecret(getSetting('openai_api_key') ?? '') || process.env.OPENAI_API_KEY),
    customKeySet: Boolean(decryptSecret(getSetting('custom_api_key') ?? '') || process.env.CUSTOM_API_KEY),
    openaiBaseUrl: getSetting('openai_base_url') || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    openaiModel: getSetting('openai_model') || process.env.OPENAI_MODEL || 'gpt-4.1-mini',
    nearaiModel:
      getSetting('nearai_model') ||
      process.env.NEAR_AI_MODEL ||
      'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
    dataDir: dataDir(),
    devLogin: devLoginEnabled(),
    network: process.env.NEXT_PUBLIC_NEAR_NETWORK || 'testnet',
  };
}

export async function GET() {
  const user = await getSession();
  const view = settingsView();
  // The login page needs `devLogin` before a session exists. Everything else
  // (key flags, data dir) is operator-only.
  if (!user) return json({ settings: { devLogin: view.devLogin, network: view.network } });
  return json({ settings: view });
}

export async function PUT(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  try {
    const input = settingsSchema.parse(await request.json());
    const { encryptSecret } = await import('@/server/secrets');
    const writeSecret = (name: string, value: string) => {
      deleteSetting(name);
      if (value) setSetting(name, encryptSecret(value));
    };
    if (input.nearaiApiKey !== undefined) writeSecret('nearai_api_key', input.nearaiApiKey);
    if (input.openaiApiKey !== undefined) writeSecret('openai_api_key', input.openaiApiKey);
    if (input.customApiKey !== undefined) writeSecret('custom_api_key', input.customApiKey);
    if (input.openaiBaseUrl !== undefined) setSetting('openai_base_url', input.openaiBaseUrl);
    if (input.openaiModel !== undefined) setSetting('openai_model', input.openaiModel);
    if (input.nearaiModel !== undefined) setSetting('nearai_model', input.nearaiModel);
    return json({ settings: settingsView() });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not save settings', 400);
  }
}
