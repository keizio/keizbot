import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Local-first single-user database. `node:sqlite` avoids native modules in the
 * packaged Tauri sidecar. Never point this at a repo-relative path in a bundled
 * build: the app bundle is read-only.
 */
export function dataDir(): string {
  const configured = process.env.KEIZBOT_DATA_DIR;
  if (configured) return path.resolve(configured);
  if (process.env.NODE_ENV !== 'production') return path.resolve(process.cwd(), '.keizbot');
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'bot.keiz.app');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'keizbot');
  }
  return path.join(os.homedir(), '.local', 'share', 'keizbot');
}

export function workspaceRoot(botId: string): string {
  return path.join(dataDir(), 'workspaces', botId);
}

export function teamWorkspaceRoot(teamId: string): string {
  return path.join(dataDir(), 'workspaces', 'teams', teamId);
}

export function organizationWorkspaceRoot(orgId: string): string {
  return path.join(dataDir(), 'workspaces', 'organizations', orgId);
}

export function workspaceRootForBot(botId: string): string {
  const row = db()
    .prepare(
      `SELECT b.team_id, t.workspace_mode
       FROM bots b LEFT JOIN teams t ON t.id = b.team_id
       WHERE b.id = ?`,
    )
    .get(botId) as { team_id?: string; workspace_mode?: string } | undefined;
  if (row?.team_id && row.workspace_mode === 'shared') {
    return teamWorkspaceRoot(row.team_id);
  }
  return workspaceRoot(botId);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  auth_kind TEXT NOT NULL DEFAULT 'dev',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  wrapped_seed TEXT NOT NULL,
  near_public_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS auth_challenges (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  avatar_seed TEXT NOT NULL,
  instructions TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  base_url TEXT NOT NULL DEFAULT '',
  autonomy TEXT NOT NULL DEFAULT 'approve',
  tools TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'idle',
  activity TEXT NOT NULL DEFAULT 'Waiting for a task',
  org_id TEXT,
  team_id TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bot_skills (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  instructions TEXT NOT NULL,
  tools TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL DEFAULT 0,
  source_slug TEXT,
  source_author TEXT,
  source_license TEXT,
  source_category TEXT,
  source_url TEXT,
  mode TEXT NOT NULL DEFAULT 'inline',
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS bot_skills_bot ON bot_skills(bot_id);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  avatar_seed TEXT NOT NULL,
  lead_bot_id TEXT,
  workspace_mode TEXT NOT NULL DEFAULT 'per_agent',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS teams_org ON teams(org_id);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  priority TEXT NOT NULL DEFAULT 'normal',
  team_id TEXT,
  assignee_bot_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS tasks_bot ON tasks(bot_id, status);
CREATE INDEX IF NOT EXISTS tasks_team ON tasks(team_id, created_at);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  name TEXT NOT NULL,
  lead_bot_id TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  last_read_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS channels_team_name ON channels(team_id, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS channels_team ON channels(team_id, archived);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'chat',
  status TEXT NOT NULL DEFAULT 'running',
  summary TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  team_id TEXT,
  channel_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS runs_bot ON runs(bot_id, started_at DESC);
CREATE INDEX IF NOT EXISTS runs_team ON runs(team_id, started_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  run_id TEXT,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  tool_calls TEXT NOT NULL DEFAULT '[]',
  team_id TEXT,
  channel_id TEXT,
  author_bot_id TEXT,
  attachments TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS messages_bot ON messages(bot_id, created_at);
CREATE INDEX IF NOT EXISTS messages_team ON messages(team_id, created_at);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  args TEXT NOT NULL DEFAULT '{}',
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  result TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS approvals_bot ON approvals(bot_id, status);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  channel_id TEXT,
  prompt TEXT NOT NULL,
  interval TEXT NOT NULL DEFAULT 'daily',
  hour INTEGER NOT NULL DEFAULT 9,
  minute INTEGER NOT NULL DEFAULT 0,
  weekday INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  next_run_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS schedules_due ON schedules(enabled, next_run_at);

CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS run_events_seq ON run_events(run_id, seq);

CREATE TABLE IF NOT EXISTS bot_message_queue (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  content TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  team_id TEXT,
  channel_id TEXT,
  handoff_depth INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS queue_bot ON bot_message_queue(bot_id, created_at);
CREATE INDEX IF NOT EXISTS queue_team ON bot_message_queue(team_id, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_mail (
  id TEXT PRIMARY KEY,
  team_id TEXT,
  from_bot_id TEXT NOT NULL,
  to_bot_id TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent',
  in_reply_to TEXT,
  wake_allowed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS mail_to ON agent_mail(to_bot_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mail_from ON agent_mail(from_bot_id, created_at DESC);
`;

function ensureColumn(
  database: DatabaseSync,
  table: string,
  column: string,
  ddl: string,
): void {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  if (!columns.some((row) => row.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

export function migrateProviders(database: DatabaseSync): void {
  // NEAR AI was removed as a provider. Move any bot that still points at it to
  // the OpenAI-compatible default; a nearai/ model id is meaningless elsewhere.
  database
    .prepare(
      `UPDATE bots
       SET provider = 'openai', model = 'gpt-4.1-mini', base_url = ''
       WHERE provider = 'nearai'`,
    )
    .run();
}

function connect(): DatabaseSync {
  fs.mkdirSync(dataDir(), { recursive: true });
  const file = path.join(dataDir(), 'keizbot.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  ensureColumn(db, 'bot_message_queue', 'position', 'position INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'bot_skills', 'source_slug', 'source_slug TEXT');
  ensureColumn(db, 'bot_skills', 'source_author', 'source_author TEXT');
  ensureColumn(db, 'bot_skills', 'source_license', 'source_license TEXT');
  ensureColumn(db, 'bot_skills', 'source_category', 'source_category TEXT');
  ensureColumn(db, 'bot_skills', 'source_url', 'source_url TEXT');
  ensureColumn(db, 'bot_skills', 'mode', "mode TEXT NOT NULL DEFAULT 'inline'");
  ensureColumn(db, 'bots', 'org_id', 'org_id TEXT');
  ensureColumn(db, 'bots', 'team_id', 'team_id TEXT');
  ensureColumn(db, 'bots', 'deleted_at', 'deleted_at TEXT');
  ensureColumn(db, 'bots', 'daily_token_cap', 'daily_token_cap INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'tasks', 'team_id', 'team_id TEXT');
  ensureColumn(db, 'tasks', 'assignee_bot_id', 'assignee_bot_id TEXT');
  ensureColumn(db, 'runs', 'team_id', 'team_id TEXT');
  ensureColumn(db, 'runs', 'provider', 'provider TEXT');
  ensureColumn(db, 'runs', 'model_id', 'model_id TEXT');
  ensureColumn(db, 'runs', 'input_tokens', 'input_tokens INTEGER');
  ensureColumn(db, 'runs', 'output_tokens', 'output_tokens INTEGER');
  ensureColumn(db, 'runs', 'total_tokens', 'total_tokens INTEGER');
  ensureColumn(db, 'messages', 'team_id', 'team_id TEXT');
  ensureColumn(db, 'messages', 'author_bot_id', 'author_bot_id TEXT');
  ensureColumn(db, 'bot_message_queue', 'team_id', 'team_id TEXT');
  ensureColumn(db, 'bot_message_queue', 'handoff_depth', 'handoff_depth INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'agent_mail', 'wake_allowed', 'wake_allowed INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'messages', 'attachments', "attachments TEXT NOT NULL DEFAULT '[]'");
  migrateProviders(db);
  migrateChannels(db);
  return db;
}

/**
 * One channel migration, run on every connect so it is safe to interrupt:
 *
 * 1. Every team gets a `general` channel if it has none.
 * 2. Team messages, runs and queued messages with no channel move into the
 *    team's oldest channel (`general` on a legacy database).
 *
 * Idempotent: rows already carrying a channel are untouched, so a restart
 * never reshuffles history. Uses SQL timestamps in the app's ISO shape to keep
 * ordering stable across the two writers.
 */
export function migrateChannels(database: DatabaseSync): void {
  ensureColumn(database, 'messages', 'channel_id', 'channel_id TEXT');
  ensureColumn(database, 'runs', 'channel_id', 'channel_id TEXT');
  ensureColumn(database, 'bot_message_queue', 'channel_id', 'channel_id TEXT');
  database.exec('CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel_id, created_at);');
  const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  database.exec(`
    INSERT INTO channels (id, team_id, name, lead_bot_id, archived, last_read_at, created_at, updated_at)
    SELECT 'chan_' || lower(hex(randomblob(16))), t.id, 'general', NULL, 0, NULL, ${stamp}, ${stamp}
    FROM teams t
    WHERE NOT EXISTS (SELECT 1 FROM channels c WHERE c.team_id = t.id);
  `);
  for (const table of ['messages', 'runs', 'bot_message_queue']) {
    database.exec(`
      UPDATE ${table}
      SET channel_id = (
        SELECT c.id FROM channels c
        WHERE c.team_id = ${table}.team_id
        ORDER BY CASE WHEN c.name = 'general' THEN 0 ELSE 1 END, c.created_at ASC, c.rowid ASC
        LIMIT 1
      )
      WHERE team_id IS NOT NULL AND channel_id IS NULL;
    `);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __keizbotDb: DatabaseSync | undefined;
}

export function db(): DatabaseSync {
  if (!globalThis.__keizbotDb) globalThis.__keizbotDb = connect();
  return globalThis.__keizbotDb;
}

export function resetDb(): void {
  globalThis.__keizbotDb?.close();
  globalThis.__keizbotDb = undefined;
  const file = path.join(dataDir(), 'keizbot.db');
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${file}${suffix}`, { force: true });
  }
}

export function uid(prefix = ''): string {
  const id = crypto.randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}

export function now(): string {
  return new Date().toISOString();
}
