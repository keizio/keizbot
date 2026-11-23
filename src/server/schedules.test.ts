import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bot } from '@/lib/types';

const h = vi.hoisted(() => ({
  streamFor: ((_botId: string) => {
    async function* defaultStream() {
      yield { type: 'text-delta', payload: { text: 'scheduled output' } };
    }
    return defaultStream();
  }) as (botId: string) => AsyncIterable<unknown>,
}));

vi.mock('./mastra/agent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mastra/agent')>();
  return {
    ...actual,
    buildAgent: (bot: Bot) => ({
      agent: {
        stream: async () => ({ fullStream: h.streamFor(bot.id) }),
      } as never,
      local: false,
      reason: '',
      providerLabel: 'test',
      modelId: 'test',
    }),
  };
});

import {
  computeNextRun,
  ensureScheduleTicker,
  runDueSchedules,
  scheduleTickerRunning,
} from './schedules';
import { DAILY_CAP_MESSAGE } from './runs/cap';
import { DailyCapError, getRunManager, resetRunManagerForTests } from './runs/manager';
import { db, resetDb } from './db';
import {
  createApproval,
  createBot,
  createRun,
  createSchedule,
  createTeam,
  createTeamChannel,
  ensureOrgDefaults,
  finishRun,
  getBot,
  getRun,
  getSchedule,
  listMessages,
  listRuns,
  listTeamMessages,
  recordRunUsage,
  resolveTeamChannel,
  ScheduleLimitError,
  setQueuePaused,
  updateBot,
  usageSummary,
} from './store';
import type { CreateBotInput } from './store';

let seq = 0;

function mkBot(options: Partial<CreateBotInput> = {}): Bot {
  seq += 1;
  return createBot({
    name: `Schedule Bot ${seq}`,
    role: 'test bot',
    avatarSeed: `schedule-${seq}`,
    provider: 'local',
    autonomy: 'auto',
    ...options,
  });
}

function dueSchedule(botId: string, now: Date, channelId?: string | null) {
  return createSchedule({
    botId,
    channelId: channelId ?? null,
    prompt: 'Write the morning report',
    interval: 'daily',
    hour: 9,
    minute: 0,
    weekday: 1,
    nextRunAt: new Date(now.getTime() - 60_000).toISOString(),
  });
}

function textChunk(text: string) {
  return { type: 'text-delta', payload: { text } };
}

function finishChunk(totalTokens: number) {
  return {
    type: 'finish',
    payload: {
      output: {
        usage: { inputTokens: totalTokens - 10, outputTokens: 10, totalTokens },
      },
    },
  };
}

function scripted(chunks: unknown[], gate?: Promise<void>): (botId: string) => AsyncIterable<unknown> {
  return () =>
    (async function* stream() {
      for (const chunk of chunks) {
        if (chunk === 'WAIT') await gate;
        else yield chunk;
      }
    })();
}

async function waitFor<T>(fn: () => T | null | undefined, timeout = 6000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('timed out');
}

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-schedules-'));
  resetDb();
  resetRunManagerForTests();
  ensureOrgDefaults();
});

beforeEach(() => {
  db().prepare('DELETE FROM schedules').run();
  h.streamFor = scripted([textChunk('scheduled output')]);
});

afterEach(() => {
  getRunManager().abortAllForTests();
});

describe('next-run math', () => {
  it('hourly lands on the minute strictly after now', () => {
    const from = new Date(2026, 0, 15, 10, 10, 0);
    const next = new Date(computeNextRun({ interval: 'hourly', hour: 0, minute: 5, weekday: 1 }, from));
    expect(next.getHours()).toBe(11);
    expect(next.getMinutes()).toBe(5);
    expect(next.getTime()).toBeGreaterThan(from.getTime());

    const exact = new Date(2026, 0, 15, 10, 0, 0);
    const after = new Date(computeNextRun({ interval: 'hourly', hour: 0, minute: 0, weekday: 1 }, exact));
    expect(after.getTime()).toBe(new Date(2026, 0, 15, 11, 0, 0).getTime());
  });

  it('daily uses local time and never returns the same instant', () => {
    const morning = new Date(2026, 0, 15, 8, 0, 0);
    const today = new Date(computeNextRun({ interval: 'daily', hour: 9, minute: 0, weekday: 1 }, morning));
    expect(today.getFullYear()).toBe(2026);
    expect(today.getMonth()).toBe(0);
    expect(today.getDate()).toBe(15);
    expect(today.getHours()).toBe(9);

    const exact = new Date(2026, 0, 15, 9, 0, 0);
    const tomorrow = new Date(computeNextRun({ interval: 'daily', hour: 9, minute: 0, weekday: 1 }, exact));
    expect(tomorrow.getDate()).toBe(16);
  });

  it('daily crosses the local-day boundary', () => {
    const late = new Date(2026, 0, 15, 23, 59, 30);
    const next = new Date(computeNextRun({ interval: 'daily', hour: 0, minute: 0, weekday: 1 }, late));
    expect(next.getDate()).toBe(16);
    expect(next.getHours()).toBe(0);
    expect(next.getMinutes()).toBe(0);
  });

  it('weekly lands on the right local weekday', () => {
    const mondayLate = new Date(2026, 0, 12, 10, 0, 0);
    expect(mondayLate.getDay()).toBe(1);
    const next = new Date(computeNextRun({ interval: 'weekly', hour: 9, minute: 0, weekday: 1 }, mondayLate));
    expect(next.getDay()).toBe(1);
    expect(next.getDate()).toBe(19);
    expect(next.getHours()).toBe(9);

    const sundayNight = new Date(2026, 0, 11, 23, 0, 0);
    const mondayMorning = new Date(
      computeNextRun({ interval: 'weekly', hour: 9, minute: 0, weekday: 1 }, sundayNight),
    );
    expect(mondayMorning.getDate()).toBe(12);
    expect(mondayMorning.getHours()).toBe(9);
  });

  it('never starts a timer in tests', () => {
    expect(process.env.NODE_ENV).toBe('test');
    expect(ensureScheduleTicker()).toBe(false);
    expect(scheduleTickerRunning()).toBe(false);
  });

  it('caps a bot at ten schedules', () => {
    const bot = mkBot();
    const at = new Date(2026, 0, 15, 9, 0, 5);
    for (let index = 0; index < 10; index += 1) dueSchedule(bot.id, at);
    expect(() => dueSchedule(bot.id, at)).toThrow(ScheduleLimitError);
  });
});

describe('runDueSchedules', () => {
  it('starts one scheduled run in the resolved channel and advances the slot', async () => {
    const now = new Date(2026, 0, 15, 9, 0, 5);
    const bot = mkBot();
    const team = createTeam({ name: 'Schedule team', memberIds: [bot.id] });
    const design = createTeamChannel({ teamId: team.id, name: 'design' });
    const schedule = dueSchedule(bot.id, now, design.id);

    const outcomes = await runDueSchedules(now);
    expect(outcomes).toEqual([
      expect.objectContaining({ scheduleId: schedule.id, status: 'started' }),
    ]);
    const runId = outcomes[0].runId!;
    await getRunManager().waitForBotIdle(bot.id);

    const run = getRun(runId);
    expect(run?.trigger).toBe('schedule');
    expect(run?.status).toBe('done');
    expect(run?.channelId).toBe(design.id);
    expect(getSchedule(schedule.id)?.lastRunAt).toBe(now.toISOString());
    expect(getSchedule(schedule.id)?.nextRunAt).toBe(
      computeNextRun({ interval: 'daily', hour: 9, minute: 0, weekday: 1 }, now),
    );
    expect(listTeamMessages(team.id, 200, design.id).some((message) => message.content === 'Write the morning report')).toBe(
      true,
    );
  });

  it('skips busy, read-only, pending-approval, paused and capped bots, consuming the slot', async () => {
    const now = new Date(2026, 0, 15, 9, 0, 5);

    const readOnly = mkBot({ autonomy: 'read_only' });
    const busy = mkBot();
    const approval = mkBot();
    const paused = mkBot();
    const capped = mkBot();

    updateBot(capped.id, { dailyTokenCap: 100 });
    const used = createRun(capped.id, 'chat');
    recordRunUsage(used.id, {
      usage: { inputTokens: 90, outputTokens: 10, totalTokens: 100 },
    });
    finishRun(used.id, 'done');

    const approvalRun = createRun(approval.id, 'chat');
    createApproval({
      botId: approval.id,
      runId: approvalRun.id,
      toolName: 'write_file',
      args: { path: 'x' },
      summary: 'Write x',
    });
    setQueuePaused(paused.id, true);

    const schedules = new Map<string, string>();
    for (const bot of [readOnly, busy, approval, paused, capped]) {
      schedules.set(bot.id, dueSchedule(bot.id, now).id);
    }

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.streamFor = scripted([textChunk('holding'), 'WAIT', textChunk('done')], gate);
    const held = getRunManager().startRun(busy, 'hold the bot', 'chat');
    expect(held.kind).toBe('started');

    try {
      const outcomes = await runDueSchedules(now);
      const byBot = new Map(outcomes.map((outcome) => [outcome.botId, outcome]));
      expect(byBot.get(readOnly.id)).toMatchObject({ status: 'skipped', reason: 'read_only' });
      expect(byBot.get(busy.id)).toMatchObject({ status: 'skipped', reason: 'busy' });
      expect(byBot.get(approval.id)).toMatchObject({ status: 'skipped', reason: 'pending_approval' });
      expect(byBot.get(paused.id)).toMatchObject({ status: 'skipped', reason: 'queue_paused' });
      expect(byBot.get(capped.id)).toMatchObject({ status: 'skipped', reason: 'capped' });

      for (const [botId, scheduleId] of schedules) {
        const schedule = getSchedule(scheduleId);
        expect(schedule?.lastRunAt).toBeNull();
        expect(new Date(schedule!.nextRunAt).getTime()).toBeGreaterThan(now.getTime());
        expect(listRuns(botId).filter((run) => run.trigger === 'schedule')).toHaveLength(0);
      }

      // The consumed slot is not retried on the next pass.
      const again = await runDueSchedules(now);
      expect(again).toHaveLength(0);
    } finally {
      release();
      await getRunManager().waitForBotIdle(busy.id);
      setQueuePaused(paused.id, false);
    }
  });

  it('starts at most one run per tick when two schedules are due together', async () => {
    const now = new Date(2026, 0, 15, 9, 0, 5);
    const bot = mkBot();
    dueSchedule(bot.id, now);
    dueSchedule(bot.id, now);

    const outcomes = await runDueSchedules(now);
    expect(outcomes.filter((outcome) => outcome.status === 'started')).toHaveLength(1);
    expect(outcomes.some((outcome) => outcome.reason === 'busy')).toBe(true);
    await getRunManager().waitForBotIdle(bot.id);
    expect(listRuns(bot.id).filter((run) => run.trigger === 'schedule')).toHaveLength(1);
  });

  it('does not replay missed slots after a restart-style jump', async () => {
    const dayOne = new Date(2026, 0, 15, 9, 0, 5);
    const bot = mkBot();
    const schedule = dueSchedule(bot.id, dayOne);

    await runDueSchedules(dayOne);
    await getRunManager().waitForBotIdle(bot.id);
    expect(listRuns(bot.id).filter((run) => run.trigger === 'schedule')).toHaveLength(1);

    const dayFive = new Date(2026, 0, 19, 9, 0, 5);
    const outcomes = await runDueSchedules(dayFive);
    await getRunManager().waitForBotIdle(bot.id);
    // The stale slot is consumed, not replayed: still only day one's run.
    expect(outcomes.some((outcome) => outcome.reason === 'missed')).toBe(true);
    expect(listRuns(bot.id).filter((run) => run.trigger === 'schedule')).toHaveLength(1);

    const after = getSchedule(schedule.id)!;
    expect(after.nextRunAt).toBe(computeNextRun({ interval: 'daily', hour: 9, minute: 0, weekday: 1 }, dayFive));
  });

  it('falls back to the team default when the stored channel left the team', async () => {
    const now = new Date(2026, 0, 15, 9, 0, 5);
    const bot = mkBot();
    const team = createTeam({ name: 'Home team', memberIds: [bot.id] });
    const other = mkBot();
    const otherTeam = createTeam({ name: 'Other team', memberIds: [other.id] });
    const foreign = createTeamChannel({ teamId: otherTeam.id, name: 'foreign' });
    const schedule = dueSchedule(bot.id, now, foreign.id);

    const outcomes = await runDueSchedules(now);
    const runId = outcomes.find((outcome) => outcome.scheduleId === schedule.id)?.runId;
    await getRunManager().waitForBotIdle(bot.id);
    expect(getRun(runId!)?.teamId).toBe(team.id);
    expect(getRun(runId!)?.channelId).toBe(resolveTeamChannel(team.id)?.id);
    expect(getRun(runId!)?.channelId).not.toBe(foreign.id);
  });
});

describe('daily token cap', () => {
  it('refuses a scheduled run at the cap and starts no run', () => {
    const bot = mkBot();
    updateBot(bot.id, { dailyTokenCap: 100 });
    const used = createRun(bot.id, 'chat');
    recordRunUsage(used.id, { usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 } });
    finishRun(used.id, 'done');
    const before = listRuns(bot.id).length;

    expect(() => getRunManager().startRun(getBot(bot.id)!, 'scheduled', 'schedule')).toThrow(DailyCapError);
    expect(listRuns(bot.id)).toHaveLength(before);
    expect(getBot(bot.id)?.status).toBe('idle');
  });

  it('stops a scheduled run at the first report that reaches the cap', async () => {
    const bot = mkBot();
    updateBot(bot.id, { dailyTokenCap: 150 });
    const used = createRun(bot.id, 'chat');
    recordRunUsage(used.id, { usage: { inputTokens: 40, outputTokens: 10, totalTokens: 50 } });
    finishRun(used.id, 'done');

    h.streamFor = scripted([
      textChunk('Partial answer'),
      finishChunk(120),
      textChunk('this must not be written'),
    ]);
    const result = getRunManager().startRun(getBot(bot.id)!, 'scheduled prompt', 'schedule');
    expect(result.kind).toBe('started');

    const run = await waitFor(() => {
      const current = getRun(result.kind === 'started' ? result.runId : '');
      return current && current.status === 'failed' ? current : null;
    });
    expect(run.error).toBe(DAILY_CAP_MESSAGE);
    expect(getBot(bot.id)?.status).toBe('idle');

    const messages = listMessages(bot.id);
    const assistant = messages.filter((message) => message.runId === run.id && message.role === 'assistant');
    expect(assistant).toHaveLength(1);
    expect(assistant[0].content).toBe('Partial answer');
    expect(assistant[0].content).not.toContain('this must not be written');
  });

  it('never blocks a chat run and counts its tokens towards the cap', async () => {
    const bot = mkBot();
    updateBot(bot.id, { dailyTokenCap: 150 });
    const used = createRun(bot.id, 'chat');
    recordRunUsage(used.id, { usage: { inputTokens: 140, outputTokens: 10, totalTokens: 150 } });
    finishRun(used.id, 'done');

    h.streamFor = scripted([textChunk('still allowed'), finishChunk(25)]);
    const result = getRunManager().startRun(getBot(bot.id)!, 'a chat turn', 'chat');
    expect(result.kind).toBe('started');
    const run = await waitFor(() => {
      const current = getRun(result.kind === 'started' ? result.runId : '');
      return current && current.status !== 'running' ? current : null;
    });
    expect(run.status).toBe('done');

    const summary = usageSummary({ orgId: getBot(bot.id)!.orgId });
    expect(summary.today.totalTokens).toBeGreaterThanOrEqual(175);
    expect(summary.bots.find((entry) => entry.botId === bot.id)?.capped).toBe(true);
  });

  it('treats cap 0 as off', async () => {
    const bot = mkBot();
    const used = createRun(bot.id, 'chat');
    recordRunUsage(used.id, { usage: { inputTokens: 900, outputTokens: 100, totalTokens: 1000 } });
    finishRun(used.id, 'done');

    h.streamFor = scripted([textChunk('cap is off')]);
    const result = getRunManager().startRun(getBot(bot.id)!, 'scheduled anyway', 'schedule');
    expect(result.kind).toBe('started');
    await getRunManager().waitForBotIdle(bot.id);
    expect(listRuns(bot.id).filter((run) => run.trigger === 'schedule')).toHaveLength(1);
  });
});
