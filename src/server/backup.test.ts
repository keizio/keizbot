import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  BackupInProgressError,
  backupsRoot,
  createBackup,
  directorySize,
} from './backup';
import { dataDir, resetDb } from './db';
import { createBot, ensureOrgDefaults } from './store';

let botId = '';

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-backup-'));
  resetDb();
  ensureOrgDefaults();
  const bot = createBot({
    name: 'Backup Bot',
    role: 'test bot',
    avatarSeed: 'backup-test',
    provider: 'local',
    autonomy: 'auto',
  });
  botId = bot.id;
  fs.writeFileSync(path.join(dataDir(), 'workspaces', bot.id, 'notes.txt'), 'keep me\n');
});

afterAll(() => {
  vi.restoreAllMocks();
  resetDb();
  fs.rmSync(dataDir(), { recursive: true, force: true });
});

describe('backup', () => {
  it('writes a consistent database snapshot and copies workspaces', async () => {
    const result = await createBackup();
    expect(path.dirname(result.path)).toBe(backupsRoot());
    expect(path.basename(result.path)).toMatch(/^keizbot-\d{4}-\d{2}-\d{2}T.+Z-[0-9a-f]{6}$/);
    expect(result.databaseBytes).toBeGreaterThan(0);
    expect(result.workspaceBytes).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(result.createdAt))).toBe(false);

    const snapshot = path.join(result.path, 'keizbot.db');
    const database = new DatabaseSync(snapshot);
    try {
      const bots = database.prepare('SELECT id, name FROM bots').all() as Array<Record<string, unknown>>;
      expect(bots.some((row) => row.id === botId)).toBe(true);
      const tables = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      expect(tables.map((table) => table.name)).toContain('schedules');
    } finally {
      database.close();
    }

    expect(fs.readFileSync(path.join(result.path, 'workspaces', botId, 'notes.txt'), 'utf8')).toBe('keep me\n');
    expect(directorySize(path.join(result.path, 'workspaces'))).toBe(result.workspaceBytes);
  });

  it('creates a second directory instead of overwriting the first', async () => {
    const first = await createBackup();
    const second = await createBackup();
    expect(second.path).not.toBe(first.path);
    expect(fs.existsSync(path.join(first.path, 'keizbot.db'))).toBe(true);
    expect(fs.existsSync(path.join(second.path, 'keizbot.db'))).toBe(true);
    const dirs = fs
      .readdirSync(backupsRoot())
      .filter((name) => name.startsWith('keizbot-'));
    expect(dirs.length).toBeGreaterThanOrEqual(2);
  });

  it('refuses a concurrent call through the in-process guard', async () => {
    const first = createBackup();
    const second = createBackup();
    await expect(second).rejects.toBeInstanceOf(BackupInProgressError);
    await first;
  });

  it('removes the partial directory when a copy fails', async () => {
    const before = fs.readdirSync(backupsRoot()).filter((name) => name.startsWith('keizbot-')).length;
    const spy = vi.spyOn(fs, 'cpSync').mockImplementationOnce(() => {
      throw new Error('simulated copy failure');
    });
    await expect(createBackup()).rejects.toThrow(/simulated copy failure/);
    spy.mockRestore();
    const after = fs.readdirSync(backupsRoot()).filter((name) => name.startsWith('keizbot-')).length;
    expect(after).toBe(before);
  });
});
