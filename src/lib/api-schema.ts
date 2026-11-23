import { z } from 'zod';
import { BOT_TOOLS } from './types';

export const providerSchema = z.enum(['nearai', 'openai', 'custom', 'local']);
export const autonomySchema = z.enum(['read_only', 'approve', 'auto']);

/**
 * A custom endpoint the operator types. Must be a plain http(s) URL with no
 * embedded credentials, so a pasted "https://user:pass@host" cannot smuggle a
 * secret into the stored config. Loopback stays allowed: that is Ollama.
 */
export const baseUrlSchema = z
  .string()
  .max(500)
  .refine((value) => {
    if (!value.trim()) return true;
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      return !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Base URL must be an http or https URL with no embedded credentials');
export const taskStatusSchema = z.enum(['pending', 'in_progress', 'blocked', 'done', 'cancelled']);
export const prioritySchema = z.enum(['low', 'normal', 'high']);

export const manualSkillInputSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(400).default(''),
  instructions: z.string().max(8000).default(''),
  tools: z.array(z.string()).max(30).default([]),
});

export const catalogSkillInputSchema = z.object({
  sourceSlug: z.string().min(1).max(120),
  mode: z.enum(['inline', 'on_demand']).default('on_demand'),
});

export const skillInputSchema = z.union([catalogSkillInputSchema, manualSkillInputSchema]);

export const createBotSchema = z.object({
  name: z.string().min(1).max(60),
  role: z.string().min(1).max(400),
  avatarSeed: z.string().min(1).max(80).optional(),
  teamId: z.string().nullable().optional(),
  instructions: z.string().max(20_000).default(''),
  provider: providerSchema.default('nearai'),
  model: z.string().max(200).default('nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017'),
  baseUrl: baseUrlSchema.default(""),
  autonomy: autonomySchema.default('approve'),
  tools: z.array(z.enum(BOT_TOOLS)).max(30).default([...BOT_TOOLS]),
  skills: z.array(skillInputSchema).max(20).default([]),
});

export const updateBotSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  role: z.string().min(1).max(400).optional(),
  avatarSeed: z.string().min(1).max(80).optional(),
  teamId: z.string().nullable().optional(),
  instructions: z.string().max(20_000).optional(),
  provider: providerSchema.optional(),
  model: z.string().max(200).optional(),
  baseUrl: baseUrlSchema.optional(),
  autonomy: autonomySchema.optional(),
  tools: z.array(z.enum(BOT_TOOLS)).max(30).optional(),
  skills: z.array(skillInputSchema).max(20).optional(),
  dailyTokenCap: z.number().int().min(0).max(100_000_000).optional(),
});

export const scheduleIntervalSchema = z.enum(['hourly', 'daily', 'weekly']);

export const createScheduleSchema = z.object({
  prompt: z.string().min(1).max(4000),
  interval: scheduleIntervalSchema,
  hour: z.number().int().min(0).max(23).default(9),
  minute: z.number().int().min(0).max(59).default(0),
  weekday: z.number().int().min(0).max(6).default(1),
  channelId: z.string().max(120).nullable().optional(),
});

export const updateScheduleSchema = z.object({
  enabled: z.boolean().optional(),
  prompt: z.string().min(1).max(4000).optional(),
  interval: scheduleIntervalSchema.optional(),
  hour: z.number().int().min(0).max(23).optional(),
  minute: z.number().int().min(0).max(59).optional(),
  weekday: z.number().int().min(0).max(6).optional(),
});

export const attachmentRefSchema = z.object({
  name: z.string().min(1).max(200),
  // The server re-reads the size from disk; this field is display only.
  size: z.number().int().nonnegative().default(0),
  path: z.string().min(1).max(400),
});

export const chatSchema = z.object({
  message: z.string().min(1).max(20_000),
  attachments: z.array(attachmentRefSchema).max(5).optional(),
});

export const createTaskSchema = z.object({
  title: z.string().min(1).max(200),
  detail: z.string().max(4000).default(''),
  status: taskStatusSchema.default('pending'),
  priority: prioritySchema.default('normal'),
});

export const updateTaskSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  detail: z.string().max(4000).optional(),
  status: taskStatusSchema.optional(),
  priority: prioritySchema.optional(),
});

export const terminalSchema = z.object({
  command: z.string().min(1).max(4000),
  timeoutMs: z.number().int().min(1000).max(600_000).default(120_000),
});

export const fileWriteSchema = z.object({
  path: z.string().min(1).max(1000),
  content: z.string().max(2 * 1024 * 1024),
});

export const approvalSchema = z.object({
  approved: z.boolean(),
});

export const settingsSchema = z.object({
  nearaiApiKey: z.string().max(500).optional(),
  openaiApiKey: z.string().max(500).optional(),
  customApiKey: z.string().max(500).optional(),
  openaiBaseUrl: z.string().max(500).optional(),
  openaiModel: z.string().max(200).optional(),
  nearaiModel: z.string().max(200).optional(),
});

export const walletVerifySchema = z.object({
  accountId: z.string().min(1),
  publicKey: z.string().min(1),
  signature: z.string().min(1),
  message: z.string().min(1),
  nonce: z.string().min(1),
  recipient: z.string().min(1),
});

export const passkeyCredentialSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.literal('public-key'),
  response: z.record(z.string(), z.unknown()),
  authenticatorAttachment: z.string().optional(),
});

export const passkeyRegisterOptionsSchema = z.object({
  accountId: z.string().min(1),
  nearPublicKey: z.string().min(1),
});

export const passkeyRegisterVerifySchema = z.object({
  accountId: z.string().min(1),
  nearPublicKey: z.string().min(1),
  challenge: z.string().min(1),
  credential: passkeyCredentialSchema,
  wrappedSeed: z.object({
    v: z.literal(1),
    nonce: z.string().min(1),
    ciphertext: z.string().min(1),
  }),
  proof: walletVerifySchema,
});

export const passkeyLoginVerifySchema = z.object({
  challenge: z.string().min(1),
  credential: passkeyCredentialSchema,
});
