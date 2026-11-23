import { z } from 'zod';
import { BOT_TOOLS, type Autonomy } from '@/lib/types';
import { decryptSecret } from '../secrets';
import { getSetting } from '../store';

export interface DraftProfile {
  name: string;
  role: string;
  instructions: string;
  autonomy: Autonomy;
  tools: string[];
  skills: Array<{ name: string; description: string; instructions: string; tools: string[] }>;
}

const draftSchema = z.object({
  name: z.string().min(1).max(60),
  role: z.string().min(1).max(400),
  instructions: z.string().max(8000).default(''),
  autonomy: z.enum(['read_only', 'approve', 'auto']).default('approve'),
  tools: z.array(z.enum(BOT_TOOLS)).max(20).default([...BOT_TOOLS]),
  skills: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        description: z.string().max(300).default(''),
        instructions: z.string().max(3000).default(''),
        tools: z.array(z.string()).max(12).default([]),
      }),
    )
    .max(6)
    .default([]),
});

interface ModelTarget {
  url: string;
  model: string;
  apiKey: string;
}

function modelTarget(): ModelTarget | null {
  const nearaiKey = decryptSecret(getSetting('nearai_api_key') ?? '') || process.env.NEARAI_API_KEY;
  if (nearaiKey) {
    const raw = getSetting('nearai_model') || process.env.NEAR_AI_MODEL || 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017';
    return {
      url: (process.env.NEAR_AI_BASE_URL || 'https://cloud-api.near.ai/v1').replace(/\/$/, ''),
      model: raw.replace(/^nearai\//, ''),
      apiKey: nearaiKey,
    };
  }
  const openaiKey = decryptSecret(getSetting('openai_api_key') ?? '') || process.env.OPENAI_API_KEY;
  if (openaiKey) {
    return {
      url: (getSetting('openai_base_url') || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
      model: (getSetting('openai_model') || process.env.OPENAI_MODEL || 'gpt-4.1-mini').replace(/^openai\//, ''),
      apiKey: openaiKey,
    };
  }
  return null;
}

function titleFrom(description: string): string {
  const words = description
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => !['a', 'an', 'the'].includes(word.toLowerCase()))
    .filter(Boolean)
    .slice(0, 2);
  if (words.length === 0) return 'New agent';
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
    .slice(0, 40);
}

function heuristic(description: string): DraftProfile {
  const name = titleFrom(description);
  const lower = description.toLowerCase();
  const tools = new Set<string>([...BOT_TOOLS]);
  if (/read|research|review|analyse|analyze/.test(lower)) {
    tools.delete('write_file');
    tools.delete('edit_file');
    tools.delete('run_command');
  }
  return {
    name,
    role: description.slice(0, 400),
    instructions: `You are ${name}.\n\n${description.trim()}\n\nWork in small steps. Inspect before acting. Keep the task board current. Report what actually happened, not what you hoped would happen.`,
    autonomy: /auto|unattended|fully/.test(lower) ? 'auto' : 'approve',
    tools: Array.from(tools),
    skills: [],
  };
}

const SYSTEM = `You design a single AI teammate profile. Return JSON only, with this shape:
{
  "name": string (1-60 chars, a short personal name),
  "role": string (one or two sentences),
  "instructions": string (markdown, 120-900 chars, specific working habits),
  "autonomy": "read_only" | "approve" | "auto",
  "tools": string[] (subset of: ${BOT_TOOLS.join(', ')}),
  "skills": [{ "name": string, "description": string, "instructions": string, "tools": string[] }]
}
Rules: choose only tools the role needs; read-only research roles should omit write_file, edit_file and run_command. Add at most two skills. Be concrete. Do not invent credentials, URLs or facts.`;

export async function draftAgent(description: string): Promise<{ draft: DraftProfile; source: 'model' | 'heuristic' }> {
  let target: ModelTarget | null = null;
  try {
    target = modelTarget();
  } catch {
    target = null;
  }
  if (!target) return { draft: heuristic(description), source: 'heuristic' };

  try {
    const response = await fetch(`${target.url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${target.apiKey}`,
      },
      body: JSON.stringify({
        model: target.model,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: description },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) return { draft: heuristic(description), source: 'heuristic' };
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) return { draft: heuristic(description), source: 'heuristic' };
    const cleaned = content
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    const parsed = draftSchema.parse(JSON.parse(cleaned));
    return { draft: parsed, source: 'model' };
  } catch {
    return { draft: heuristic(description), source: 'heuristic' };
  }
}
