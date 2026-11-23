import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Bot } from '@/lib/types';
import { migrateChannels, resetDb } from './db';
import { getRunManager, resetRunManagerForTests } from './runs/manager';
import {
  addMessage,
  channelLead,
  createBot,
  createRun,
  createTeam,
  createTeamChannel,
  ensureOrgDefaults,
  enqueueMessage,
  listTeamChannels,
  listTeamMessages,
  listTeamQueue,
  markTeamChannelRead,
  moveBotToTeam,
  normalizeChannelName,
  resolveTeamChannel,
  updateTeamChannel,
} from './store';

let bot: Bot;

beforeAll(async () => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-channels-'));
  resetDb();
  resetRunManagerForTests();
  ensureOrgDefaults();
  bot = createBot({
    name: 'Channel Bot',
    role: 'test bot',
    avatarSeed: 'channel-test',
    provider: 'local',
    autonomy: 'auto',
  });
});

function teamWithChannels(name: string) {
  const team = createTeam({ name, memberIds: [bot.id] });
  const design = createTeamChannel({ teamId: team.id, name: 'Design Review' });
  return { team, design };
}

describe('team channels', () => {
  it('gives a new team a #general channel', () => {
    const team = createTeam({ name: 'Fresh', memberIds: [bot.id] });
    const channels = listTeamChannels(team.id);
    expect(channels.map((channel) => channel.name)).toEqual(['general']);
    expect(resolveTeamChannel(team.id)?.id).toBe(channels[0].id);
  });

  it('normalises names and rejects a case-insensitive duplicate', () => {
    expect(normalizeChannelName('  ##Design   Review ')).toBe('design-review');
    expect(normalizeChannelName('ops_2')).toBe('ops_2');
    const { team } = teamWithChannels('Names');
    expect(() => createTeamChannel({ teamId: team.id, name: 'DESIGN REVIEW' })).toThrow(/already exists/);
    expect(() => createTeamChannel({ teamId: team.id, name: '   ' })).toThrow(/cannot be empty/);
    expect(() => createTeamChannel({ teamId: team.id, name: '_private' })).toThrow(/start with a letter or number/);
  });

  it('keeps channels isolated and defaults to #general', () => {
    const { team, design } = teamWithChannels('Isolation');
    addMessage({ botId: bot.id, role: 'user', content: 'general hello', teamId: team.id });
    addMessage({
      botId: bot.id,
      role: 'user',
      content: 'design hello',
      teamId: team.id,
      channelId: design.id,
    });

    expect(listTeamMessages(team.id).map((message) => message.content)).toEqual(['general hello']);
    expect(listTeamMessages(team.id, 200, design.id).map((message) => message.content)).toEqual([
      'design hello',
    ]);
    expect(listTeamMessages(team.id, 200, design.id)[0]?.channelId).toBe(design.id);
  });

  it('refuses a channel id from another team', () => {
    const first = teamWithChannels('First');
    const second = teamWithChannels('Second');
    expect(resolveTeamChannel(first.team.id, second.design.id)).toBeNull();
    expect(() =>
      addMessage({
        botId: bot.id,
        role: 'user',
        content: 'wrong room',
        teamId: first.team.id,
        channelId: second.design.id,
      }),
    ).toThrow(/Channel not found/);
  });

  it('scopes queued messages to the channel that posted them', () => {
    const { team, design } = teamWithChannels('Queue');
    enqueueMessage(bot.id, 'general queued', team.id);
    enqueueMessage(bot.id, 'design queued', team.id, 0, design.id);

    expect(listTeamQueue(team.id).map((item) => item.content)).toEqual(['general queued']);
    expect(listTeamQueue(team.id, design.id).map((item) => item.content)).toEqual(['design queued']);
    expect(listTeamQueue(team.id, design.id)[0]?.channelId).toBe(design.id);
  });

  it('stores the channel on a run and its messages', () => {
    const { team, design } = teamWithChannels('Runs');
    const run = createRun(bot.id, 'chat', team.id, design.id);
    expect(run.channelId).toBe(design.id);
    expect(createRun(bot.id, 'chat', team.id).channelId).toBe(
      listTeamChannels(team.id).find((channel) => channel.name === 'general')?.id,
    );
  });

  it('runs a team message against only that channel history', async () => {
    const { team, design } = teamWithChannels('Manager');
    addMessage({ botId: bot.id, role: 'user', content: 'old general turn', teamId: team.id });
    const manager = getRunManager();
    try {
      const result = manager.startRun(bot, 'design turn', 'team', team.id, 0, [], design.id);
      expect(result.kind).toBe('started');
      await manager.waitForBotIdle(bot.id);
      expect(listTeamMessages(team.id, 200, design.id).some((message) => message.content === 'design turn')).toBe(true);
      expect(listTeamMessages(team.id).some((message) => message.content === 'design turn')).toBe(false);
    } finally {
      manager.abortAllForTests();
    }
  });

  it('uses the channel lead override, then falls back to the team lead', () => {
    const lead = createBot({ name: 'Lead', role: 'lead', avatarSeed: 'lead', provider: 'local' });
    const second = createBot({ name: 'Second', role: 'second', avatarSeed: 'second', provider: 'local' });
    const team = createTeam({ name: 'Routing', memberIds: [lead.id, second.id], leadBotId: lead.id });
    const ops = createTeamChannel({ teamId: team.id, name: 'ops', leadBotId: second.id });
    expect(channelLead(team.id, ops)).toBe(second.id);

    moveBotToTeam(second.id, null);
    expect(channelLead(team.id, ops)).toBe(lead.id);
  });

  it('archives without deleting history and keeps one active channel', () => {
    const { team, design } = teamWithChannels('Archive');
    addMessage({
      botId: bot.id,
      role: 'user',
      content: 'archived history',
      teamId: team.id,
      channelId: design.id,
    });

    const archived = updateTeamChannel(team.id, design.id, { archived: true });
    expect(archived?.archived).toBe(true);
    expect(listTeamChannels(team.id).map((channel) => channel.name)).toEqual(['general']);
    expect(
      listTeamChannels(team.id, { includeArchived: true }).find((channel) => channel.id === design.id)
        ?.archived,
    ).toBe(true);
    expect(listTeamMessages(team.id, 200, design.id)[0]?.content).toBe('archived history');

    const general = listTeamChannels(team.id)[0];
    expect(() => updateTeamChannel(team.id, general.id, { archived: true })).toThrow(/at least one active/);
  });

  it('counts unread messages per channel and clears them on read', () => {
    const { team, design } = teamWithChannels('Unread');
    const general = listTeamChannels(team.id).find((channel) => channel.name === 'general')!;
    addMessage({ botId: bot.id, role: 'assistant', content: 'bot reply', teamId: team.id, channelId: general.id });
    addMessage({ botId: bot.id, role: 'user', content: 'operator note', teamId: team.id, channelId: general.id });
    addMessage({ botId: bot.id, role: 'assistant', content: 'design reply', teamId: team.id, channelId: design.id });

    const before = listTeamChannels(team.id);
    expect(before.find((channel) => channel.id === general.id)?.unread).toBe(1);
    expect(before.find((channel) => channel.id === design.id)?.unread).toBe(1);

    markTeamChannelRead(team.id, general.id);
    const after = listTeamChannels(team.id);
    expect(after.find((channel) => channel.id === general.id)?.unread).toBe(0);
    expect(after.find((channel) => channel.id === design.id)?.unread).toBe(1);
  });

  it('does not recreate #general when the operator renamed it', () => {
    const team = createTeam({ name: 'Renamed', memberIds: [bot.id] });
    const general = listTeamChannels(team.id)[0];
    updateTeamChannel(team.id, general.id, { name: 'main' });
    ensureOrgDefaults();
    expect(listTeamChannels(team.id).map((channel) => channel.name)).toEqual(['main']);
    expect(resolveTeamChannel(team.id)?.name).toBe('main');
  });

  it('resolves a legacy caller with no channel to #general, never to another room', () => {
    const { team, design } = teamWithChannels('Resolve');
    addMessage({ botId: bot.id, role: 'user', content: 'hidden', teamId: team.id, channelId: design.id });
    const general = resolveTeamChannel(team.id);
    expect(general?.name).toBe('general');
    expect(listTeamMessages(team.id, 200, general!.id).some((message) => message.content === 'hidden')).toBe(false);
  });
});

describe('channel migration', () => {
  it('moves legacy team rows into #general and is safe to run twice', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-migrate-')), 'legacy.db');
    const legacy = new DatabaseSync(file);
    legacy.exec(`
      CREATE TABLE teams (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', avatar_seed TEXT NOT NULL,
        lead_bot_id TEXT, workspace_mode TEXT NOT NULL DEFAULT 'per_agent',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE channels (
        id TEXT PRIMARY KEY, team_id TEXT NOT NULL, name TEXT NOT NULL,
        lead_bot_id TEXT, archived INTEGER NOT NULL DEFAULT 0, last_read_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, run_id TEXT, role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '', tool_calls TEXT NOT NULL DEFAULT '[]',
        team_id TEXT, author_bot_id TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE runs (
        id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, trigger TEXT NOT NULL DEFAULT 'chat',
        status TEXT NOT NULL DEFAULT 'running', summary TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '', team_id TEXT, started_at TEXT NOT NULL, ended_at TEXT
      );
      CREATE TABLE bot_message_queue (
        id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, content TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0, team_id TEXT,
        handoff_depth INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      INSERT INTO teams VALUES ('team_old', 'org_local', 'Old', '', 'seed', NULL, 'per_agent', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z');
      INSERT INTO messages VALUES ('msg_old', 'bot_old', NULL, 'user', 'legacy hello', '[]', 'team_old', NULL, '2025-01-01T00:00:00.000Z');
      INSERT INTO runs VALUES ('run_old', 'bot_old', 'team', 'done', '', '', 'team_old', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:01.000Z');
      INSERT INTO bot_message_queue VALUES ('q_old', 'bot_old', 'legacy queued', 1, 'team_old', 0, '2025-01-01T00:00:00.000Z');
    `);

    migrateChannels(legacy);
    const channels = legacy.prepare('SELECT * FROM channels WHERE team_id = ?').all('team_old') as Array<{
      id: string;
      name: string;
    }>;
    expect(channels).toHaveLength(1);
    expect(channels[0].name).toBe('general');
    for (const table of ['messages', 'runs', 'bot_message_queue']) {
      const row = legacy.prepare(`SELECT channel_id FROM ${table} WHERE team_id = ?`).get('team_old') as {
        channel_id: string;
      };
      expect(row.channel_id).toBe(channels[0].id);
    }

    migrateChannels(legacy);
    const again = legacy.prepare('SELECT COUNT(*) AS count FROM channels WHERE team_id = ?').get('team_old') as {
      count: number;
    };
    expect(again.count).toBe(1);
    legacy.close();
  });
});
