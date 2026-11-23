import { db, now, teamWorkspaceRoot, uid, workspaceRoot } from './db';
import type {
  Approval,
  AgentMail,
  Autonomy,
  Bot,
  BotSkill,
  BotStatus,
  MailStatus,
  Attachment,
  Channel,
  Message,
  Organization,
  ProviderKind,
  Team,
  TeamWorkspaceMode,
  QueuedMessage,
  Run,
  RunStatus,
  Schedule,
  ScheduleInterval,
  Task,
  TaskPriority,
  TaskStatus,
  TokenUsage,
  ToolCallView,
  UsageDay,
  BotUsage,
  UsageSummary,
} from '@/lib/types';
import { BOT_TOOLS } from '@/lib/types';
import fs from 'node:fs';

type Row = Record<string, unknown>;

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : Number(value ?? fallback);
}

/** SQLite INTEGER as a number, or null when the column was never written. */
function intOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'bigint' && value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value);
  return null;
}

function botFromRow(row: Row): Bot {
  const id = str(row.id);
  return {
    id,
    name: str(row.name),
    role: str(row.role),
    avatarSeed: str(row.avatar_seed, id),
    instructions: str(row.instructions),
    provider: str(row.provider, 'nearai') as ProviderKind,
    model: str(row.model),
    baseUrl: str(row.base_url),
    autonomy: str(row.autonomy, 'approve') as Autonomy,
    tools: parseJson<string[]>(row.tools, []),
    skills: listSkills(id),
    dailyTokenCap: num(row.daily_token_cap),
    status: str(row.status, 'idle') as BotStatus,
    activity: str(row.activity, 'Waiting for a task'),
    orgId: str(row.org_id),
    teamId: (row.team_id as string | null) ?? null,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function skillFromRow(row: Row): BotSkill {
  const sourceSlug = str(row.source_slug);
  return {
    id: str(row.id),
    name: str(row.name),
    description: str(row.description),
    instructions: str(row.instructions),
    tools: parseJson<string[]>(row.tools, []),
    mode: str(row.mode, 'inline') === 'on_demand' ? 'on_demand' : 'inline',
    ...(sourceSlug
      ? {
          source: {
            slug: sourceSlug,
            author: str(row.source_author),
            license: str(row.source_license),
            category: str(row.source_category),
            sourceUrl: str(row.source_url),
            installCommand: '',
          },
        }
      : {}),
  };
}

function taskFromRow(row: Row): Task {
  return {
    id: str(row.id),
    botId: str(row.bot_id),
    title: str(row.title),
    detail: str(row.detail),
    status: str(row.status, 'pending') as TaskStatus,
    priority: str(row.priority, 'normal') as TaskPriority,
    teamId: (row.team_id as string | null) ?? null,
    assigneeBotId: (row.assignee_bot_id as string | null) ?? null,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function messageFromRow(row: Row): Message {
  return {
    id: str(row.id),
    botId: str(row.bot_id),
    runId: (row.run_id as string | null) ?? null,
    role: str(row.role, 'assistant') as Message['role'],
    content: str(row.content),
    toolCalls: parseJson<ToolCallView[]>(row.tool_calls, []),
    teamId: (row.team_id as string | null) ?? null,
    channelId: (row.channel_id as string | null) ?? null,
    authorBotId: (row.author_bot_id as string | null) ?? null,
    attachments: parseJson<Attachment[]>(row.attachments, []),
    createdAt: str(row.created_at),
  };
}

function runFromRow(row: Row): Run {
  const input = intOrNull(row.input_tokens);
  const output = intOrNull(row.output_tokens);
  const total = intOrNull(row.total_tokens);
  const usage =
    input === null && output === null && total === null
      ? null
      : { inputTokens: input ?? 0, outputTokens: output ?? 0, totalTokens: total ?? 0 };
  return {
    id: str(row.id),
    botId: str(row.bot_id),
    trigger: str(row.trigger, 'chat'),
    status: str(row.status, 'running') as RunStatus,
    summary: str(row.summary),
    error: str(row.error),
    teamId: (row.team_id as string | null) ?? null,
    channelId: (row.channel_id as string | null) ?? null,
    provider: (row.provider as string | null) ?? null,
    modelId: (row.model_id as string | null) ?? null,
    usage,
    startedAt: str(row.started_at),
    endedAt: (row.ended_at as string | null) ?? null,
  };
}

function approvalFromRow(row: Row): Approval {
  return {
    id: str(row.id),
    botId: str(row.bot_id),
    runId: str(row.run_id),
    toolName: str(row.tool_name),
    args: parseJson<Record<string, unknown>>(row.args, {}),
    summary: str(row.summary),
    status: str(row.status, 'pending') as Approval['status'],
    result: parseJson<unknown>(row.result, null),
    createdAt: str(row.created_at),
    resolvedAt: (row.resolved_at as string | null) ?? null,
  };
}

function queuedFromRow(row: Row): QueuedMessage {
  return {
    id: str(row.id),
    botId: str(row.bot_id),
    content: str(row.content),
    teamId: (row.team_id as string | null) ?? null,
    channelId: (row.channel_id as string | null) ?? null,
    handoffDepth: num(row.handoff_depth),
    createdAt: str(row.created_at),
  };
}

function channelFromRow(row: Row): Channel {
  return {
    id: str(row.id),
    teamId: str(row.team_id),
    name: str(row.name),
    leadBotId: (row.lead_bot_id as string | null) ?? null,
    archived: num(row.archived) === 1,
    lastReadAt: (row.last_read_at as string | null) ?? null,
    unread: row.unread === undefined ? undefined : num(row.unread),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function scheduleFromRow(row: Row): Schedule {
  return {
    id: str(row.id),
    botId: str(row.bot_id),
    channelId: (row.channel_id as string | null) ?? null,
    prompt: str(row.prompt),
    interval: str(row.interval, 'daily') as ScheduleInterval,
    hour: num(row.hour, 9),
    minute: num(row.minute, 0),
    weekday: num(row.weekday, 1),
    enabled: num(row.enabled) === 1,
    lastRunAt: (row.last_run_at as string | null) ?? null,
    nextRunAt: str(row.next_run_at),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

// ---------------------------------------------------------------------- bots

export function listBots(orgId = activeOrganizationId()): Bot[] {
  const active = ensureOrgDefaults();
  const rows = db()
    .prepare('SELECT * FROM bots WHERE org_id = ? AND deleted_at IS NULL ORDER BY created_at ASC')
    .all(orgId || active.orgId) as Row[];
  return rows.map(botFromRow);
}

export function getBot(id: string): Bot | null {
  const row = db().prepare('SELECT * FROM bots WHERE id = ? AND deleted_at IS NULL').get(id) as Row | undefined;
  return row ? botFromRow(row) : null;
}

export interface CreateBotInput {
  name: string;
  role: string;
  avatarSeed: string;
  instructions?: string;
  provider?: ProviderKind;
  model?: string;
  baseUrl?: string;
  autonomy?: Autonomy;
  tools?: string[];
  orgId?: string;
  teamId?: string | null;
  skills?: Array<{
    name: string;
    description: string;
    instructions: string;
    tools?: string[];
    mode?: 'inline' | 'on_demand';
    source?: {
      slug: string;
      author: string;
      license: string;
      category: string;
      sourceUrl: string;
      installCommand: string;
    };
  }>;
}

export function listSkills(botId: string): BotSkill[] {
  const rows = db()
    .prepare('SELECT * FROM bot_skills WHERE bot_id = ? ORDER BY position ASC')
    .all(botId) as Row[];
  return rows.map(skillFromRow);
}

export function createBot(input: CreateBotInput): Bot {
  ensureOrgDefaults();
  const id = uid('bot');
  const at = now();
  const orgId = input.orgId || activeOrganizationId();
  const teamId = input.teamId === undefined
    ? defaultTeamFor(orgId)?.id ?? null
    : input.teamId;
  if (teamId) {
    const team = getTeam(teamId);
    if (!team || team.orgId !== orgId) throw new Error('Team must belong to this organization');
  }
  const tools = (input.tools ?? [...BOT_TOOLS]).filter((tool): tool is string =>
    (BOT_TOOLS as readonly string[]).includes(tool),
  );
  db()
    .prepare(
      `INSERT INTO bots
       (id, name, role, avatar_seed, instructions, provider, model, base_url, autonomy, tools, status, activity, org_id, team_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', 'Ready for a task', ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.name,
      input.role,
      input.avatarSeed,
      input.instructions ?? '',
      input.provider ?? 'nearai',
      input.model ?? 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
      input.baseUrl ?? '',
      input.autonomy ?? 'approve',
      JSON.stringify(tools),
      orgId,
      teamId,
      at,
      at,
    );

  (input.skills ?? []).forEach((skill, index) => {
    db()
      .prepare(
        `INSERT INTO bot_skills
         (id, bot_id, name, description, instructions, tools, position, source_slug, source_author, source_license, source_category, source_url, mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        uid('skill'),
        id,
        skill.name,
        skill.description,
        skill.instructions,
        JSON.stringify(skill.tools ?? []),
        index,
        skill.source?.slug ?? null,
        skill.source?.author ?? null,
        skill.source?.license ?? null,
        skill.source?.category ?? null,
        skill.source?.sourceUrl ?? null,
        skill.mode ?? 'inline',
      );
  });

  fs.mkdirSync(workspaceRoot(id), { recursive: true });
  fs.writeFileSync(
    `${workspaceRoot(id)}/README.md`,
    `# ${input.name}\n\n${input.role}\n\nThis directory is the bot's workspace. Everything the agent reads and writes stays here.\n`,
  );
  if (teamId) {
    const team = getTeam(teamId);
    const lead = team?.leadBotId ? getBot(team.leadBotId) : null;
    if (team && (!lead || lead.teamId !== teamId)) {
      db().prepare('UPDATE teams SET lead_bot_id = ?, updated_at = ? WHERE id = ?').run(id, now(), teamId);
    }
  }
  return getBot(id)!;
}

export function updateBot(
  id: string,
  patch: Partial<
    Pick<
      Bot,
      | 'name'
      | 'role'
      | 'avatarSeed'
      | 'instructions'
      | 'provider'
      | 'model'
      | 'baseUrl'
      | 'autonomy'
      | 'tools'
      | 'dailyTokenCap'
      | 'status'
      | 'activity'
    >
  >,
): Bot | null {
  const current = getBot(id);
  if (!current) return null;
  const next = { ...current, ...patch };
  db()
    .prepare(
      `UPDATE bots SET name = ?, role = ?, avatar_seed = ?, instructions = ?, provider = ?, model = ?,
       base_url = ?, autonomy = ?, tools = ?, daily_token_cap = ?, status = ?, activity = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      next.name,
      next.role,
      next.avatarSeed,
      next.instructions,
      next.provider,
      next.model,
      next.baseUrl,
      next.autonomy,
      JSON.stringify(next.tools),
      next.dailyTokenCap ?? 0,
      next.status,
      next.activity,
      now(),
      id,
    );
  return getBot(id);
}

export function setBotState(id: string, status: BotStatus, activity: string): void {
  db()
    .prepare('UPDATE bots SET status = ?, activity = ?, updated_at = ? WHERE id = ?')
    .run(status, activity, now(), id);
}

export function replaceSkills(
  botId: string,
  skills: Array<{
    name: string;
    description: string;
    instructions: string;
    tools?: string[];
    mode?: 'inline' | 'on_demand';
    source?: {
      slug: string;
      author: string;
      license: string;
      category: string;
      sourceUrl: string;
      installCommand: string;
    };
  }>,
): void {
  db().prepare('DELETE FROM bot_skills WHERE bot_id = ?').run(botId);
  skills.forEach((skill, index) => {
    db()
      .prepare(
        `INSERT INTO bot_skills
         (id, bot_id, name, description, instructions, tools, position, source_slug, source_author, source_license, source_category, source_url, mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        uid('skill'),
        botId,
        skill.name,
        skill.description,
        skill.instructions,
        JSON.stringify(skill.tools ?? []),
        index,
        skill.source?.slug ?? null,
        skill.source?.author ?? null,
        skill.source?.license ?? null,
        skill.source?.category ?? null,
        skill.source?.sourceUrl ?? null,
        skill.mode ?? 'inline',
      );
  });
}

export function deleteBot(id: string): void {
  const bot = getBot(id);
  if (!bot) return;
  const team = bot.teamId ? getTeam(bot.teamId) : null;
  // Keep the bot row as a tombstone so shared team messages, runs and team
  // tasks are not removed by the member foreign key cascade. Direct chat data
  // is still cleared because the operator asked to delete the agent.
  db()
    .prepare('DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE bot_id = ? AND team_id IS NULL)')
    .run(id);
  db().prepare('DELETE FROM approvals WHERE bot_id = ?').run(id);
  db().prepare('DELETE FROM schedules WHERE bot_id = ?').run(id);
  db().prepare('DELETE FROM bot_message_queue WHERE bot_id = ?').run(id);
  deleteMailForBot(id);
  db().prepare('DELETE FROM bot_skills WHERE bot_id = ?').run(id);
  db().prepare('DELETE FROM tasks WHERE bot_id = ? AND team_id IS NULL').run(id);
  db().prepare('DELETE FROM messages WHERE bot_id = ? AND team_id IS NULL').run(id);
  db().prepare('DELETE FROM runs WHERE bot_id = ? AND team_id IS NULL').run(id);
  db()
    .prepare("UPDATE bots SET deleted_at = ?, team_id = NULL, status = 'idle', activity = 'Deleted', updated_at = ? WHERE id = ?")
    .run(now(), now(), id);
  if (team?.leadBotId === id) {
    const next = listTeamMembers(team.id)[0];
    db().prepare('UPDATE teams SET lead_bot_id = ? WHERE id = ?').run(next?.id ?? null, team.id);
  }
  deleteSetting(`queue_paused:${id}`);
  fs.rmSync(workspaceRoot(id), { recursive: true, force: true });
}

// --------------------------------------------------------------------- tasks

export function listTasks(botId: string): Task[] {
  const rows = db()
    .prepare('SELECT * FROM tasks WHERE bot_id = ? AND team_id IS NULL ORDER BY created_at ASC')
    .all(botId) as Row[];
  return rows.map(taskFromRow);
}

export function getTask(id: string): Task | null {
  const row = db().prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined;
  return row ? taskFromRow(row) : null;
}

export function createTask(input: {
  botId: string;
  title: string;
  detail?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  teamId?: string | null;
  assigneeBotId?: string | null;
}): Task {
  const id = uid('task');
  const at = now();
  db()
    .prepare(
      `INSERT INTO tasks (id, bot_id, title, detail, status, priority, team_id, assignee_bot_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.botId,
      input.title,
      input.detail ?? '',
      input.status ?? 'pending',
      input.priority ?? 'normal',
      input.teamId ?? null,
      input.assigneeBotId ?? null,
      at,
      at,
    );
  return getTask(id)!;
}

export function updateTask(
  id: string,
  patch: Partial<Pick<Task, 'title' | 'detail' | 'status' | 'priority'>>,
): Task | null {
  const current = getTask(id);
  if (!current) return null;
  const next = { ...current, ...patch };
  db()
    .prepare(
      'UPDATE tasks SET title = ?, detail = ?, status = ?, priority = ?, updated_at = ? WHERE id = ?',
    )
    .run(next.title, next.detail, next.status, next.priority, now(), id);
  return getTask(id);
}

export function deleteTask(id: string): void {
  db().prepare('DELETE FROM tasks WHERE id = ?').run(id);
}

export function taskCounts(botId: string): Record<TaskStatus, number> {
  const counts: Record<TaskStatus, number> = {
    pending: 0,
    in_progress: 0,
    blocked: 0,
    done: 0,
    cancelled: 0,
  };
  const rows = db()
    .prepare('SELECT status, COUNT(*) AS count FROM tasks WHERE bot_id = ? AND team_id IS NULL GROUP BY status')
    .all(botId) as Row[];
  for (const row of rows) {
    const status = str(row.status) as TaskStatus;
    if (status in counts) counts[status] = num(row.count);
  }
  return counts;
}

// ------------------------------------------------------------------ messages

/** Normalise a channel name: lower case, one segment, no leading `#`. */
export function normalizeChannelName(raw: string): string {
  const name = String(raw ?? '')
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
  if (!name) throw new Error('Channel name cannot be empty');
  if (name.length > 40) throw new Error('Channel name must be 40 characters or fewer');
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
    throw new Error('Channel name must start with a letter or number');
  }
  return name;
}

export const GENERAL_CHANNEL = 'general';

/** Find a team's channel by name, or null. */
export function findTeamChannel(teamId: string, name: string): Channel | null {
  const row = db()
    .prepare('SELECT * FROM channels WHERE team_id = ? AND name = ? COLLATE NOCASE')
    .get(teamId, normalizeChannelName(name)) as Row | undefined;
  return row ? channelFromRow(row) : null;
}

/** Find or create a channel with this exact name. Safe to call repeatedly. */
export function ensureTeamChannel(teamId: string, name = GENERAL_CHANNEL): Channel {
  const existing = findTeamChannel(teamId, name);
  if (existing) return existing;
  return createTeamChannel({ teamId, name });
}

/**
 * Guarantee a team has a room without overriding an operator's choice. If
 * `#general` was renamed or archived, the team keeps its first channel instead
 * of silently gaining a second `#general` on the next page load.
 */
export function ensureTeamHasChannel(teamId: string): Channel {
  const all = listTeamChannels(teamId, { includeArchived: true });
  const general = all.find((channel) => channel.name === GENERAL_CHANNEL && !channel.archived);
  if (general) return general;
  const active = all.find((channel) => !channel.archived);
  if (active) return active;
  return createTeamChannel({ teamId, name: GENERAL_CHANNEL });
}

export function createTeamChannel(input: { teamId: string; name: string; leadBotId?: string | null }): Channel {
  const team = getTeam(input.teamId);
  if (!team) throw new Error('Team not found');
  const name = normalizeChannelName(input.name);
  if (findTeamChannel(team.id, name)) throw new Error(`A channel named #${name} already exists`);
  const lead = input.leadBotId && listTeamMembers(team.id).some((bot) => bot.id === input.leadBotId)
    ? input.leadBotId
    : null;
  const id = uid('chan');
  const at = now();
  try {
    db()
      .prepare(
        `INSERT INTO channels (id, team_id, name, lead_bot_id, archived, last_read_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`,
      )
      .run(id, team.id, name, lead, at, at);
  } catch (cause) {
    // The unique index is the real guard: another request may have inserted
    // the same name between the lookup above and this insert.
    if (/UNIQUE|constraint/i.test(cause instanceof Error ? cause.message : '')) {
      throw new Error(`A channel named #${name} already exists`);
    }
    throw cause;
  }
  return getTeamChannel(team.id, id)!;
}

export function getTeamChannel(teamId: string, channelId: string): Channel | null {
  const row = db()
    .prepare('SELECT * FROM channels WHERE id = ? AND team_id = ?')
    .get(channelId, teamId) as Row | undefined;
  return row ? channelFromRow(row) : null;
}

/**
 * Resolve an optional channel id to a concrete channel in this team. An empty
 * id means the team's `#general`, so routes and legacy callers keep working.
 * Returns null when the id belongs to another team or does not exist, which
 * callers must treat as a failed lookup rather than silently rerouting.
 */
export function resolveTeamChannel(teamId: string, channelId?: string | null): Channel | null {
  if (!channelId) {
    const general = findTeamChannel(teamId, GENERAL_CHANNEL);
    if (general && !general.archived) return general;
    return listTeamChannels(teamId)[0] ?? ensureTeamHasChannel(teamId);
  }
  return getTeamChannel(teamId, channelId);
}

export function listTeamChannels(teamId: string, options: { includeArchived?: boolean } = {}): Channel[] {
  const where = options.includeArchived ? 'c.team_id = ?' : 'c.team_id = ? AND c.archived = 0';
  const rows = db()
    .prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM messages m
          WHERE m.channel_id = c.id
            AND m.author_bot_id IS NOT NULL
            AND (c.last_read_at IS NULL OR m.created_at > c.last_read_at)) AS unread
       FROM channels c
       WHERE ${where}
       ORDER BY c.archived ASC, c.created_at ASC, c.name ASC`,
    )
    .all(teamId) as Row[];
  return rows.map(channelFromRow);
}

export function updateTeamChannel(
  teamId: string,
  channelId: string,
  patch: { name?: string; leadBotId?: string | null; archived?: boolean },
): Channel | null {
  const current = getTeamChannel(teamId, channelId);
  if (!current) return null;
  const name = patch.name === undefined ? current.name : normalizeChannelName(patch.name);
  if (name !== current.name && findTeamChannel(teamId, name)) {
    throw new Error(`A channel named #${name} already exists`);
  }
  let lead = patch.leadBotId === undefined ? current.leadBotId : patch.leadBotId;
  if (lead && !listTeamMembers(teamId).some((bot) => bot.id === lead)) lead = null;
  const archived = patch.archived === undefined ? current.archived : patch.archived;
  if (archived && !current.archived) {
    const active = listTeamChannels(teamId);
    if (active.length <= 1) throw new Error('A team needs at least one active channel');
  }
  db()
    .prepare('UPDATE channels SET name = ?, lead_bot_id = ?, archived = ?, updated_at = ? WHERE id = ? AND team_id = ?')
    .run(name, lead, archived ? 1 : 0, now(), channelId, teamId);
  return getTeamChannel(teamId, channelId);
}

/**
 * The lead a message posted here should route to: the channel override when it
 * still names a member, otherwise the team lead. Null when neither exists.
 */
export function channelLead(teamId: string, channel: Channel | null): string | null {
  const team = getTeam(teamId);
  const members = listTeamMembers(teamId);
  if (channel?.leadBotId && members.some((bot) => bot.id === channel.leadBotId)) {
    return channel.leadBotId;
  }
  if (team?.leadBotId && members.some((bot) => bot.id === team.leadBotId)) return team.leadBotId;
  return members[0]?.id ?? null;
}

/** Mark the operator as having seen this channel. Idempotent, and writes only when something was unread. */
export function markTeamChannelRead(teamId: string, channelId: string): Channel | null {
  const channel = getTeamChannel(teamId, channelId);
  if (!channel) return null;
  const unread = db()
    .prepare(
      `SELECT 1 FROM messages
       WHERE channel_id = ? AND author_bot_id IS NOT NULL
         AND (? IS NULL OR created_at > ?)
       LIMIT 1`,
    )
    .get(channelId, channel.lastReadAt, channel.lastReadAt) as Row | undefined;
  if (!unread) return channel;
  const at = now();
  db().prepare('UPDATE channels SET last_read_at = ?, updated_at = ? WHERE id = ?').run(at, at, channelId);
  return getTeamChannel(teamId, channelId);
}

/**
 * Team history for one channel. Omitted channel means `#general`; there is no
 * "all channels" default, so a forgotten argument can never leak another
 * room's conversation into a run prompt.
 */
export function listTeamMessages(teamId: string, limit = 200, channelId?: string | null): Message[] {
  const channel = resolveTeamChannel(teamId, channelId);
  if (!channel) return [];
  const rows = db()
    .prepare(
      'SELECT * FROM (SELECT * FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC',
    )
    .all(channel.id, limit) as Row[];
  // Include tombstoned authors so historical team messages keep their names
  // after a member is deleted.
  const authorRows = db().prepare('SELECT id, name, avatar_seed FROM bots').all() as Row[];
  const authors = new Map(
    authorRows.map((author) => [str(author.id), { name: str(author.name), avatarSeed: str(author.avatar_seed) }]),
  );
  return rows.map((row) => {
    const message = messageFromRow(row);
    const author = message.authorBotId ? authors.get(message.authorBotId) : null;
    return author
      ? { ...message, authorName: author.name, authorAvatarSeed: author.avatarSeed }
      : message;
  });
}

export function listMessages(botId: string, limit = 200): Message[] {
  const rows = db()
    .prepare(
      'SELECT * FROM (SELECT * FROM messages WHERE bot_id = ? AND team_id IS NULL ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC',
    )
    .all(botId, limit) as Row[];
  return rows.map(messageFromRow);
}

export function updateApprovalToolCall(
  runId: string,
  approvalId: string,
  patch: Partial<Pick<ToolCallView, 'status' | 'result' | 'stdout' | 'stderr' | 'outputTruncated'>>,
): void {
  const rows = db()
    .prepare('SELECT id, tool_calls FROM messages WHERE run_id = ?')
    .all(runId) as Row[];
  for (const row of rows) {
    const calls = parseJson<ToolCallView[]>(row.tool_calls, []);
    const index = calls.findIndex((call) => call.approvalId === approvalId);
    if (index < 0) continue;
    calls[index] = { ...calls[index], ...patch };
    db().prepare('UPDATE messages SET tool_calls = ? WHERE id = ?').run(JSON.stringify(calls), str(row.id));
    return;
  }
}

export function addMessage(input: {
  botId: string;
  runId?: string | null;
  role: Message['role'];
  content: string;
  toolCalls?: ToolCallView[];
  teamId?: string | null;
  channelId?: string | null;
  authorBotId?: string | null;
  attachments?: Attachment[];
}): Message {
  const id = uid('msg');
  const teamId = input.teamId ?? null;
  // A team message always belongs to one room. Omitting the channel means
  // `#general`; an id from another team is a programming error, not a reason
  // to silently post into the wrong conversation.
  const channel = teamId ? resolveTeamChannel(teamId, input.channelId) : null;
  if (teamId && !channel) throw new Error('Channel not found for this team');
  const channelId = channel?.id ?? null;
  const authorBotId = input.authorBotId ?? (input.role === 'assistant' ? input.botId : null);
  const attachments = input.attachments ?? [];
  const at = now();
  db()
    .prepare(
      'INSERT INTO messages (id, bot_id, run_id, role, content, tool_calls, team_id, channel_id, author_bot_id, attachments, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      id,
      input.botId,
      input.runId ?? null,
      input.role,
      input.content,
      JSON.stringify(input.toolCalls ?? []),
      teamId,
      channelId,
      authorBotId,
      JSON.stringify(attachments),
      at,
    );
  return {
    id,
    botId: input.botId,
    runId: input.runId ?? null,
    role: input.role,
    content: input.content,
    toolCalls: input.toolCalls ?? [],
    teamId,
    channelId,
    authorBotId,
    attachments,
    createdAt: at,
  };
}

export function clearMessages(botId: string): void {
  db().prepare('DELETE FROM messages WHERE bot_id = ?').run(botId);
}

export interface MessageSearchHit {
  message: Message;
  botName: string;
  snippet: string;
}

/** Escape LIKE wildcards so a query of "50%" is literal, not "anything". */
function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** A window of text around the first match, with the term intact. */
export function snippetAround(content: string, query: string, radius = 60): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const at = flat.toLowerCase().indexOf(query.toLowerCase());
  if (at === -1) return flat.slice(0, radius * 2);
  const start = Math.max(0, at - radius);
  const end = Math.min(flat.length, at + query.length + radius);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/**
 * Search message content. Scoped to one bot when `botId` is given, otherwise
 * across every bot the operator can see — which, today, is all of them.
 */
/**
 * Search message text, always inside one organization.
 *
 * Organizations are data partitions: a search that spans them would surface
 * another organization's conversation while the sidebar says the operator is
 * in a different one. Callers may narrow to a bot, never widen past the org.
 */
export function searchMessages(
  query: string,
  options: { botId?: string; orgId?: string; limit?: number } = {},
): MessageSearchHit[] {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const params: Array<string | number> = [likePattern(trimmed)];
  let where = "m.content LIKE ? ESCAPE '\\' AND b.org_id = ?";
  params.push(options.orgId ?? activeOrganizationId());
  if (options.botId) {
    where += ' AND m.bot_id = ?';
    params.push(options.botId);
  }
  params.push(limit);
  const rows = db()
    .prepare(
      `SELECT m.*, b.name AS bot_name
       FROM messages m LEFT JOIN bots b ON b.id = m.bot_id
       WHERE ${where}
       ORDER BY m.created_at DESC, m.rowid DESC
       LIMIT ?`,
    )
    .all(...params) as Row[];
  return rows.map((row) => ({
    message: messageFromRow(row),
    botName: str(row.bot_name, 'Unknown agent'),
    snippet: snippetAround(str(row.content), trimmed),
  }));
}

// ---------------------------------------------------------------------- runs

export function createRun(
  botId: string,
  trigger = 'chat',
  teamId?: string | null,
  channelId?: string | null,
): Run {
  const id = uid('run');
  const channel = teamId ? resolveTeamChannel(teamId, channelId) : null;
  if (teamId && !channel) throw new Error('Channel not found for this team');
  db()
    .prepare(
      `INSERT INTO runs (id, bot_id, trigger, status, summary, error, team_id, channel_id, started_at)
       VALUES (?, ?, ?, 'running', '', '', ?, ?, ?)`,
    )
    .run(id, botId, trigger, teamId ?? null, channel?.id ?? null, now());
  const row = db().prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row;
  return runFromRow(row);
}

export interface RunUsageUpdate {
  provider?: string | null;
  modelId?: string | null;
  usage?: TokenUsage | null;
}

/**
 * Records which model served a run and what the provider reported for tokens.
 * Prices are not stored: the app has no reliable offline price table, and a
 * guessed cost is worse than no cost.
 */
export function recordRunUsage(id: string, update: RunUsageUpdate): void {
  const usage = update.usage ?? null;
  db()
    .prepare(
      `UPDATE runs SET provider = ?, model_id = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?
       WHERE id = ?`,
    )
    .run(
      update.provider ?? null,
      update.modelId ?? null,
      usage?.inputTokens ?? null,
      usage?.outputTokens ?? null,
      usage?.totalTokens ?? null,
      id,
    );
}

export function finishRun(
  id: string,
  status: RunStatus,
  summary = '',
  error = '',
): void {
  db()
    .prepare('UPDATE runs SET status = ?, summary = ?, error = ?, ended_at = ? WHERE id = ?')
    .run(status, summary, error, now(), id);
}

/**
 * A run paused in `waiting_approval` is finalized by the manager, so approving
 * its last action never updates the row. Close it here; a run that is still
 * `running` keeps its status because its own finalize will decide it.
 */
export function settleRunAfterApproval(
  runId: string,
  summary: string,
  outcome: 'done' | 'failed' = 'done',
): void {
  const run = getRun(runId);
  if (!run || run.status !== 'waiting_approval') return;
  const pending = db()
    .prepare("SELECT COUNT(*) AS count FROM approvals WHERE run_id = ? AND status = 'pending'")
    .get(runId) as Row;
  if (num(pending.count) > 0) return;
  finishRun(runId, outcome, summary.slice(0, 300), outcome === 'failed' ? 'Approved action failed' : '');
}

export function listRuns(botId: string, limit = 12): Run[] {
  const rows = db()
    .prepare('SELECT * FROM runs WHERE bot_id = ? ORDER BY started_at DESC LIMIT ?')
    .all(botId, limit) as Row[];
  return rows.map(runFromRow);
}

export function getRun(id: string): Run | null {
  const row = db().prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined;
  return row ? runFromRow(row) : null;
}

/**
 * Called once when the Node sidecar boots. Agent loops cannot survive a process
 * restart, so running rows become failed; waiting_approval stays valid because
 * the approval action already exists in SQLite.
 */
export function markInterruptedRuns(): Array<{
  id: string;
  botId: string;
  teamId: string | null;
  channelId: string | null;
}> {
  const rows = db()
    .prepare("SELECT id, bot_id, team_id, channel_id FROM runs WHERE status IN ('queued', 'running')")
    .all() as Row[];
  if (rows.length > 0) {
    db()
      .prepare(
        "UPDATE runs SET status = 'failed', error = ?, ended_at = ? WHERE status IN ('queued', 'running')",
      )
      .run('Server restarted before the run finished.', now());
  }
  return rows.map((row) => ({
    id: str(row.id),
    botId: str(row.bot_id),
    teamId: (row.team_id as string | null) ?? null,
    channelId: (row.channel_id as string | null) ?? null,
  }));
}

// ------------------------------------------------------------------ schedules

export const MAX_SCHEDULES_PER_BOT = 10;

export class ScheduleLimitError extends Error {
  constructor() {
    super(`At most ${MAX_SCHEDULES_PER_BOT} schedules are allowed per bot`);
  }
}

export interface CreateScheduleInput {
  botId: string;
  channelId?: string | null;
  prompt: string;
  interval: ScheduleInterval;
  hour?: number;
  minute?: number;
  weekday?: number;
  enabled?: boolean;
  nextRunAt: string;
}

export function listSchedules(botId: string): Schedule[] {
  const rows = db()
    .prepare('SELECT * FROM schedules WHERE bot_id = ? ORDER BY next_run_at ASC, created_at ASC')
    .all(botId) as Row[];
  return rows.map(scheduleFromRow);
}

export function getSchedule(id: string): Schedule | null {
  const row = db().prepare('SELECT * FROM schedules WHERE id = ?').get(id) as Row | undefined;
  return row ? scheduleFromRow(row) : null;
}

export function countSchedules(botId: string): number {
  const row = db()
    .prepare('SELECT COUNT(*) AS count FROM schedules WHERE bot_id = ?')
    .get(botId) as Row;
  return num(row.count);
}

export function createSchedule(input: CreateScheduleInput): Schedule {
  if (!getBot(input.botId)) throw new Error('Bot not found');
  if (countSchedules(input.botId) >= MAX_SCHEDULES_PER_BOT) throw new ScheduleLimitError();
  const id = uid('sched');
  const at = now();
  db()
    .prepare(
      `INSERT INTO schedules
       (id, bot_id, channel_id, prompt, interval, hour, minute, weekday, enabled, last_run_at, next_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    )
    .run(
      id,
      input.botId,
      input.channelId ?? null,
      input.prompt,
      input.interval,
      input.hour ?? 9,
      input.minute ?? 0,
      input.weekday ?? 1,
      input.enabled === false ? 0 : 1,
      input.nextRunAt,
      at,
      at,
    );
  return getSchedule(id)!;
}

export function updateSchedule(
  id: string,
  patch: Partial<
    Pick<Schedule, 'prompt' | 'interval' | 'hour' | 'minute' | 'weekday' | 'enabled' | 'nextRunAt'>
  >,
): Schedule | null {
  const current = getSchedule(id);
  if (!current) return null;
  const next = { ...current, ...patch };
  db()
    .prepare(
      `UPDATE schedules SET prompt = ?, interval = ?, hour = ?, minute = ?, weekday = ?, enabled = ?,
       next_run_at = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      next.prompt,
      next.interval,
      next.hour,
      next.minute,
      next.weekday,
      next.enabled ? 1 : 0,
      next.nextRunAt,
      now(),
      id,
    );
  return getSchedule(id);
}

export function deleteSchedule(id: string): boolean {
  const result = db().prepare('DELETE FROM schedules WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function setScheduleNextRun(id: string, nextRunAt: string): void {
  db().prepare('UPDATE schedules SET next_run_at = ?, updated_at = ? WHERE id = ?').run(nextRunAt, now(), id);
}

export function setScheduleLastRun(id: string, lastRunAt: string): void {
  db().prepare('UPDATE schedules SET last_run_at = ?, updated_at = ? WHERE id = ?').run(lastRunAt, now(), id);
}

/**
 * Enabled schedules whose slot has arrived. A deleted bot's schedules are
 * excluded here so a tombstone cannot keep firing.
 */
export function listDueSchedules(nowIso: string): Schedule[] {
  const rows = db()
    .prepare(
      `SELECT s.* FROM schedules s
       JOIN bots b ON b.id = s.bot_id
       WHERE s.enabled = 1 AND s.next_run_at <= ? AND b.deleted_at IS NULL
       ORDER BY s.next_run_at ASC, s.created_at ASC`,
    )
    .all(nowIso) as Row[];
  return rows.map(scheduleFromRow);
}

// ---------------------------------------------------------------------- usage

/** Local midnight as an ISO UTC string, so it compares with stored run times. */
function localDayStart(at: Date): string {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).toISOString();
}

export function localDayKey(at: Date): string {
  const month = String(at.getMonth() + 1).padStart(2, '0');
  const day = String(at.getDate()).padStart(2, '0');
  return `${at.getFullYear()}-${month}-${day}`;
}

/**
 * Tokens spent by one bot since local midnight. This is the cap's input; a
 * running run has not been recorded yet, so the manager adds its live usage.
 */
export function todayTokensForBot(botId: string, at: Date = new Date()): number {
  const row = db()
    .prepare(
      `SELECT COALESCE(SUM(total_tokens), 0) AS tokens
       FROM runs WHERE bot_id = ? AND started_at >= ?`,
    )
    .get(botId, localDayStart(at)) as Row;
  return num(row.tokens);
}

export interface UsageSummaryOptions {
  days?: number;
  orgId?: string;
  now?: Date;
}

/**
 * Local-day token totals for the active organization. Runs with no reported
 * usage count as zero tokens but still count as runs. Days are returned oldest
 * first, including empty days, so a chart does not have gaps.
 */
export function usageSummary(options: UsageSummaryOptions = {}): UsageSummary {
  const at = options.now ?? new Date();
  const requested = Number.isFinite(options.days) ? Math.trunc(options.days as number) : 7;
  const days = Math.min(30, Math.max(1, requested));
  const orgId = options.orgId ?? activeOrganizationId();
  const windowStart = new Date(at.getFullYear(), at.getMonth(), at.getDate() - (days - 1));

  const rows = db()
    .prepare(
      `SELECT date(r.started_at, 'localtime') AS day,
              COALESCE(SUM(r.input_tokens), 0) AS input_tokens,
              COALESCE(SUM(r.output_tokens), 0) AS output_tokens,
              COALESCE(SUM(r.total_tokens), 0) AS total_tokens,
              COUNT(*) AS runs
       FROM runs r
       JOIN bots b ON b.id = r.bot_id
       WHERE b.org_id = ? AND r.started_at >= ?
       GROUP BY day`,
    )
    .all(orgId, windowStart.toISOString()) as Row[];

  const byDay = new Map<string, UsageDay>();
  for (const row of rows) {
    const date = str(row.day);
    byDay.set(date, {
      date,
      inputTokens: num(row.input_tokens),
      outputTokens: num(row.output_tokens),
      totalTokens: num(row.total_tokens),
      runs: num(row.runs),
    });
  }

  const emptyDay = (date: string): UsageDay => ({
    date,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    runs: 0,
  });
  const dayList: UsageDay[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = localDayKey(new Date(at.getFullYear(), at.getMonth(), at.getDate() - offset));
    dayList.push(byDay.get(date) ?? emptyDay(date));
  }
  const today = dayList[dayList.length - 1] ?? emptyDay(localDayKey(at));

  const botRows = db()
    .prepare(
      `SELECT r.bot_id AS bot_id, COALESCE(SUM(r.total_tokens), 0) AS tokens,
              COUNT(*) AS runs
       FROM runs r
       JOIN bots b ON b.id = r.bot_id
       WHERE b.org_id = ? AND b.deleted_at IS NULL AND r.started_at >= ?
       GROUP BY r.bot_id`,
    )
    .all(orgId, localDayStart(at)) as Row[];
  const todayByBot = new Map(
    botRows.map((row) => [str(row.bot_id), { tokens: num(row.tokens), runs: num(row.runs) }]),
  );

  const bots: BotUsage[] = listBots(orgId).map((bot) => {
    const entry = todayByBot.get(bot.id);
    const todayTokens = entry?.tokens ?? 0;
    const cap = bot.dailyTokenCap ?? 0;
    return {
      botId: bot.id,
      name: bot.name,
      todayTokens,
      runsToday: entry?.runs ?? 0,
      cap,
      capped: cap > 0 && todayTokens >= cap,
    };
  });

  return { today, days: dayList, bots };
}

// --------------------------------------------------------------------- queue

export function listQueue(botId: string): QueuedMessage[] {
  const rows = db()
    .prepare(
      'SELECT * FROM bot_message_queue WHERE bot_id = ? AND team_id IS NULL ORDER BY position ASC, created_at ASC',
    )
    .all(botId) as Row[];
  return rows.map(queuedFromRow);
}

export function enqueueMessage(
  botId: string,
  content: string,
  teamId?: string | null,
  handoffDepth = 0,
  channelId?: string | null,
): QueuedMessage {
  const id = uid('queue');
  const at = now();
  const channel = teamId ? resolveTeamChannel(teamId, channelId) : null;
  if (teamId && !channel) throw new Error('Channel not found for this team');
  const positionRow = db()
    .prepare('SELECT COALESCE(MAX(position), 0) AS position FROM bot_message_queue WHERE bot_id = ?')
    .get(botId) as Row;
  db()
    .prepare(
      'INSERT INTO bot_message_queue (id, bot_id, content, position, team_id, channel_id, handoff_depth, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, botId, content, num(positionRow.position) + 1, teamId ?? null, channel?.id ?? null, handoffDepth, at);
  return {
    id,
    botId,
    content,
    teamId: teamId ?? null,
    channelId: channel?.id ?? null,
    handoffDepth,
    createdAt: at,
  };
}

export function dequeueMessage(botId: string): QueuedMessage | null {
  const row = db()
    .prepare(
      'SELECT * FROM bot_message_queue WHERE bot_id = ? ORDER BY position ASC, created_at ASC LIMIT 1',
    )
    .get(botId) as Row | undefined;
  if (!row) return null;
  db().prepare('DELETE FROM bot_message_queue WHERE id = ?').run(str(row.id));
  return queuedFromRow(row);
}

export function reorderQueue(botId: string, ids: string[]): QueuedMessage[] {
  const queue = listQueue(botId);
  const own = new Set(queue.map((item) => item.id));
  if (
    ids.length !== queue.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !own.has(id))
  ) {
    return queue;
  }
  db().exec('BEGIN');
  try {
    ids.forEach((id, index) => {
      db()
        .prepare('UPDATE bot_message_queue SET position = ? WHERE id = ? AND bot_id = ?')
        .run(index + 1, id, botId);
    });
    db().exec('COMMIT');
  } catch (error) {
    db().exec('ROLLBACK');
    throw error;
  }
  return listQueue(botId);
}

export function isQueuePaused(botId: string): boolean {
  return getSetting(`queue_paused:${botId}`) === '1';
}

export function setQueuePaused(botId: string, paused: boolean): void {
  if (paused) setSetting(`queue_paused:${botId}`, '1');
  else deleteSetting(`queue_paused:${botId}`);
}

export function removeQueuedMessage(id: string, botId: string): boolean {
  const result = db()
    .prepare('DELETE FROM bot_message_queue WHERE id = ? AND bot_id = ?')
    .run(id, botId);
  return Number(result.changes) > 0;
}

export function clearQueue(botId: string): number {
  const result = db().prepare('DELETE FROM bot_message_queue WHERE bot_id = ?').run(botId);
  return Number(result.changes);
}

export function clearQueueScope(
  botId: string,
  teamId: string | null,
  channelId?: string | null,
): number {
  const result = teamId
    ? channelId
      ? db()
          .prepare('DELETE FROM bot_message_queue WHERE bot_id = ? AND team_id = ? AND channel_id = ?')
          .run(botId, teamId, channelId)
      : db().prepare('DELETE FROM bot_message_queue WHERE bot_id = ? AND team_id = ?').run(botId, teamId)
    : db().prepare('DELETE FROM bot_message_queue WHERE bot_id = ? AND team_id IS NULL').run(botId);
  return Number(result.changes);
}

export function queueCount(botId: string): number {
  const row = db()
    .prepare('SELECT COUNT(*) AS count FROM bot_message_queue WHERE bot_id = ?')
    .get(botId) as Row;
  return num(row.count);
}

export function queueCountAll(): number {
  const row = db().prepare('SELECT COUNT(*) AS count FROM bot_message_queue').get() as Row;
  return num(row.count);
}

export function pendingApprovalCount(botId: string): number {
  const row = db()
    .prepare("SELECT COUNT(*) AS count FROM approvals WHERE bot_id = ? AND status = 'pending'")
    .get(botId) as Row;
  return num(row.count);
}

// ----------------------------------------------------------------- approvals

export function createApproval(input: {
  botId: string;
  runId: string;
  toolName: string;
  args: Record<string, unknown>;
  summary: string;
}): Approval {
  const id = uid('appr');
  db()
    .prepare(
      `INSERT INTO approvals (id, bot_id, run_id, tool_name, args, summary, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .run(
      id,
      input.botId,
      input.runId,
      input.toolName,
      JSON.stringify(input.args),
      input.summary,
      now(),
    );
  const row = db().prepare('SELECT * FROM approvals WHERE id = ?').get(id) as Row;
  return approvalFromRow(row);
}

export function getApproval(id: string): Approval | null {
  const row = db().prepare('SELECT * FROM approvals WHERE id = ?').get(id) as Row | undefined;
  return row ? approvalFromRow(row) : null;
}

export function listApprovals(botId: string, status?: Approval['status']): Approval[] {
  const rows = status
    ? (db()
        .prepare('SELECT * FROM approvals WHERE bot_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50')
        .all(botId, status) as Row[])
    : (db()
        .prepare('SELECT * FROM approvals WHERE bot_id = ? ORDER BY created_at DESC LIMIT 50')
        .all(botId) as Row[]);
  return rows.map(approvalFromRow);
}

/**
 * Atomically move a pending approval to a decision. Returns false when another
 * request already claimed it, so two clicks (or a retry racing the first
 * request) can never execute the same stored action twice.
 */
export function claimApproval(id: string, status: 'approved' | 'rejected'): boolean {
  const result = db()
    .prepare("UPDATE approvals SET status = ? WHERE id = ? AND status = 'pending'")
    .run(status, id);
  return Number(result.changes) === 1;
}

export function resolveApproval(id: string, status: 'approved' | 'rejected', result: unknown): void {
  db()
    .prepare('UPDATE approvals SET status = ?, result = ?, resolved_at = ? WHERE id = ?')
    .run(status, JSON.stringify(result ?? null), now(), id);
}


// ---------------------------------------------------- organizations & teams

function organizationFromRow(row: Row): Organization {
  return {
    id: str(row.id),
    name: str(row.name),
    slug: str(row.slug),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function teamFromRow(row: Row): Team {
  return {
    id: str(row.id),
    orgId: str(row.org_id),
    name: str(row.name),
    description: str(row.description),
    avatarSeed: str(row.avatar_seed, row.id as string),
    leadBotId: (row.lead_bot_id as string | null) ?? null,
    workspaceMode: (str(row.workspace_mode, 'per_agent') as TeamWorkspaceMode) === 'shared' ? 'shared' : 'per_agent',
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
    memberCount: row.member_count === undefined ? undefined : num(row.member_count),
  };
}

function defaultTeamFor(orgId: string): Team | null {
  const row = db()
    .prepare('SELECT * FROM teams WHERE org_id = ? ORDER BY created_at ASC LIMIT 1')
    .get(orgId) as Row | undefined;
  return row ? teamFromRow(row) : null;
}

export function ensureOrgDefaults(): { orgId: string; teamId: string } {
  let orgRow = db().prepare('SELECT * FROM organizations ORDER BY created_at ASC LIMIT 1').get() as Row | undefined;
  if (!orgRow) {
    const at = now();
    const orgId = 'org_local';
    db().prepare('INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(orgId, 'Local workspace', 'local', at, at);
    orgRow = db().prepare('SELECT * FROM organizations WHERE id = ?').get(orgId) as Row;
  }
  const orgId = str(orgRow.id);
  const active = getSetting('active_org_id');
  if (!active || !db().prepare('SELECT 1 FROM organizations WHERE id = ?').get(active)) {
    setSetting('active_org_id', orgId);
  }
  let team = defaultTeamFor(orgId);
  if (!team) {
    const at = now();
    const teamId = 'team_crew';
    db().prepare(
      `INSERT INTO teams (id, org_id, name, description, avatar_seed, lead_bot_id, workspace_mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, 'per_agent', ?, ?)`,
    ).run(teamId, orgId, 'Crew', 'The default team for local agents.', 'crew-default', at, at);
    team = getTeam(teamId);
  }
  if (!team) throw new Error('Could not create the default team');
  ensureTeamHasChannel(team.id);
  // Only backfill legacy bots once. An operator can intentionally leave an
  // agent unassigned after deleting a team, and that must not be undone on the
  // next page load.
  if (!getSetting('org_initialized')) {
    db().prepare('UPDATE bots SET org_id = ?, team_id = COALESCE(team_id, ?) WHERE org_id IS NULL AND deleted_at IS NULL').run(orgId, team.id);
    db().prepare('UPDATE bots SET team_id = ? WHERE org_id = ? AND team_id IS NULL AND deleted_at IS NULL').run(team.id, orgId);
    setSetting('org_initialized', '1');
  }
  const validLead = team.leadBotId
    ? db().prepare('SELECT id FROM bots WHERE id = ? AND team_id = ? AND deleted_at IS NULL').get(team.leadBotId, team.id) as Row | undefined
    : undefined;
  if (!validLead) {
    const lead = db().prepare('SELECT id FROM bots WHERE team_id = ? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1').get(team.id) as Row | undefined;
    db().prepare('UPDATE teams SET lead_bot_id = ?, updated_at = ? WHERE id = ?').run(lead ? str(lead.id) : null, now(), team.id);
  }
  return { orgId, teamId: team.id };
}

export function activeOrganizationId(): string {
  const fallback = ensureOrgDefaults().orgId;
  const active = getSetting('active_org_id');
  if (active && db().prepare('SELECT 1 FROM organizations WHERE id = ?').get(active)) return active;
  return fallback;
}

export function listOrganizations(): Organization[] {
  ensureOrgDefaults();
  return (db().prepare('SELECT * FROM organizations ORDER BY created_at ASC').all() as Row[]).map(organizationFromRow);
}

export function getOrganization(id: string): Organization | null {
  const row = db().prepare('SELECT * FROM organizations WHERE id = ?').get(id) as Row | undefined;
  return row ? organizationFromRow(row) : null;
}

export function setActiveOrganization(id: string): boolean {
  if (!getOrganization(id)) return false;
  setSetting('active_org_id', id);
  return true;
}

export function createOrganization(name: string): Organization {
  ensureOrgDefaults();
  const id = uid('org');
  const at = now();
  const slugBase = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';
  let slug = slugBase;
  let suffix = 1;
  while (db().prepare('SELECT 1 FROM organizations WHERE slug = ?').get(slug)) slug = `${slugBase}-${suffix++}`;
  db().prepare('INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, slug, at, at);
  const teamId = uid('team');
  db().prepare(
    `INSERT INTO teams (id, org_id, name, description, avatar_seed, lead_bot_id, workspace_mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'per_agent', ?, ?)`,
  ).run(teamId, id, 'Crew', 'The default team for this organization.', 'crew-default', at, at);
  ensureTeamChannel(teamId);
  setSetting('active_org_id', id);
  return getOrganization(id)!;
}

export function updateOrganization(id: string, name: string): Organization | null {
  const current = getOrganization(id);
  if (!current) return null;
  db().prepare('UPDATE organizations SET name = ?, updated_at = ? WHERE id = ?').run(name, now(), id);
  return getOrganization(id);
}

export function listTeams(orgId = activeOrganizationId()): Team[] {
  ensureOrgDefaults();
  const rows = db()
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM bots b WHERE b.team_id = t.id AND b.deleted_at IS NULL) AS member_count
       FROM teams t WHERE t.org_id = ? ORDER BY t.created_at ASC`,
    )
    .all(orgId) as Row[];
  return rows.map(teamFromRow);
}

export function getTeamForActiveOrg(id: string): Team | null {
  const team = getTeam(id);
  if (!team || team.orgId !== activeOrganizationId()) return null;
  return team;
}

export function getTeam(id: string): Team | null {
  const row = db()
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM bots b WHERE b.team_id = t.id AND b.deleted_at IS NULL) AS member_count
       FROM teams t WHERE t.id = ?`,
    )
    .get(id) as Row | undefined;
  return row ? teamFromRow(row) : null;
}

export function listTeamMembers(teamId: string): Bot[] {
  const rows = db().prepare('SELECT * FROM bots WHERE team_id = ? AND deleted_at IS NULL ORDER BY created_at ASC').all(teamId) as Row[];
  return rows.map(botFromRow);
}

export function createTeam(input: {
  orgId?: string;
  name: string;
  description?: string;
  avatarSeed?: string;
  leadBotId?: string | null;
  workspaceMode?: TeamWorkspaceMode;
  memberIds?: string[];
}): Team {
  const defaults = ensureOrgDefaults();
  const id = uid('team');
  const at = now();
  const teamOrg = input.orgId || activeOrganizationId() || defaults.orgId;
  const members = (input.memberIds ?? []).filter((botId) => {
    const bot = getBot(botId);
    return bot?.orgId === teamOrg;
  });
  db().prepare(
    `INSERT INTO teams (id, org_id, name, description, avatar_seed, lead_bot_id, workspace_mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    teamOrg,
    input.name,
    input.description ?? '',
    input.avatarSeed || `team-${id.slice(-6)}`,
    null,
    input.workspaceMode === 'shared' ? 'shared' : 'per_agent',
    at,
    at,
  );
  for (const botId of members) {
    assignBotToTeam(botId, id, teamOrg);
  }
  if (input.workspaceMode === 'shared') {
    fs.mkdirSync(teamWorkspaceRoot(id), { recursive: true });
    fs.writeFileSync(`${teamWorkspaceRoot(id)}/README.md`, `# ${input.name}\n\n${input.description || 'Shared team workspace.'}\n`);
  }
  const lead = input.leadBotId && members.includes(input.leadBotId) ? input.leadBotId : members[0] ?? null;
  if (lead) db().prepare('UPDATE teams SET lead_bot_id = ? WHERE id = ?').run(lead, id);
  ensureTeamChannel(id);
  return getTeam(id)!;
}

export function updateTeam(
  id: string,
  patch: Partial<Pick<Team, 'name' | 'description' | 'avatarSeed' | 'leadBotId' | 'workspaceMode'>> & {
    memberIds?: string[];
  },
): Team | null {
  const current = getTeam(id);
  if (!current) return null;
  if (patch.memberIds) {
    const valid = patch.memberIds.filter((botId) => getBot(botId)?.orgId === current.orgId);
    const currentMembers = listTeamMembers(id);
    for (const member of currentMembers) {
      if (!valid.includes(member.id)) assignBotToTeam(member.id, null);
    }
    for (const botId of valid) {
      assignBotToTeam(botId, id, current.orgId);
    }
    if (patch.leadBotId && !valid.includes(patch.leadBotId)) patch.leadBotId = valid[0] ?? null;
  }
  const next = { ...current, ...patch };
  const lead = next.leadBotId && getBot(next.leadBotId)?.teamId === id ? next.leadBotId : null;
  db().prepare(
    'UPDATE teams SET name = ?, description = ?, avatar_seed = ?, lead_bot_id = ?, workspace_mode = ?, updated_at = ? WHERE id = ?',
  ).run(
    next.name,
    next.description,
    next.avatarSeed,
    lead,
    next.workspaceMode,
    now(),
    id,
  );
  const first = listTeamMembers(id)[0];
  if (!lead && first) db().prepare('UPDATE teams SET lead_bot_id = ? WHERE id = ?').run(first.id, id);
  if (next.workspaceMode === 'shared') {
    fs.mkdirSync(teamWorkspaceRoot(id), { recursive: true });
    if (!fs.existsSync(`${teamWorkspaceRoot(id)}/README.md`)) {
      fs.writeFileSync(`${teamWorkspaceRoot(id)}/README.md`, `# ${next.name}\n\n${next.description || 'Shared team workspace.'}\n`);
    }
  }
  return getTeam(id);
}

export function deleteTeam(id: string): void {
  const team = getTeam(id);
  if (!team) return;
  const members = listTeamMembers(id);
  db().prepare('UPDATE bots SET team_id = NULL WHERE team_id = ?').run(id);
  db().prepare('DELETE FROM tasks WHERE team_id = ?').run(id);
  db().prepare('DELETE FROM approvals WHERE run_id IN (SELECT id FROM runs WHERE team_id = ?)').run(id);
  db().prepare('DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE team_id = ?)').run(id);
  db().prepare('DELETE FROM runs WHERE team_id = ?').run(id);
  db().prepare('DELETE FROM messages WHERE team_id = ?').run(id);
  db().prepare('DELETE FROM bot_message_queue WHERE team_id = ?').run(id);
  db().prepare('DELETE FROM channels WHERE team_id = ?').run(id);
  db().prepare('DELETE FROM teams WHERE id = ?').run(id);
  for (const member of members) {
    if (member.status === 'waiting_approval' && pendingApprovalCount(member.id) === 0) {
      setBotState(member.id, 'idle', 'Team deleted');
    }
  }
}

function repairTeamLead(teamId: string, excludedBotId?: string): void {
  const next = db()
    .prepare('SELECT id FROM bots WHERE team_id = ? AND deleted_at IS NULL AND id != ? ORDER BY created_at ASC LIMIT 1')
    .get(teamId, excludedBotId ?? '') as Row | undefined;
  db().prepare('UPDATE teams SET lead_bot_id = ?, updated_at = ? WHERE id = ?').run(
    next ? str(next.id) : null,
    now(),
    teamId,
  );
}

function assignBotToTeam(botId: string, teamId: string | null, expectedOrgId?: string): Bot | null {
  const bot = getBot(botId);
  if (!bot) return null;
  if (!teamId) {
    const oldTeamId = bot.teamId;
    db().prepare('UPDATE bots SET team_id = NULL, updated_at = ? WHERE id = ?').run(now(), botId);
    if (oldTeamId) {
      const old = getTeam(oldTeamId);
      if (old?.leadBotId === botId) repairTeamLead(oldTeamId);
    }
    return getBot(botId);
  }
  const team = getTeam(teamId);
  if (!team || team.orgId !== bot.orgId || (expectedOrgId && team.orgId !== expectedOrgId)) return null;
  const oldTeamId = bot.teamId;
  db().prepare('UPDATE bots SET org_id = ?, team_id = ?, updated_at = ? WHERE id = ?').run(
    team.orgId,
    teamId,
    now(),
    botId,
  );
  if (oldTeamId && oldTeamId !== teamId) {
    const old = getTeam(oldTeamId);
    if (old?.leadBotId === botId) repairTeamLead(oldTeamId);
  }
  const currentLead = team.leadBotId ? getBot(team.leadBotId) : null;
  if (!currentLead || currentLead.teamId !== teamId) {
    db().prepare('UPDATE teams SET lead_bot_id = ?, updated_at = ? WHERE id = ?').run(botId, now(), teamId);
  }
  return getBot(botId);
}

export function moveBotToTeam(botId: string, teamId: string | null): Bot | null {
  return assignBotToTeam(botId, teamId);
}

export function listTeamTasks(teamId: string): Task[] {
  const rows = db()
    .prepare(
      `SELECT * FROM tasks
       WHERE team_id = ? OR bot_id IN (SELECT id FROM bots WHERE team_id = ? AND deleted_at IS NULL)
       ORDER BY created_at ASC`,
    )
    .all(teamId, teamId) as Row[];
  return rows.map(taskFromRow);
}

export function createTeamTask(
  teamId: string,
  input: { title: string; detail?: string; priority?: TaskPriority; status?: TaskStatus; assigneeBotId?: string | null },
): Task {
  const team = getTeam(teamId);
  if (!team) throw new Error('Team not found');
  const members = listTeamMembers(teamId);
  const lead = team.leadBotId && members.some((bot) => bot.id === team.leadBotId) ? team.leadBotId : null;
  const botId = input.assigneeBotId && members.some((bot) => bot.id === input.assigneeBotId)
    ? input.assigneeBotId
    : lead ?? members[0]?.id;
  if (!botId) throw new Error('Add an agent to the team before creating tasks');
  return createTask({
    botId,
    title: input.title,
    detail: input.detail,
    priority: input.priority,
    status: input.status,
    teamId,
    assigneeBotId: botId,
  });
}

export function listTeamRuns(teamId: string, limit = 20): Run[] {
  const rows = db()
    .prepare('SELECT * FROM runs WHERE team_id = ? ORDER BY started_at DESC LIMIT ?')
    .all(teamId, limit) as Row[];
  return rows.map(runFromRow);
}

export function listTeamQueue(teamId: string, channelId?: string | null): QueuedMessage[] {
  const channel = resolveTeamChannel(teamId, channelId);
  if (!channel) return [];
  const rows = db()
    .prepare('SELECT * FROM bot_message_queue WHERE channel_id = ? ORDER BY position ASC, created_at ASC')
    .all(channel.id) as Row[];
  return rows.map(queuedFromRow);
}

export function listTeamApprovals(teamId: string, channelId?: string | null): Approval[] {
  // Omitted channel keeps the legacy team-wide list. A route that shows one
  // conversation passes the channel so another room's pending action is not
  // approved from here by mistake.
  const rows = (channelId
    ? db()
        .prepare(
          `SELECT a.* FROM approvals a
           JOIN runs r ON r.id = a.run_id
           WHERE r.team_id = ? AND r.channel_id = ? AND a.status = 'pending'
           ORDER BY a.created_at DESC`,
        )
        .all(teamId, channelId)
    : db()
        .prepare(
          `SELECT a.* FROM approvals a
           JOIN runs r ON r.id = a.run_id
           WHERE r.team_id = ? AND a.status = 'pending'
           ORDER BY a.created_at DESC`,
        )
        .all(teamId)) as Row[];
  return rows.map(approvalFromRow);
}

// ------------------------------------------------------------------- settings

export function getSetting(key: string): string | null {
  const row = db().prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
  return row ? str(row.value) : null;
}

export function setSetting(key: string, value: string): void {
  db()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}

export function deleteSetting(key: string): void {
  db().prepare('DELETE FROM settings WHERE key = ?').run(key);
}

// ---------------------------------------------------------------- agent mail

function mailFromRow(row: Row): AgentMail {
  return {
    id: str(row.id),
    teamId: (row.team_id as string | null) ?? null,
    fromBotId: str(row.from_bot_id),
    toBotId: str(row.to_bot_id),
    subject: str(row.subject),
    body: str(row.body),
    status: str(row.status, 'sent') as MailStatus,
    inReplyTo: (row.in_reply_to as string | null) ?? null,
    wakeAllowed: row.wake_allowed === undefined ? true : num(row.wake_allowed) === 1,
    createdAt: str(row.created_at),
    deliveredAt: (row.delivered_at as string | null) ?? null,
    readAt: (row.read_at as string | null) ?? null,
    fromName: row.from_name ? str(row.from_name) : undefined,
    toName: row.to_name ? str(row.to_name) : undefined,
  };
}

const MAIL_SELECT = `
  SELECT m.*, f.name AS from_name, t.name AS to_name
  FROM agent_mail m
  LEFT JOIN bots f ON f.id = m.from_bot_id
  LEFT JOIN bots t ON t.id = m.to_bot_id
`;

/**
 * Send an addressed message from one bot to another.
 *
 * Status starts as `sent`. The recipient's inbox marks it `delivered` when one
 * of its runs actually starts (see `deliverPendingMail`), and `read` only when
 * the mail is opened. That keeps the receipt meaningful: a `delivered` row means
 * an agent run picked the work up, not merely that a row was written.
 */
export function sendMail(input: {
  fromBotId: string;
  toBotId: string;
  subject?: string;
  body: string;
  teamId?: string | null;
  inReplyTo?: string | null;
  /** False for mail sent from a woken run, so a wake cannot chain. */
  wakeAllowed?: boolean;
}): AgentMail {
  const id = uid('mail');
  const at = now();
  db()
    .prepare(
      `INSERT INTO agent_mail (id, team_id, from_bot_id, to_bot_id, subject, body, status, in_reply_to, wake_allowed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)`,
    )
    .run(
      id,
      input.teamId ?? null,
      input.fromBotId,
      input.toBotId,
      (input.subject ?? '').slice(0, 200),
      // Cap at the store boundary too: the tool caps it, but an internal caller
      // must not be able to write an unbounded row.
      input.body.slice(0, 4000),
      input.inReplyTo ?? null,
      input.wakeAllowed === false ? 0 : 1,
      at,
    );
  return getMail(id)!;
}

export function getMail(id: string): AgentMail | null {
  const row = db().prepare(`${MAIL_SELECT} WHERE m.id = ?`).get(id) as Row | undefined;
  return row ? mailFromRow(row) : null;
}

export function listMailbox(botId: string, direction: 'inbox' | 'sent' = 'inbox', limit = 50): AgentMail[] {
  const column = direction === 'inbox' ? 'to_bot_id' : 'from_bot_id';
  const rows = db()
    .prepare(`${MAIL_SELECT} WHERE m.${column} = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`)
    .all(botId, limit) as Row[];
  return rows.map(mailFromRow);
}

export function markMailDelivered(botId: string): number {
  const at = now();
  const result = db()
    .prepare("UPDATE agent_mail SET status = 'delivered', delivered_at = ? WHERE to_bot_id = ? AND status = 'sent'")
    .run(at, botId);
  return Number(result.changes ?? 0);
}

export function markMailRead(id: string, botId?: string): AgentMail | null {
  const at = now();
  const current = getMail(id);
  if (!current) return null;
  // When a bot id is given, only that bot's mail can be marked: the route must
  // not let one bot's UI change another bot's receipt state.
  if (botId && current.toBotId !== botId) return null;
  db()
    .prepare(
      "UPDATE agent_mail SET status = 'read', read_at = COALESCE(read_at, ?), delivered_at = COALESCE(delivered_at, ?) WHERE id = ?",
    )
    .run(at, at, id);
  return getMail(id);
}

export function unreadMailCount(botId: string): number {
  const row = db()
    .prepare("SELECT COUNT(*) AS count FROM agent_mail WHERE to_bot_id = ? AND status != 'read'")
    .get(botId) as Row;
  return num(row.count);
}

/** Opt-in per bot: waking spends tokens without the operator asking. */
export function isWakeOnMail(botId: string): boolean {
  return getSetting(`wake_on_mail:${botId}`) === '1';
}

export function setWakeOnMail(botId: string, enabled: boolean): void {
  if (enabled) setSetting(`wake_on_mail:${botId}`, '1');
  else deleteSetting(`wake_on_mail:${botId}`);
}

/** Remove a bot's mail when that bot is deleted. */
export function deleteMailForBot(botId: string): void {
  db().prepare('DELETE FROM agent_mail WHERE to_bot_id = ? OR from_bot_id = ?').run(botId, botId);
}
