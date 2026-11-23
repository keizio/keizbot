import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createScheduleSchema, updateBotSchema, updateScheduleSchema } from '@/lib/api-schema';
import { db, resetDb } from './db';
import {
  createBot,
  createOrganization,
  createRun,
  ensureOrgDefaults,
  finishRun,
  recordRunUsage,
  todayTokensForBot,
  updateBot,
  usageSummary,
} from './store';

let orgA = '';
let orgB = '';
let botA = '';
let botB = '';

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-usage-'));
  resetDb();
  const defaults = ensureOrgDefaults();
  orgA = defaults.orgId;

  const a = createBot({
    name: 'Usage A',
    role: 'test bot',
    avatarSeed: 'usage-a',
    provider: 'local',
    autonomy: 'auto',
  });
  botA = a.id;
  updateBot(botA, { dailyTokenCap: 100 });

  const today = createRun(botA, 'chat');
  recordRunUsage(today.id, { usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 } });
  finishRun(today.id, 'done');

  const noUsage = createRun(botA, 'chat');
  finishRun(noUsage.id, 'done');

  const yesterday = createRun(botA, 'chat');
  recordRunUsage(yesterday.id, { usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } });
  finishRun(yesterday.id, 'done');
  const now = new Date();
  const yesterdayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0);
  db().prepare('UPDATE runs SET started_at = ? WHERE id = ?').run(yesterdayNoon.toISOString(), yesterday.id);

  orgB = createOrganization('Usage org B').id;
  const b = createBot({
    name: 'Usage B',
    role: 'test bot',
    avatarSeed: 'usage-b',
    provider: 'local',
    autonomy: 'auto',
  });
  botB = b.id;
  const other = createRun(botB, 'chat');
  recordRunUsage(other.id, { usage: { inputTokens: 400, outputTokens: 100, totalTokens: 500 } });
  finishRun(other.id, 'done');
});

describe('usage aggregation', () => {
  it('buckets local days and keeps runs without usage as zero tokens', () => {
    const summary = usageSummary({ orgId: orgA, days: 3 });
    expect(summary.days).toHaveLength(3);
    const today = summary.days[2];
    expect(summary.today).toEqual(today);
    expect(today.totalTokens).toBe(120);
    expect(today.inputTokens).toBe(100);
    expect(today.outputTokens).toBe(20);
    expect(today.runs).toBe(2);
    expect(summary.days[1].totalTokens).toBe(15);
    expect(summary.days[1].runs).toBe(1);
    expect(summary.days[0].totalTokens).toBe(0);
    expect(summary.days[0].runs).toBe(0);
  });

  it('reports every non-deleted bot with today tokens, cap and capped state', () => {
    const summary = usageSummary({ orgId: orgA });
    const entry = summary.bots.find((bot) => bot.botId === botA);
    expect(entry).toMatchObject({ todayTokens: 120, cap: 100, capped: true });
    expect(summary.bots.some((bot) => bot.botId === botB)).toBe(false);
    expect(todayTokensForBot(botA)).toBe(120);
  });

  it('scopes totals to the active organization', () => {
    const other = usageSummary({ orgId: orgB });
    expect(other.today.totalTokens).toBe(500);
    expect(other.bots.map((bot) => bot.botId)).toEqual([botB]);
    expect(todayTokensForBot(botB)).toBe(500);
  });

  it('clamps the requested window to 1–30 days', () => {
    expect(usageSummary({ orgId: orgA, days: 0 }).days).toHaveLength(1);
    expect(usageSummary({ orgId: orgA, days: 999 }).days).toHaveLength(30);
    expect(usageSummary({ orgId: orgA, days: Number.NaN }).days).toHaveLength(7);
  });
});

describe('schedule and cap validation bounds', () => {
  it('accepts the contract bounds and rejects the edges outside them', () => {
    expect(createScheduleSchema.parse({ prompt: 'Report', interval: 'daily' })).toMatchObject({
      hour: 9,
      minute: 0,
      weekday: 1,
    });
    expect(createScheduleSchema.safeParse({ prompt: '', interval: 'daily' }).success).toBe(false);
    expect(
      createScheduleSchema.safeParse({ prompt: 'x'.repeat(4001), interval: 'daily' }).success,
    ).toBe(false);
    expect(createScheduleSchema.safeParse({ prompt: 'x', interval: 'cron' }).success).toBe(false);
    expect(
      createScheduleSchema.safeParse({ prompt: 'x', interval: 'daily', hour: 24 }).success,
    ).toBe(false);
    expect(
      createScheduleSchema.safeParse({ prompt: 'x', interval: 'daily', minute: 60 }).success,
    ).toBe(false);
    expect(
      createScheduleSchema.safeParse({ prompt: 'x', interval: 'weekly', weekday: 7 }).success,
    ).toBe(false);
    expect(updateScheduleSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(updateScheduleSchema.safeParse({}).success).toBe(true);
  });

  it('bounds the daily token cap', () => {
    expect(updateBotSchema.safeParse({ dailyTokenCap: 0 }).success).toBe(true);
    expect(updateBotSchema.safeParse({ dailyTokenCap: 100_000_000 }).success).toBe(true);
    expect(updateBotSchema.safeParse({ dailyTokenCap: -1 }).success).toBe(false);
    expect(updateBotSchema.safeParse({ dailyTokenCap: 100_000_001 }).success).toBe(false);
    expect(updateBotSchema.safeParse({ dailyTokenCap: 1.5 }).success).toBe(false);
  });
});
