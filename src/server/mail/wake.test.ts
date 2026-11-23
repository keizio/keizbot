import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Bot } from '@/lib/types';
import {
  createApproval,
  createBot,
  createTeam,
  ensureOrgDefaults,
  listRuns,
  sendMail,
  setWakeOnMail,
} from '../store';
import { wakeForMail } from './wake';

let wakeBot: Bot;
let sleepingBot: Bot;
let readOnlyBot: Bot;
let busyBot: Bot;

beforeAll(async () => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-wake-'));
  const { resetDb } = await import('../db');
  resetDb();
  ensureOrgDefaults();
  const mk = (name: string, autonomy: 'auto' | 'read_only' | 'approve') =>
    createBot({ name, role: 'test', avatarSeed: name, provider: 'local', autonomy, tools: [] });
  wakeBot = mk('Waker', 'auto');
  sleepingBot = mk('Sleeper', 'auto');
  readOnlyBot = mk('Reader', 'read_only');
  busyBot = mk('Busy', 'auto');
  createTeam({
    name: 'Wake team',
    leadBotId: wakeBot.id,
    memberIds: [wakeBot.id, sleepingBot.id, readOnlyBot.id, busyBot.id],
  });
});

beforeEach(() => {
  setWakeOnMail(wakeBot.id, true);
  setWakeOnMail(sleepingBot.id, false);
  setWakeOnMail(readOnlyBot.id, true);
  setWakeOnMail(busyBot.id, true);
});

function mailTo(bot: Bot, suffix: string, wakeAllowed = true) {
  return sendMail({
    fromBotId: sleepingBot.id,
    toBotId: bot.id,
    subject: `Wake ${suffix}`,
    body: 'Please pick this up.',
    teamId: null,
    wakeAllowed,
  });
}

describe('mail wake', () => {
  it('wakes an opted-in bot with a mail-triggered run', async () => {
    const mail = mailTo(wakeBot, 'yes');
    expect(await wakeForMail(mail)).toBe('started');
    const runs = listRuns(wakeBot.id);
    expect(runs[0]?.trigger).toBe('mail');
  });

  it('does nothing when the bot did not opt in', async () => {
    const before = listRuns(sleepingBot.id).length;
    expect(await wakeForMail(mailTo(sleepingBot, 'off'))).toBe('skipped');
    expect(listRuns(sleepingBot.id).length).toBe(before);
  });

  it('never wakes a read-only bot', async () => {
    expect(await wakeForMail(mailTo(readOnlyBot, 'ro'))).toBe('skipped');
    expect(listRuns(readOnlyBot.id).length).toBe(0);
  });

  it('does not wake a bot that is waiting for an approval', async () => {
    createApproval({
      botId: busyBot.id,
      runId: 'run_pending',
      toolName: 'write_file',
      args: { path: 'x' },
      summary: 'Write x',
    });
    expect(await wakeForMail(mailTo(busyBot, 'busy'))).toBe('skipped');
  });

  it('refuses to chain a wake from another woken run', async () => {
    const mail = mailTo(wakeBot, 'chain', false);
    expect(await wakeForMail(mail)).toBe('skipped');
  });
});
