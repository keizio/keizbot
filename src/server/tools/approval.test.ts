import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Bot } from '@/lib/types';
import { claimApproval, createBot, getApproval, getBot } from '../store';
import { createBotTools, executeApprovedAction } from './index';
import { workspaceRoot } from '../db';

let root: string;
let approveBot: Bot;
let autoBot: Bot;
let readOnlyBot: Bot;

type Runnable = { execute?: (input: unknown, context: unknown) => Promise<unknown> };

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-approval-'));
  process.env.KEIZBOT_DATA_DIR = root;
  const { resetDb } = await import('../db');
  resetDb();
  approveBot = createBot({
    name: 'Approver',
    role: 'test',
    avatarSeed: 'test-approve',
    autonomy: 'approve',
  });
  autoBot = createBot({ name: 'Auto', role: 'test', avatarSeed: 'test-auto', autonomy: 'auto' });
  readOnlyBot = createBot({
    name: 'Reader',
    role: 'test',
    avatarSeed: 'test-read',
    autonomy: 'read_only',
  });
});

function toolFor(bot: Bot, name: string): Runnable {
  const tools = createBotTools({ bot, runId: 'run_test' });
  const tool = tools[name] as unknown as Runnable | undefined;
  if (!tool) throw new Error(`missing tool ${name}`);
  return tool;
}

describe('approval gate', () => {
  it('queues a write in approve mode and does not create the file', async () => {
    const tool = toolFor(approveBot, 'write_file');
    const result = (await tool.execute!(
      { path: 'note.md', content: 'hello' },
      {},
    )) as { requiresApproval?: boolean; approvalId?: string };
    expect(result.requiresApproval).toBe(true);
    expect(result.approvalId).toBeTruthy();
    expect(fs.existsSync(path.join(workspaceRoot(approveBot.id), 'note.md'))).toBe(false);

    const approval = getApproval(result.approvalId!);
    expect(approval?.status).toBe('pending');
    expect(approval?.toolName).toBe('write_file');
  });

  it('executes the stored action only after approval', async () => {
    const queued = (await toolFor(approveBot, 'write_file').execute!(
      { path: 'approved.md', content: 'ok' },
      {},
    )) as { approvalId: string };
    const approval = getApproval(queued.approvalId);
    const result = await executeApprovedAction(getBot(approveBot.id)!, 'write_file', approval!.args);
    expect(result).toMatchObject({ path: 'approved.md', bytes: 2 });
    expect(fs.readFileSync(path.join(workspaceRoot(approveBot.id), 'approved.md'), 'utf8')).toBe('ok');
  });

  it('blocks writes entirely in read-only mode', async () => {
    const result = (await toolFor(readOnlyBot, 'write_file').execute!(
      { path: 'blocked.md', content: 'nope' },
      {},
    )) as { ok?: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/read-only/);
    expect(fs.existsSync(path.join(workspaceRoot(readOnlyBot.id), 'blocked.md'))).toBe(false);
  });

  it('runs immediately in auto mode', async () => {
    const result = (await toolFor(autoBot, 'write_file').execute!(
      { path: 'auto.md', content: 'free' },
      {},
    )) as { ok?: boolean; path?: string };
    expect(result.ok).toBe(true);
    expect(result.path).toBe('auto.md');
    expect(fs.existsSync(path.join(workspaceRoot(autoBot.id), 'auto.md'))).toBe(true);
  });

  it('lets only one request claim a pending approval', async () => {
    const queued = (await toolFor(approveBot, 'write_file').execute!(
      { path: 'single.md', content: 'once' },
      {},
    )) as { approvalId: string };

    // Two "Approve" clicks race; the second must not execute the action again.
    const first = claimApproval(queued.approvalId, 'approved');
    const second = claimApproval(queued.approvalId, 'approved');
    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it('rejects traversal through the tool', async () => {
    const result = (await toolFor(autoBot, 'read_file').execute!(
      { path: '../../etc/passwd' },
      {},
    )) as { ok?: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/escapes the workspace/);
  });
});
