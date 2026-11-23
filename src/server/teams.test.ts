import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { resetDb, teamWorkspaceRoot, workspaceRootForBot } from './db';
import { runWorkspaceCommand } from './tools/fs';
import {
  addMessage,
  clearQueueScope,
  createApproval,
  createBot,
  createOrganization,
  createRun,
  createTeam,
  createTeamTask,
  deleteBot,
  ensureOrgDefaults,
  enqueueMessage,
  finishRun,
  getBot,
  getRun,
  getTeam,
  getTeamForActiveOrg,
  listBots,
  listMessages,
  listQueue,
  listTeamApprovals,
  listTeamMembers,
  listTeamMessages,
  listTeamQueue,
  listTeamRuns,
  listTeamTasks,
  markInterruptedRuns,
  resolveApproval,
  setActiveOrganization,
  settleRunAfterApproval,
  updateTeam,
} from './store';

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-teams-'));
  resetDb();
  ensureOrgDefaults();
});

describe('organizations and teams', () => {
  it('seeds a default organization and team', () => {
    const defaults = ensureOrgDefaults();
    expect(defaults.orgId).toBeTruthy();
    expect(defaults.teamId).toBeTruthy();
  });

  it('creates a team, assigns members and a lead', () => {
    const alice = createBot({ name: 'Alice', role: 'Engineer', avatarSeed: 'alice', provider: 'local' });
    const bob = createBot({ name: 'Bob', role: 'Researcher', avatarSeed: 'bob', provider: 'local' });
    const team = createTeam({ name: 'Product', memberIds: [alice.id, bob.id], leadBotId: bob.id });
    expect(team.memberCount).toBe(2);
    expect(team.leadBotId).toBe(bob.id);
    expect(listTeamMembers(team.id).map((bot) => bot.name)).toEqual(['Alice', 'Bob']);
    expect(listBots().some((bot) => bot.id === alice.id)).toBe(true);
  });

  it('keeps team tasks and messages separate from bot history', () => {
    const defaults = ensureOrgDefaults();
    const team = createTeam({ name: 'Research', memberIds: [] });
    const bot = createBot({ name: 'Scout', role: 'Researcher', avatarSeed: 'scout', provider: 'local', teamId: team.id });
    createTeamTask(team.id, { title: 'Shared plan', assigneeBotId: bot.id });
    addMessage({ botId: bot.id, role: 'user', content: 'team hello', teamId: team.id });
    expect(listTeamTasks(team.id).some((task) => task.title === 'Shared plan')).toBe(true);
    expect(listTeamMessages(team.id).some((message) => message.content === 'team hello')).toBe(true);
    expect(listMessages(bot.id).some((message) => message.content === 'team hello')).toBe(false);
    expect(defaults.teamId).toBeTruthy();
  });

  it('resolves a shared team workspace and switches organizations', () => {
    const alice = createBot({ name: 'Ada', role: 'Engineer', avatarSeed: 'ada', provider: 'local' });
    const team = createTeam({ name: 'Shared', memberIds: [alice.id], workspaceMode: 'shared' });
    updateTeam(team.id, { workspaceMode: 'shared' });
    expect(workspaceRootForBot(alice.id)).toBe(teamWorkspaceRoot(team.id));

    const other = createOrganization('Second workspace');
    expect(listBots(other.id)).toHaveLength(0);
    setActiveOrganization(ensureOrgDefaults().orgId);
    expect(listBots().length).toBeGreaterThan(0);
  });
  it('keeps shared team history when an agent is deleted', () => {
    const lead = createBot({ name: 'Lead', role: 'Lead', avatarSeed: 'lead', provider: 'local' });
    const member = createBot({ name: 'Member', role: 'Member', avatarSeed: 'member', provider: 'local' });
    const team = createTeam({ name: 'Continuity', memberIds: [lead.id, member.id], leadBotId: lead.id });
    addMessage({ botId: lead.id, role: 'user', content: 'shared message', teamId: team.id });
    addMessage({ botId: lead.id, role: 'user', content: 'direct message' });
    createRun(lead.id, 'team', team.id);
    createRun(lead.id, 'chat');
    createTeamTask(team.id, { title: 'Team task', assigneeBotId: lead.id });
    deleteBot(lead.id);

    expect(getBot(lead.id)).toBeNull();
    expect(listTeamMembers(team.id).map((bot) => bot.name)).toEqual(['Member']);
    expect(getTeam(team.id)?.leadBotId).toBe(member.id);
    expect(listTeamMessages(team.id).some((message) => message.content === 'shared message')).toBe(true);
    expect(listMessages(lead.id).some((message) => message.content === 'direct message')).toBe(false);
    expect(listTeamRuns(team.id)).toHaveLength(1);
    expect(listTeamTasks(team.id).some((task) => task.title === 'Team task')).toBe(true);
  });

  it('scopes queue clearing and preserves handoff depth', () => {
    const bot = createBot({ name: 'Queued', role: 'Engineer', avatarSeed: 'queued', provider: 'local' });
    const team = createTeam({ name: 'Queue team', memberIds: [bot.id] });
    enqueueMessage(bot.id, 'direct', null);
    enqueueMessage(bot.id, 'team', team.id, 1);
    expect(listTeamQueue(team.id)[0]?.handoffDepth).toBe(1);

    clearQueueScope(bot.id, null);
    expect(listQueue(bot.id)).toHaveLength(0);
    expect(listTeamQueue(team.id)).toHaveLength(1);

    clearQueueScope(bot.id, team.id);
    expect(listTeamQueue(team.id)).toHaveLength(0);
  });

  it('repairs leads when a member moves between teams', () => {
    const alice = createBot({ name: 'Alice B', role: 'Engineer', avatarSeed: 'aliceb', provider: 'local' });
    const bob = createBot({ name: 'Bob B', role: 'Engineer', avatarSeed: 'bobb', provider: 'local' });
    const carol = createBot({ name: 'Carol B', role: 'Engineer', avatarSeed: 'carolb', provider: 'local' });
    const first = createTeam({ name: 'First', memberIds: [alice.id, bob.id], leadBotId: alice.id });
    const second = createTeam({ name: 'Second', memberIds: [carol.id], leadBotId: carol.id });

    updateTeam(second.id, { memberIds: [alice.id] });
    expect(getTeam(first.id)?.leadBotId).toBe(bob.id);
    expect(getTeam(second.id)?.leadBotId).toBe(alice.id);

    const task = createTeamTask(first.id, { title: 'After move' });
    expect(task.assigneeBotId).toBe(bob.id);
  });

  it('lists only approvals from team runs', () => {
    const bot = createBot({ name: 'Approver', role: 'Engineer', avatarSeed: 'approver', provider: 'local' });
    const team = createTeam({ name: 'Approvals', memberIds: [bot.id] });
    const teamRun = createRun(bot.id, 'team', team.id);
    const directRun = createRun(bot.id, 'chat');
    createApproval({ botId: bot.id, runId: teamRun.id, toolName: 'write_file', args: { path: 'x' }, summary: 'team approval' });
    createApproval({ botId: bot.id, runId: directRun.id, toolName: 'write_file', args: { path: 'y' }, summary: 'direct approval' });

    expect(listTeamApprovals(team.id).map((approval) => approval.summary)).toEqual(['team approval']);
  });

  it('does not expose a team from another organization', () => {
    const local = ensureOrgDefaults().orgId;
    const team = createTeam({ name: 'Local only', memberIds: [] });
    const other = createOrganization('Other org');
    const otherTeam = createTeam({ name: 'Elsewhere', memberIds: [] });
    expect(getTeamForActiveOrg(otherTeam.id)?.orgId).toBe(other.id);
    setActiveOrganization(local);
    expect(getTeamForActiveOrg(team.id)?.orgId).toBe(local);
    expect(getTeamForActiveOrg(otherTeam.id)).toBeNull();
  });

  it('keeps team context when marking interrupted runs', () => {
    const bot = createBot({ name: 'Restart', role: 'Engineer', avatarSeed: 'restart', provider: 'local' });
    const team = createTeam({ name: 'Restart team', memberIds: [bot.id] });
    const run = createRun(bot.id, 'team', team.id);
    const interrupted = markInterruptedRuns().find((item) => item.id === run.id);
    expect(interrupted?.teamId).toBe(team.id);
  });

  it('closes a run left waiting after its last approval is decided', () => {
    const bot = createBot({ name: 'Settle', role: 'Engineer', avatarSeed: 'settle', provider: 'local' });
    const run = createRun(bot.id);
    finishRun(run.id, 'waiting_approval', 'Waiting for approval');
    const approval = createApproval({
      botId: bot.id,
      runId: run.id,
      toolName: 'write_file',
      args: { path: 'a.txt', content: 'x' },
      summary: 'Write a.txt',
    });

    // Still pending: the run must stay open.
    settleRunAfterApproval(run.id, 'noop');
    expect(getRun(run.id)?.status).toBe('waiting_approval');

    resolveApproval(approval.id, 'approved', { ok: true });
    settleRunAfterApproval(run.id, 'Operator approved: Write a.txt');
    expect(getRun(run.id)?.status).toBe('done');
    expect(getRun(run.id)?.summary).toContain('Operator approved');
  });

  it('streams command output and stops an aborted command', async () => {
    const bot = createBot({ name: 'Shell', role: 'Engineer', avatarSeed: 'shell', provider: 'local' });
    const chunks: string[] = [];
    const result = await runWorkspaceCommand(bot.id, 'printf "alpha\\nbeta\\n"', 5000, {
      onOutput: (stream, text) => {
        if (stream === 'stdout') chunks.push(text);
      },
    });
    expect(result.stdout).toContain('alpha');
    expect(chunks.join('')).toContain('beta');

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const stopped = await runWorkspaceCommand(bot.id, 'sleep 30', 5000, {
      signal: controller.signal,
    });
    expect(stopped.cancelled).toBe(true);
  });

});
