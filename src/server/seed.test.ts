import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './db';
import { ensureSeed } from './seed';
import { createBot, getSetting, listBots } from './store';

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-seed-'));
  delete process.env.KEIZBOT_SEED_DEMO;
  resetDb();
});

afterAll(() => {
  delete process.env.KEIZBOT_SEED_DEMO;
});

describe('first-run seeding', () => {
  it('starts a fresh database without demo agents', () => {
    ensureSeed();
    expect(listBots()).toHaveLength(0);
    expect(getSetting('seeded_at')).toBeTruthy();
  });

  it('seeds the demo crew only when explicitly enabled', () => {
    process.env.KEIZBOT_SEED_DEMO = '1';
    resetDb();
    ensureSeed();
    expect(listBots().map((bot) => bot.name)).toEqual(['Keiz', 'Patch', 'Scout']);
  });

  it('does not mix demo agents into an existing workspace', () => {
    process.env.KEIZBOT_SEED_DEMO = '1';
    resetDb();
    createBot({
      name: 'Operator agent',
      role: 'Existing work',
      avatarSeed: 'existing',
      provider: 'local',
    });
    ensureSeed();
    expect(listBots().map((bot) => bot.name)).toEqual(['Operator agent']);
  });
});
