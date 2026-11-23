import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Bot } from '@/lib/types';
import {
  createBot,
  createTeam,
  ensureOrgDefaults,
  getApproval,
  getBot,
  listMailbox,
} from '../store';
import { createBotTools, executeApprovedAction } from './index';

let approveBot: Bot;
let autoBot: Bot;
let readOnlyBot: Bot;
let teammate: Bot;

type Runnable = { execute?: (input: unknown, context: unknown) => Promise<unknown> };

beforeAll(async () => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-mail-gate-'));
  const { resetDb } = await import('../db');
  resetDb();
  ensureOrgDefaults();
  approveBot = createBot({
    name: 'Approver',
    role: 'test',
    avatarSeed: 'a1',
    autonomy: 'approve',
    tools: ['send_mail', 'read_mail', 'handoff_to_agent'],
  });
  autoBot = createBot({
    name: 'AutoSender',
    role: 'test',
    avatarSeed: 'a2',
    autonomy: 'auto',
    tools: ['send_mail', 'read_mail', 'handoff_to_agent'],
  });
  readOnlyBot = createBot({
    name: 'Reader',
    role: 'test',
    avatarSeed: 'a3',
    autonomy: 'read_only',
    tools: ['send_mail', 'read_mail', 'handoff_to_agent'],
  });
  teammate = createBot({
    name: 'Teammate',
    role: 'test',
    avatarSeed: 'a4',
    autonomy: 'auto',
    tools: [],
  });
  createTeam({
    name: 'Gate team',
    leadBotId: approveBot.id,
    memberIds: [approveBot.id, autoBot.id, readOnlyBot.id, teammate.id],
  });
});

function toolFor(bot: Bot, name: string): Runnable {
  const tools = createBotTools({ bot, runId: 'run_test', teamId: getBot(bot.id)?.teamId ?? null });
  const tool = tools[name] as unknown as Runnable | undefined;
  if (!tool) throw new Error(`missing tool ${name}`);
  return tool;
}

describe('mail and handoff respect the autonomy gate', () => {
  it('blocks send_mail for a read-only bot and writes nothing', async () => {
    const result = (await toolFor(readOnlyBot, 'send_mail').execute!(
      { agent: 'Teammate', subject: 'Blocked', body: 'should not exist' },
      {},
    )) as { ok?: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/read-only/i);
    expect(listMailbox(teammate.id, 'inbox').some((m) => m.subject === 'Blocked')).toBe(false);
  });

  it('queues an approval card in approve mode without sending', async () => {
    const result = (await toolFor(approveBot, 'send_mail').execute!(
      { agent: 'Teammate', subject: 'Please review', body: 'Numbers attached' },
      {},
    )) as { requiresApproval?: boolean; approvalId?: string };
    expect(result.requiresApproval).toBe(true);
    const approval = getApproval(result.approvalId!);
    expect(approval?.toolName).toBe('send_mail');
    expect(approval?.summary).toContain('Please review');
    expect(listMailbox(teammate.id, 'inbox').some((m) => m.subject === 'Please review')).toBe(false);
  });

  it('sends only when the approval is executed, and targets the resolved teammate', async () => {
    const queued = (await toolFor(approveBot, 'send_mail').execute!(
      { agent: 'Teammate', subject: 'Approved note', body: 'go ahead' },
      {},
    )) as { approvalId: string };
    const approval = getApproval(queued.approvalId)!;
    const result = (await executeApprovedAction(
      getBot(approveBot.id)!,
      'send_mail',
      approval.args,
    )) as { sent?: boolean; to?: string };
    expect(result.sent).toBe(true);
    expect(result.to).toBe('Teammate');
    const delivered = listMailbox(teammate.id, 'inbox').find((m) => m.subject === 'Approved note');
    expect(delivered?.fromBotId).toBe(approveBot.id);
  });

  it('sends immediately in auto mode without an approval row', async () => {
    const result = (await toolFor(autoBot, 'send_mail').execute!(
      { agent: 'Teammate', subject: 'Auto note', body: 'straight through' },
      {},
    )) as { ok?: boolean; sent?: boolean };
    expect(result.sent).toBe(true);
    expect(listMailbox(teammate.id, 'inbox').some((m) => m.subject === 'Auto note')).toBe(true);
  });

  it('blocks handoff for a read-only bot', async () => {
    const result = (await toolFor(readOnlyBot, 'handoff_to_agent').execute!(
      { agent: 'Teammate', message: 'do the work' },
      {},
    )) as { ok?: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/read-only/i);
  });

  it('fails closed when the teammate no longer exists at approval time', async () => {
    await expect(
      executeApprovedAction(getBot(approveBot.id)!, 'send_mail', {
        agent: 'Ghost',
        subject: 'x',
        body: 'y',
      }),
    ).rejects.toThrow(/No teammate named Ghost/);
  });
});
