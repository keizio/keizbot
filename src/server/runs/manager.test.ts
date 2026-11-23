import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Bot } from '@/lib/types';
import {
  clearQueue,
  clearQueueScope,
  createApproval,
  createBot,
  createRun,
  createTeam,
  finishRun,
  getRun,
  markInterruptedRuns,
  recordRunUsage,
  reorderQueue,
} from '../store';
import { listMessages, listQueue, listTeamQueue } from '../store';
import { listRunEvents } from './events';
import { RunBusyError, getRunManager, resetRunManagerForTests } from './manager';

let bot: Bot;

beforeAll(async () => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-runs-'));
  const { resetDb } = await import('../db');
  resetDb();
  resetRunManagerForTests();
  bot = createBot({
    name: 'Runner',
    role: 'test bot',
    avatarSeed: 'runner-test',
    provider: 'local',
    autonomy: 'auto',
  });
});

async function waitFor<T>(fn: () => T | null | undefined, timeout = 6000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('timed out');
}

describe('background run manager', () => {
  it('finishes a run with no subscriber and replays its events', async () => {
    const manager = getRunManager();
    const result = manager.startRun(bot, 'list files');
    expect(result.kind).toBe('started');
    if (result.kind !== 'started') return;

    const run = await waitFor(() => {
      const current = getRun(result.runId);
      return current && current.status === 'done' ? current : null;
    });
    expect(run.summary.length).toBeGreaterThan(0);

    const messages = listMessages(bot.id);
    expect(messages.some((message) => message.role === 'assistant')).toBe(true);

    const events = listRunEvents(result.runId, 0);
    expect(events[0]?.event.type).toBe('meta');
    expect(events.at(-1)?.event.type).toBe('done');
    expect(events.map((event) => event.seq)).toEqual(
      [...events.map((event) => event.seq)].sort((a, b) => a - b),
    );
    const after = listRunEvents(result.runId, events[2].seq);
    expect(after.every((event) => event.seq > events[2].seq)).toBe(true);
  });

  it('queues a follow-up and drains it after the first run finishes', async () => {
    const manager = getRunManager();
    const first = manager.startRun(bot, 'list files');
    const second = manager.startRun(bot, 'show tasks');
    expect(first.kind).toBe('started');
    expect(second.kind).toBe('queued');
    if (first.kind !== 'started') return;

    await waitFor(() => {
      const run = getRun(first.runId);
      return run?.status === 'done' && listQueue(bot.id).length === 0 && manager.getActiveRunForBot(bot.id) === null;
    });

    const messages = listMessages(bot.id);
    expect(messages.filter((message) => message.role === 'user').length).toBeGreaterThanOrEqual(3);
    expect(messages.filter((message) => message.role === 'assistant').length).toBeGreaterThanOrEqual(3);
  });

  it('holds new sends while the queue is paused and drains on resume', async () => {
    const manager = getRunManager();
    manager.setQueuePaused(bot.id, true);
    try {
      const result = manager.startRun(bot, 'held while paused');
      expect(result.kind).toBe('queued');
      expect(listQueue(bot.id)).toHaveLength(1);
      expect(manager.getActiveRunForBot(bot.id)).toBeNull();
    } finally {
      manager.setQueuePaused(bot.id, false);
    }

    await waitFor(() => {
      return listQueue(bot.id).length === 0 && manager.getActiveRunForBot(bot.id) === null;
    });
    const messages = listMessages(bot.id);
    expect(messages.some((message) => message.content === 'held while paused')).toBe(true);
  });

  it('reorders queued messages while paused', () => {
    const manager = getRunManager();
    manager.setQueuePaused(bot.id, true);
    try {
      manager.startRun(bot, 'reorder first');
      manager.startRun(bot, 'reorder second');
      const queue = listQueue(bot.id);
      expect(queue).toHaveLength(2);
      const reversed = [...queue].reverse().map((item) => item.id);
      const result = reorderQueue(bot.id, reversed);
      expect(result.map((item) => item.id)).toEqual(reversed);
      expect(listQueue(bot.id).map((item) => item.content)).toEqual([
        'reorder second',
        'reorder first',
      ]);
    } finally {
      clearQueue(bot.id);
      manager.setQueuePaused(bot.id, false);
    }
  });

  it('cancels the current run and clears its queue', async () => {
    const manager = getRunManager();
    const first = manager.startRun(bot, 'cancel this run');
    const queued = manager.startRun(bot, 'this should be cleared');
    expect(queued.kind).toBe('queued');
    if (first.kind !== 'started') return;

    expect(manager.cancelRun(first.runId, true)).toBe(true);
    const run = await waitFor(() => {
      const current = getRun(first.runId);
      return current && current.status !== 'running' ? current : null;
    });
    expect(run.status).toBe('cancelled');
    expect(listQueue(bot.id).length).toBe(0);
  });

  it('refuses a new send while an approval is still pending', async () => {
    const manager = getRunManager();
    const approving = createBot({
      name: 'Held',
      role: 'test bot',
      avatarSeed: 'held-test',
      provider: 'local',
      autonomy: 'approve',
    });
    createApproval({
      botId: approving.id,
      runId: 'run_held',
      toolName: 'write_file',
      args: { path: 'held.txt', content: 'x' },
      summary: 'Write held.txt',
    });

    // The paused run is finalized and gone from the active map, so this must be
    // caught from the pending row instead.
    expect(manager.getActiveRunForBot(approving.id)).toBeNull();
    expect(() => manager.startRun(approving, 'start a second run')).toThrow(RunBusyError);
  });

  it('marks a run interrupted by a process restart as failed', () => {
    const run = createRun(bot.id);
    markInterruptedRuns();
    expect(getRun(run.id)?.status).toBe('failed');
  });
  it('cancels a direct run without clearing a queued team message', async () => {
    const teamBot = createBot({
      name: 'Runner team',
      role: 'test bot',
      avatarSeed: 'runner-team',
      provider: 'local',
      autonomy: 'auto',
    });
    const team = createTeam({ name: 'Runner team channel', memberIds: [teamBot.id] });
    const manager = getRunManager();
    const first = manager.startRun(teamBot, 'direct active');
    const queued = manager.startRun(teamBot, 'team queued', 'team', team.id);
    expect(first.kind).toBe('started');
    expect(queued.kind).toBe('queued');
    if (first.kind !== 'started') return;

    expect(manager.cancelRun(first.runId, true)).toBe(true);
    await waitFor(() => manager.getActiveRunForBot(teamBot.id) === null);
    expect(listTeamQueue(team.id)).toHaveLength(1);
    clearQueueScope(teamBot.id, team.id);
  });  it('records provider, model and token usage on the run row', () => {
    const run = createRun(bot.id);
    recordRunUsage(run.id, {
      provider: 'nearai',
      modelId: 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
      usage: { inputTokens: 900, outputTokens: 100, totalTokens: 1000 },
    });
    finishRun(run.id, 'done', 'finished');
    const stored = getRun(run.id);
    expect(stored?.provider).toBe('nearai');
    expect(stored?.usage).toEqual({ inputTokens: 900, outputTokens: 100, totalTokens: 1000 });
    expect(stored?.status).toBe('done');
  });

  it('leaves usage null when the provider reports none', () => {
    const run = createRun(bot.id);
    recordRunUsage(run.id, { provider: 'local', modelId: 'keizbot-offline', usage: null });
    finishRun(run.id, 'done');
    expect(getRun(run.id)?.usage).toBeNull();
  });

});
