import { Agent } from '@mastra/core/agent';
import type { ChatEvent, Team, TokenUsage, ToolCallView } from '@/lib/types';
import type { Bot } from '@/lib/types';
import { createBotTools } from '../tools';
import { buildSystemPrompt } from './prompt';
import { resolveModel } from './model';

export interface BuiltAgent {
  agent: Agent | null;
  local: boolean;
  reason: string;
  providerLabel: string;
  modelId: string;
}

export interface AgentRunOptions {
  signal?: AbortSignal;
  /** Prompt section describing turns the token budget dropped. */
  contextNote?: string;
  /** Channel this team run is working in; empty for a direct chat. */
  channelId?: string | null;
  channelName?: string;
  onCommandOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
}

export function buildAgent(
  bot: Bot,
  runId: string,
  workspace: string,
  publish?: (event: ChatEvent) => void,
  team?: Team | null,
  handoffDepth = 0,
  handoffState?: { count: number },
  options: AgentRunOptions = {},
): BuiltAgent {
  const model = resolveModel(bot);
  if (model.local || !model.config) {
    return {
      agent: null,
      local: true,
      reason: model.reason,
      providerLabel: 'offline',
      modelId: model.modelId,
    };
  }
  const agent = new Agent({
    id: `bot-${bot.id}`,
    name: bot.name,
    instructions: buildSystemPrompt(bot, workspace, team, options.contextNote, options.channelName),
    model: model.config,
    tools: createBotTools({
      bot,
      runId,
      publish,
      teamId: team?.id,
      channelId: options.channelId,
      handoffDepth,
      handoffState,
      commandSignal: options.signal,
      onCommandOutput: options.onCommandOutput,
    }),
  });
  return {
    agent,
    local: false,
    reason: '',
    providerLabel: model.providerLabel,
    modelId: model.modelId,
  };
}

interface ChunkLike {
  type?: string;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
}

function parseArgs(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as Record<string, unknown>;
    } catch {
      return { value };
    }
  }
  return (value as Record<string, unknown>) ?? {};
}

/** Normalize Mastra 1.x stream chunks. Field names have moved between minors. */
export function mapChunk(chunk: unknown): ChatEvent | null {
  if (!chunk || typeof chunk !== 'object') return null;
  const record = chunk as ChunkLike;
  const payload = (record.payload ?? {}) as Record<string, unknown>;
  const type = record.type;

  if (type === 'text-delta') {
    const delta = payload.text ?? payload.delta ?? record.text ?? record.delta;
    return typeof delta === 'string' && delta.length > 0 ? { type: 'text', delta } : null;
  }

  if (type === 'tool-call') {
    const name = payload.toolName ?? payload.name ?? record.toolName;
    if (typeof name !== 'string' || !name) return null;
    const rawId = payload.toolCallId ?? record.toolCallId;
    return {
      type: 'tool',
      phase: 'call',
      call: {
        id: typeof rawId === 'string' ? rawId : crypto.randomUUID(),
        name,
        args: parseArgs(payload.args ?? payload.input ?? payload.toolInput ?? record.args),
        status: 'running',
      },
    };
  }

  if (type === 'tool-result') {
    const name = payload.toolName ?? payload.name ?? record.toolName;
    if (typeof name !== 'string' || !name) return null;
    const rawId = payload.toolCallId ?? record.toolCallId;
    return {
      type: 'tool',
      phase: 'result',
      call: {
        id: typeof rawId === 'string' ? rawId : crypto.randomUUID(),
        name,
        args: {},
        result: payload.result ?? payload.output ?? record.result ?? null,
        status: 'done',
      },
    };
  }

  if (type === 'error') {
    const error = (payload.error ?? record.error ?? {}) as Record<string, unknown>;
    return {
      type: 'error',
      message: String(error.message ?? payload.message ?? record.message ?? 'Agent error'),
    };
  }

  return null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function tokenCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

function parseUsage(raw: unknown): TokenUsage | null {
  const record = recordOf(raw);
  if (!record) return null;
  const input = tokenCount(record.inputTokens);
  const output = tokenCount(record.outputTokens);
  const total = tokenCount(record.totalTokens);
  if (input === null && output === null && total === null) return null;
  const cached = tokenCount(record.cachedInputTokens);
  const reasoning = tokenCount(record.reasoningTokens);
  return {
    inputTokens: input ?? 0,
    outputTokens: output ?? 0,
    totalTokens: total ?? (input ?? 0) + (output ?? 0),
    ...(cached !== null ? { cachedInputTokens: cached } : {}),
    ...(reasoning !== null ? { reasoningTokens: reasoning } : {}),
  };
}

/**
 * Reads token counts from a Mastra finish chunk (Mastra 1.81). Step-finish
 * carries `totalUsage`; finish carries the usage of the final step.
 */
export function readUsage(chunk: unknown): TokenUsage | null {
  const record = recordOf(chunk);
  if (!record) return null;
  const payload = recordOf(record.payload) ?? {};
  if (record.type === 'finish') {
    return parseUsage(recordOf(payload.output)?.usage ?? payload.usage);
  }
  if (record.type === 'step-finish') {
    return parseUsage(payload.totalUsage ?? recordOf(payload.output)?.usage ?? payload.usage);
  }
  return null;
}

/** A later cumulative total wins; a provider that omits usage never clears it. */
export function newerUsage(current: TokenUsage | null, next: TokenUsage | null): TokenUsage | null {
  if (!next) return current;
  if (!current) return next;
  return next.totalTokens >= current.totalTokens ? next : current;
}

export function mergeToolCall(
  calls: ToolCallView[],
  event: Extract<ChatEvent, { type: 'tool' }>,
): void {
  const incoming = event.call;
  if (event.phase === 'call') {
    calls.push({ ...incoming, status: incoming.status ?? 'running' });
    return;
  }
  const target = [...calls]
    .reverse()
    .find(
      (call) =>
        call.id === incoming.id ||
        (call.name === incoming.name &&
          (call.status === 'running' || call.status === 'pending_approval')),
    );
  const result = incoming.result as { requiresApproval?: boolean; approvalId?: string } | undefined;
  if (target) {
    target.result = incoming.result;
    if (result?.requiresApproval && result.approvalId) {
      target.status = 'pending_approval';
      target.approvalId = result.approvalId;
    } else {
      target.status = 'done';
    }
    if (incoming.args && Object.keys(incoming.args).length > 0) target.args = incoming.args;
  } else {
    calls.push({
      ...incoming,
      status: result?.requiresApproval ? 'pending_approval' : 'done',
      ...(result?.requiresApproval && result.approvalId ? { approvalId: result.approvalId } : {}),
    });
  }
}
