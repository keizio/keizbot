import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { resetDb, workspaceRootForBot } from './db';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  attachmentPromptBlock,
  safeAttachmentName,
  saveAttachment,
  saveAttachments,
  uploadBodyTooLarge,
  verifyAttachmentRef,
} from './attachments';
import { createBot, addMessage, listMessages } from './store';
import type { Bot } from '@/lib/types';

let bot: Bot;

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-attach-'));
  resetDb();
  bot = createBot({
    name: 'Attacher',
    role: 'test',
    avatarSeed: 'attach',
    provider: 'local',
    autonomy: 'auto',
    tools: [],
  });
});

describe('safeAttachmentName', () => {
  it('keeps a normal name', () => {
    expect(safeAttachmentName('notes.md')).toBe('notes.md');
  });

  it('strips directories, including traversal segments', () => {
    expect(safeAttachmentName('../../etc/passwd')).toBe('passwd');
    expect(safeAttachmentName('C:\\Users\\x\\secret.txt')).toBe('secret.txt');
    expect(safeAttachmentName('/abs/path/log.txt')).toBe('log.txt');
  });

  it('removes control characters and leading dots', () => {
    expect(safeAttachmentName('..hidden\u0000.txt')).toBe('hidden.txt');
  });

  it('refuses an empty or dot-only result', () => {
    expect(() => safeAttachmentName('..')).toThrow(/Invalid attachment name/);
    expect(() => safeAttachmentName('/')).toThrow(/Invalid attachment name/);
  });

  it('caps the length', () => {
    expect(safeAttachmentName(`${'a'.repeat(300)}.txt`).length).toBeLessThanOrEqual(120);
  });
});

describe('saveAttachment', () => {
  it('writes inside uploads/ in the bot workspace', () => {
    const saved = saveAttachment(bot.id, 'note.txt', new TextEncoder().encode('hello'));
    expect(saved.path.startsWith('uploads/')).toBe(true);
    expect(saved.size).toBe(5);
    const onDisk = path.join(workspaceRootForBot(bot.id), saved.path);
    expect(fs.existsSync(onDisk)).toBe(true);
    expect(fs.readFileSync(onDisk, 'utf8')).toBe('hello');
  });

  it('rejects a file over the cap without writing it', () => {
    const tooBig = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);
    expect(() => saveAttachment(bot.id, 'big.bin', tooBig)).toThrow(/limited to/);
  });
});

function uploadFileCount(): number {
  const root = path.join(workspaceRootForBot(bot.id), 'uploads');
  if (!fs.existsSync(root)) return 0;
  return (fs.readdirSync(root, { recursive: true }) as string[]).filter((entry) =>
    fs.statSync(path.join(root, entry)).isFile(),
  ).length;
}

describe('saveAttachments', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it('saves a whole batch', () => {
    const saved = saveAttachments(bot.id, [
      { name: 'a.log', data: bytes('a') },
      { name: 'b.log', data: bytes('bb') },
    ]);
    expect(saved.map((item) => item.name)).toEqual(['a.log', 'b.log']);
  });

  it('rejects too many files before writing any', () => {
    const before = uploadFileCount();
    const files = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, index) => ({
      name: `n${index}.txt`,
      data: bytes('x'),
    }));
    expect(() => saveAttachments(bot.id, files)).toThrow(/At most/);
    expect(uploadFileCount()).toBe(before);
  });

  it('rejects an oversized file before writing any', () => {
    const before = uploadFileCount();
    expect(() =>
      saveAttachments(bot.id, [
        { name: 'ok.txt', data: bytes('ok') },
        { name: 'big.bin', data: new Uint8Array(MAX_ATTACHMENT_BYTES + 1) },
      ]),
    ).toThrow(/limited to/);
    expect(uploadFileCount()).toBe(before);
  });

  it('removes earlier files when a later name is rejected', () => {
    const before = uploadFileCount();
    expect(() =>
      saveAttachments(bot.id, [
        { name: 'good.txt', data: bytes('good') },
        { name: '..', data: bytes('bad') },
      ]),
    ).toThrow(/Invalid attachment name/);
    expect(uploadFileCount()).toBe(before);
  });

  it('rejects an empty batch', () => {
    expect(() => saveAttachments(bot.id, [])).toThrow(/No file/);
  });
});

describe('uploadBodyTooLarge', () => {
  it('passes a missing or sane length', () => {
    expect(uploadBodyTooLarge(null)).toBe(false);
    expect(uploadBodyTooLarge('1024')).toBe(false);
    expect(uploadBodyTooLarge(String(MAX_UPLOAD_BYTES))).toBe(false);
    expect(uploadBodyTooLarge('not-a-number')).toBe(false);
  });

  it('rejects a body over every file at its cap', () => {
    expect(uploadBodyTooLarge(String(MAX_UPLOAD_BYTES + 1))).toBe(true);
  });
});

describe('verifyAttachmentRef', () => {
  it('accepts a real upload and reads the size from disk', () => {
    const saved = saveAttachment(bot.id, 'real.txt', new TextEncoder().encode('1234'));
    const verified = verifyAttachmentRef(bot.id, { ...saved, size: 999_999 });
    expect(verified.size).toBe(4);
  });

  it('rejects paths outside uploads/', () => {
    expect(() =>
      verifyAttachmentRef(bot.id, { name: 'x', size: 1, path: '../../.env' }),
    ).toThrow(/must be an uploaded file/);
  });

  it('rejects a missing file', () => {
    expect(() =>
      verifyAttachmentRef(bot.id, { name: 'ghost.txt', size: 1, path: 'uploads/none/ghost.txt' }),
    ).toThrow(/not found/);
  });
});

describe('attachmentPromptBlock', () => {
  it('is empty without attachments', () => {
    expect(attachmentPromptBlock([])).toBe('');
  });

  it('names each path so the agent reads instead of guessing', () => {
    const block = attachmentPromptBlock([{ name: 'a.log', size: 12, path: 'uploads/x/a.log' }]);
    expect(block).toContain('uploads/x/a.log');
    expect(block).toContain('read_file');
  });

  it('survives a message round trip', () => {
    const saved = saveAttachment(bot.id, 'round.txt', new TextEncoder().encode('ok'));
    const message = addMessage({
      botId: bot.id,
      role: 'user',
      content: 'see attached',
      attachments: [saved],
    });
    expect(message.attachments?.[0]?.path).toBe(saved.path);
    expect(listMessages(bot.id)[0]?.attachments?.[0]?.name).toBe('round.txt');
  });
});
