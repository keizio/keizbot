import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/session', () => ({
  getSession: async () => ({ userId: 'user_test', accountId: 'local.test', displayName: 'Test' }),
}));

import { GET as listSchedulesRoute, POST as createScheduleRoute } from '@/app/api/bots/[id]/schedules/route';
import { PATCH as patchBotRoute } from '@/app/api/bots/[id]/route';
import { DELETE as deleteScheduleRoute, PATCH as patchScheduleRoute } from '@/app/api/schedules/[id]/route';
import { GET as usageRoute } from '@/app/api/usage/route';
import { db, resetDb } from '@/server/db';
import { resetRunManagerForTests } from '@/server/runs/manager';
import {
  createBot,
  createOrganization,
  createRun,
  createSchedule,
  createTeam,
  createTeamChannel,
  ensureOrgDefaults,
  finishRun,
  getSchedule,
  listSchedules,
  moveBotToTeam,
  recordRunUsage,
  setActiveOrganization,
} from '@/server/store';
const ORIGIN = 'http://localhost:43117';
let orgA = '';
let botId = '';
let otherTeamChannel = '';

function request(url: string, init: RequestInit = {}): Request {
  return new Request(`${ORIGIN}${url}`, init);
}

function jsonRequest(url: string, body: unknown, origin = ORIGIN): Request {
  return new Request(`${ORIGIN}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-sched-api-'));
  resetDb();
  resetRunManagerForTests();
  orgA = ensureOrgDefaults().orgId;
  const bot = createBot({
    name: 'API Bot',
    role: 'test bot',
    avatarSeed: 'api-bot',
    provider: 'local',
    autonomy: 'auto',
  });
  botId = bot.id;
  const otherBot = createBot({
    name: 'Other Bot',
    role: 'test bot',
    avatarSeed: 'other-bot',
    provider: 'local',
    autonomy: 'auto',
  });
  const otherTeam = createTeam({ name: 'Other team', memberIds: [otherBot.id] });
  otherTeamChannel = createTeamChannel({ teamId: otherTeam.id, name: 'elsewhere' }).id;
});

beforeEach(() => {
  setActiveOrganization(orgA);
  db().prepare('DELETE FROM schedules').run();
});

describe('schedule routes', () => {
  it('creates, lists, patches and deletes through the contract shapes', async () => {
    const created = await createScheduleRoute(
      jsonRequest(`/api/bots/${botId}/schedules`, {
        prompt: 'Daily report',
        interval: 'daily',
        hour: 8,
        minute: 30,
      }),
      params(botId),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { schedule: { id: string; nextRunAt: string } };
    expect(createdBody.schedule.id).toBeTruthy();
    expect(Date.parse(createdBody.schedule.nextRunAt)).toBeGreaterThan(Date.now() - 1000);

    const list = await listSchedulesRoute(request(`/api/bots/${botId}/schedules`), params(botId));
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { schedules: unknown[] };
    expect(listBody.schedules).toHaveLength(1);

    const patched = await patchScheduleRoute(
      jsonRequest(`/api/schedules/${createdBody.schedule.id}`, { interval: 'hourly', minute: 5 }, ORIGIN),
      params(createdBody.schedule.id),
    );
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as { schedule: { interval: string; minute: number } };
    expect(patchedBody.schedule).toMatchObject({ interval: 'hourly', minute: 5 });

    const removed = await deleteScheduleRoute(
      request(`/api/schedules/${createdBody.schedule.id}`, { method: 'DELETE', headers: { origin: ORIGIN } }),
      params(createdBody.schedule.id),
    );
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ok: true });
    expect(getSchedule(createdBody.schedule.id)).toBeNull();
  });

  it('rejects out-of-bounds bodies, foreign channels and an eleventh schedule', async () => {
    const empty = await createScheduleRoute(
      jsonRequest(`/api/bots/${botId}/schedules`, { prompt: '', interval: 'daily' }),
      params(botId),
    );
    expect(empty.status).toBe(400);

    const badHour = await createScheduleRoute(
      jsonRequest(`/api/bots/${botId}/schedules`, { prompt: 'x', interval: 'daily', hour: 24 }),
      params(botId),
    );
    expect(badHour.status).toBe(400);

    const foreign = await createScheduleRoute(
      jsonRequest(`/api/bots/${botId}/schedules`, {
        prompt: 'x',
        interval: 'daily',
        channelId: otherTeamChannel,
      }),
      params(botId),
    );
    expect(foreign.status).toBe(400);

    for (let index = 0; index < 10; index += 1) {
      createSchedule({
        botId,
        prompt: `Schedule ${index}`,
        interval: 'daily',
        nextRunAt: new Date(Date.now() + 60_000).toISOString(),
      });
    }
    const eleventh = await createScheduleRoute(
      jsonRequest(`/api/bots/${botId}/schedules`, { prompt: 'one too many', interval: 'daily' }),
      params(botId),
    );
    expect(eleventh.status).toBe(409);
    expect(listSchedules(botId)).toHaveLength(10);
  });

  it('ignores a channel id for a bot with no team', async () => {
    moveBotToTeam(botId, null);
    try {
      const response = await createScheduleRoute(
        jsonRequest(`/api/bots/${botId}/schedules`, {
          prompt: 'Direct bot schedule',
          interval: 'weekly',
          weekday: 5,
          channelId: otherTeamChannel,
        }),
        params(botId),
      );
      expect(response.status).toBe(201);
      const body = (await response.json()) as { schedule: { channelId: string | null } };
      expect(body.schedule.channelId).toBeNull();
    } finally {
      moveBotToTeam(botId, createTeam({ name: 'Restored team', memberIds: [botId] }).id);
    }
  });

  it('checks the origin on every mutation', async () => {
    const bad = await createScheduleRoute(
      jsonRequest(`/api/bots/${botId}/schedules`, { prompt: 'x', interval: 'daily' }, 'http://evil.test'),
      params(botId),
    );
    expect(bad.status).toBe(403);

    const schedule = createSchedule({
      botId,
      prompt: 'origin',
      interval: 'daily',
      nextRunAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const patch = await patchScheduleRoute(
      jsonRequest(`/api/schedules/${schedule.id}`, { enabled: false }, 'http://evil.test'),
      params(schedule.id),
    );
    expect(patch.status).toBe(403);
    const remove = await deleteScheduleRoute(
      request(`/api/schedules/${schedule.id}`, { method: 'DELETE', headers: { origin: 'http://evil.test' } }),
      params(schedule.id),
    );
    expect(remove.status).toBe(403);
    expect(getSchedule(schedule.id)).not.toBeNull();
  });

  it('returns 404 for a bot or schedule outside the active organization', async () => {
    const schedule = createSchedule({
      botId,
      prompt: 'org scoped',
      interval: 'daily',
      nextRunAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const otherOrg = createOrganization('Another org');
    setActiveOrganization(otherOrg.id);
    try {
      const list = await listSchedulesRoute(request(`/api/bots/${botId}/schedules`), params(botId));
      expect(list.status).toBe(404);
      const post = await createScheduleRoute(
        jsonRequest(`/api/bots/${botId}/schedules`, { prompt: 'x', interval: 'daily' }),
        params(botId),
      );
      expect(post.status).toBe(404);
      const patch = await patchScheduleRoute(
        jsonRequest(`/api/schedules/${schedule.id}`, { enabled: false }),
        params(schedule.id),
      );
      expect(patch.status).toBe(404);
      const remove = await deleteScheduleRoute(
        request(`/api/schedules/${schedule.id}`, { method: 'DELETE', headers: { origin: ORIGIN } }),
        params(schedule.id),
      );
      expect(remove.status).toBe(404);
    } finally {
      setActiveOrganization(orgA);
    }
  });

  it('deletes the schedule only, keeping past runs', async () => {
    const run = createRun(botId, 'chat');
    finishRun(run.id, 'done');
    const schedule = createSchedule({
      botId,
      prompt: 'keep history',
      interval: 'daily',
      nextRunAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const removed = await deleteScheduleRoute(
      request(`/api/schedules/${schedule.id}`, { method: 'DELETE', headers: { origin: ORIGIN } }),
      params(schedule.id),
    );
    expect(removed.status).toBe(200);
    expect(getSchedule(schedule.id)).toBeNull();
    expect(db().prepare('SELECT 1 FROM runs WHERE id = ?').get(run.id)).toBeTruthy();
  });
});

describe('usage route', () => {
  it('returns the summary and clamps days', async () => {
    const run = createRun(botId, 'chat');
    recordRunUsage(run.id, { usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } });
    finishRun(run.id, 'done');

    const response = await usageRoute(request('/api/usage?days=0'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      days: unknown[];
      today: { totalTokens: number };
      bots: Array<{ botId: string; todayTokens: number }>;
    };
    expect(body.days).toHaveLength(1);
    expect(body.today.totalTokens).toBe(15);
    expect(body.bots.find((bot) => bot.botId === botId)?.todayTokens).toBe(15);

    const fallback = await usageRoute(request('/api/usage?days=not-a-number'));
    expect(((await fallback.json()) as { days: unknown[] }).days).toHaveLength(7);
  });
});

describe('bot cap patch', () => {
  it('writes a bounded daily cap and rejects an out-of-range value', async () => {
    const ok = await patchBotRoute(
      jsonRequest(`/api/bots/${botId}`, { dailyTokenCap: 1234 }),
      params(botId),
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { bot: { dailyTokenCap: number } };
    expect(body.bot.dailyTokenCap).toBe(1234);

    const invalid = await patchBotRoute(
      jsonRequest(`/api/bots/${botId}`, { dailyTokenCap: -1 }),
      params(botId),
    );
    expect(invalid.status).toBe(400);

    const otherOrg = createOrganization('Cap org');
    setActiveOrganization(otherOrg.id);
    try {
      const foreign = await patchBotRoute(
        jsonRequest(`/api/bots/${botId}`, { dailyTokenCap: 5 }),
        params(botId),
      );
      expect(foreign.status).toBe(404);
    } finally {
      setActiveOrganization(orgA);
    }
  });
});
