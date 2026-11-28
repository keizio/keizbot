import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, migrateProviders, now, resetDb } from './db';
import { getBot } from './store';

let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-db-'));
  process.env.KEIZBOT_DATA_DIR = dir;
});

afterAll(() => {
  resetDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('provider migration', () => {
  it('moves a stored NEAR AI bot to the OpenAI-compatible default', () => {
    resetDb();
    const stamp = now();
    db()
      .prepare(
        `INSERT INTO bots
           (id, name, role, avatar_seed, instructions, provider, model, base_url,
            autonomy, tools, status, activity, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'bot_legacy',
        'Legacy',
        'Old provider',
        'legacy',
        '',
        'nearai',
        'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
        'https://leftover.example/v1',
        'approve',
        '[]',
        'idle',
        'Waiting',
        stamp,
        stamp,
      );

    migrateProviders(db());
    const bot = getBot('bot_legacy');
    expect(bot?.provider).toBe('openai');
    expect(bot?.model).toBe('gpt-4.1-mini');
    expect(bot?.baseUrl).toBe('');
  });
});
