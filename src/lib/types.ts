export type BotStatus = 'draft' | 'idle' | 'running' | 'waiting_approval' | 'paused' | 'error';
export type TaskStatus = 'pending' | 'in_progress' | 'blocked' | 'done' | 'cancelled';
export type TaskPriority = 'low' | 'normal' | 'high';
export type RunStatus = 'queued' | 'running' | 'waiting_approval' | 'done' | 'failed' | 'cancelled';
export type Autonomy = 'read_only' | 'approve' | 'auto';
export type ProviderKind = 'nearai' | 'openai' | 'custom' | 'local';
export type TeamWorkspaceMode = 'per_agent' | 'shared';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
}

export interface Team {
  id: string;
  orgId: string;
  name: string;
  description: string;
  avatarSeed: string;
  leadBotId: string | null;
  workspaceMode: TeamWorkspaceMode;
  createdAt: string;
  updatedAt: string;
  memberCount?: number;
}

export interface Channel {
  id: string;
  teamId: string;
  /** Display name without a leading `#`, e.g. `design-review`. */
  name: string;
  /** Overrides the team lead for messages posted in this channel. */
  leadBotId: string | null;
  archived: boolean;
  lastReadAt: string | null;
  /** Messages since `lastReadAt`, filled by listTeamChannels for the operator. */
  unread?: number;
  createdAt: string;
  updatedAt: string;
}

export const BOT_TOOLS = [
  'read_file',
  'write_file',
  'edit_file',
  'list_dir',
  'glob',
  'grep',
  'run_command',
  'create_task',
  'update_task',
  'list_tasks',
  'load_skill',
  'handoff_to_agent',
  'send_mail',
  'read_mail',
] as const;

export type BotTool = (typeof BOT_TOOLS)[number];

export type SkillMode = 'inline' | 'on_demand';

export interface SkillSource {
  slug: string;
  author: string;
  license: string;
  category: string;
  sourceUrl: string;
  installCommand: string;
}

export interface BotSkill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  tools: string[];
  /** Catalog provenance for imported skills. Custom skills leave this undefined. */
  source?: SkillSource;
  mode?: SkillMode;
}

export interface Bot {
  id: string;
  name: string;
  role: string;
  avatarSeed: string;
  instructions: string;
  provider: ProviderKind;
  model: string;
  baseUrl: string;
  autonomy: Autonomy;
  tools: string[];
  skills: BotSkill[];
  /**
   * Token ceiling for unattended runs in one local day. `0` or absent means no
   * ceiling. Chat runs are exempt from the ceiling but still count towards it.
   */
  dailyTokenCap?: number;
  status: BotStatus;
  activity: string;
  orgId: string;
  teamId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  botId: string;
  title: string;
  detail: string;
  status: TaskStatus;
  priority: TaskPriority;
  teamId?: string | null;
  assigneeBotId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ToolCallView {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: unknown;
  status: 'running' | 'done' | 'error' | 'pending_approval';
  approvalId?: string;
  stdout?: string;
  stderr?: string;
  outputTruncated?: boolean;
}

export interface Message {
  id: string;
  botId: string;
  runId: string | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  toolCalls: ToolCallView[];
  teamId?: string | null;
  channelId?: string | null;
  authorBotId?: string | null;
  attachments?: Attachment[];
  authorName?: string;
  authorAvatarSeed?: string;
  createdAt: string;
}

export type MailStatus = 'sent' | 'delivered' | 'read';

export interface Attachment {
  name: string;
  size: number;
  /** Workspace-relative path, always under uploads/. */
  path: string;
}

export interface AgentMail {
  id: string;
  teamId: string | null;
  fromBotId: string;
  toBotId: string;
  subject: string;
  body: string;
  status: MailStatus;
  inReplyTo: string | null;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
  /** False when it came from a run that was itself woken, so chains cannot form. */
  wakeAllowed?: boolean;
  fromName?: string;
  toName?: string;
}

/** Token counts reported by the provider for one run. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
}

export interface Run {
  id: string;
  botId: string;
  trigger: string;
  status: RunStatus;
  summary: string;
  error: string;
  teamId?: string | null;
  channelId?: string | null;
  provider?: string | null;
  modelId?: string | null;
  usage?: TokenUsage | null;
  startedAt: string;
  endedAt: string | null;
}

export type ScheduleInterval = 'hourly' | 'daily' | 'weekly';

/** A time-based prompt. Runs only when the bot is idle, capped and opted in. */
export interface Schedule {
  id: string;
  botId: string;
  /** Team channel the run posts in; null for a direct bot. */
  channelId: string | null;
  prompt: string;
  interval: ScheduleInterval;
  /** 0–23, local time. Ignored for `hourly`. */
  hour: number;
  /** 0–59, local time. */
  minute: number;
  /** 0 (Sunday) – 6, local time. Only for `weekly`. */
  weekday: number;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface UsageDay {
  /** Local calendar day, `YYYY-MM-DD`. */
  date: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  runs: number;
}

export interface BotUsage {
  botId: string;
  name: string;
  todayTokens: number;
  /** Runs started for this bot in the local day. */
  runsToday: number;
  /** 0 means no ceiling. */
  cap: number;
  /** True when a scheduled run would be refused right now. */
  capped: boolean;
}

export interface UsageSummary {
  today: UsageDay;
  days: UsageDay[];
  bots: BotUsage[];
}

export interface BackupResult {
  path: string;
  databaseBytes: number;
  workspaceBytes: number;
  createdAt: string;
}

export interface QueuedMessage {
  id: string;
  botId: string;
  content: string;
  teamId?: string | null;
  channelId?: string | null;
  handoffDepth?: number;
  createdAt: string;
}

export interface ActiveRunView {
  runId: string;
  botId: string;
  botName: string;
  avatarSeed: string;
  status: RunStatus;
  activity: string;
  startedAt: string;
  channelId?: string | null;
}

export interface ApprovalNotice {
  botId: string;
  botName: string;
  avatarSeed: string;
  count: number;
  summary: string;
}

export interface BackgroundSnapshot {
  runs: ActiveRunView[];
  approvals: ApprovalNotice[];
  queued: number;
}

export interface Approval {
  id: string;
  botId: string;
  runId: string;
  toolName: string;
  args: Record<string, unknown>;
  summary: string;
  status: 'pending' | 'approved' | 'rejected';
  result: unknown;
  createdAt: string;
  resolvedAt: string | null;
}

export interface PublicSettings {
  nearaiKeySet: boolean;
  openaiKeySet: boolean;
  customKeySet: boolean;
  openaiBaseUrl: string;
  openaiModel: string;
  nearaiModel: string;
  dataDir: string;
  devLogin: boolean;
  network: string;
}

export type ChatEvent =
  | {
      type: 'meta';
      provider: string;
      modelId: string;
      runId: string;
      teamId?: string | null;
      channelId?: string | null;
    }
  | { type: 'text'; delta: string }
  | { type: 'tool'; phase: 'call'; call: ToolCallView }
  | { type: 'tool'; phase: 'result'; call: ToolCallView }
  | { type: 'tool-output'; name: string; stream: 'stdout' | 'stderr'; delta: string }
  | { type: 'approval'; approval: Approval }
  | { type: 'task'; tasks: Task[] }
  | { type: 'state'; status: BotStatus; activity: string }
  | { type: 'error'; message: string }
  | { type: 'done'; runId: string; usage?: TokenUsage };
