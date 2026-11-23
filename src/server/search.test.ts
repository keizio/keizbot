import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './db';
import type { Bot } from '@/lib/types';
import { addMessage, createBot, deleteBot, searchMessages, snippetAround } from './store';
import { createOrganization, ensureOrgDefaults, setActiveOrganization } from './store';

let alpha: Bot;
let beta: Bot;

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-search-'));
  resetDb();
  alpha = createBot({ name: 'Alpha', role: 't', avatarSeed: 'a', provider: 'local', autonomy: 'auto', tools: [] });
  beta = createBot({ name: 'Beta', role: 't', avatarSeed: 'b', provider: 'local', autonomy: 'auto', tools: [] });
  addMessage({ botId: alpha.id, role: 'user', content: 'deploy the ledger service please' });
  addMessage({ botId: alpha.id, role: 'assistant', content: 'Ledger deployed to staging' });
  addMessage({ botId: beta.id, role: 'user', content: 'ledger backup failed at 03:00' });
  addMessage({ botId: beta.id, role: 'user', content: 'unrelated invoice text' });
});

describe('searchMessages', () => {
  it('finds matches across bots and names each one', () => {
    const hits = searchMessages('ledger');
    expect(hits).toHaveLength(3);
    expect(new Set(hits.map((hit) => hit.botName))).toEqual(new Set(['Alpha', 'Beta']));
  });

  it('scopes to one bot when asked', () => {
    const hits = searchMessages('ledger', { botId: beta.id });
    expect(hits).toHaveLength(1);
    expect(hits[0].botName).toBe('Beta');
  });

  it('is case-insensitive', () => {
    expect(searchMessages('LEDGER')).toHaveLength(3);
  });

  it('treats LIKE wildcards as literal text', () => {
    expect(searchMessages('%')).toHaveLength(0);
    expect(searchMessages('_')).toHaveLength(0);
  });

  it('ignores queries shorter than two characters', () => {
    expect(searchMessages('l')).toHaveLength(0);
    expect(searchMessages('  ')).toHaveLength(0);
  });

  it('returns newest first', () => {
    const hits = searchMessages('ledger', { botId: alpha.id });
    expect(hits[0].message.content).toContain('deployed');
  });

  it('drops a deleted bot from results', () => {
    const doomed = createBot({ name: 'Doomed', role: 't', avatarSeed: 'd', provider: 'local', autonomy: 'auto', tools: [] });
    addMessage({ botId: doomed.id, role: 'user', content: 'ledger in a doomed bot' });
    expect(searchMessages('ledger').some((hit) => hit.botName === 'Doomed')).toBe(true);
    deleteBot(doomed.id);
    expect(searchMessages('ledger').some((hit) => hit.botName === 'Doomed')).toBe(false);
  });

  it('never crosses the active organization boundary', () => {
    const home = ensureOrgDefaults().orgId;
    const other = createOrganization('Other org');
    const foreign = createBot({
      name: 'Foreign',
      role: 't',
      avatarSeed: 'f',
      provider: 'local',
      autonomy: 'auto',
      tools: [],
      orgId: other.id,
    });
    addMessage({ botId: foreign.id, role: 'user', content: 'ledger secret in another org' });
    try {
      // createOrganization switches the active org, so this search sees only it.
      expect(searchMessages('ledger').some((hit) => hit.message.botId === foreign.id)).toBe(true);

      setActiveOrganization(home);
      const hits = searchMessages('ledger');
      expect(hits.some((hit) => hit.message.botId === foreign.id)).toBe(false);
      expect(hits.some((hit) => hit.message.botId === alpha.id)).toBe(true);

      // An explicit foreign org id is honoured only when it is the org asked for.
      expect(
        searchMessages('ledger', { orgId: other.id }).some((hit) => hit.message.botId === foreign.id),
      ).toBe(true);
    } finally {
      setActiveOrganization(home);
    }
  });
});

describe('snippetAround', () => {  it('centres the match and marks truncation', () => {
    const long = `${'a'.repeat(200)} NEEDLE ${'b'.repeat(200)}`;
    const snippet = snippetAround(long, 'needle');
    expect(snippet).toContain('NEEDLE');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThan(200);
  });

  it('falls back to the head when the term is absent', () => {
    expect(snippetAround('short text', 'zzz')).toBe('short text');
  });
});
