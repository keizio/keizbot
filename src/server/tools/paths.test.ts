import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveInside } from './paths';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-jail-'));
  fs.mkdirSync(path.join(root, 'notes'));
  fs.writeFileSync(path.join(root, 'notes', 'a.md'), 'hello');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('resolveInside', () => {
  it('resolves a nested path', () => {
    expect(resolveInside(root, 'notes/a.md')).toBe(path.join(path.resolve(root), 'notes/a.md'));
  });

  it('resolves the root itself', () => {
    expect(resolveInside(root, '.')).toBe(path.resolve(root));
  });

  it('allows a not-yet-created file inside the workspace', () => {
    expect(resolveInside(root, 'notes/new.md')).toContain('notes/new.md');
  });

  it('rejects .. traversal', () => {
    expect(() => resolveInside(root, '../etc/passwd')).toThrow(/escapes the workspace/);
  });

  it('rejects an absolute path outside the workspace', () => {
    expect(() => resolveInside(root, '/etc/passwd')).toThrow(/escapes the workspace/);
  });

  it('rejects NUL bytes', () => {
    expect(() => resolveInside(root, 'notes/a\0.md')).toThrow(/NUL/);
  });

  it('rejects a symlink that escapes the workspace', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-outside-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'nope');
    fs.symlinkSync(outside, path.join(root, 'escape'));
    try {
      expect(() => resolveInside(root, 'escape/secret.txt')).toThrow(/symlink/);
      expect(() => resolveInside(root, 'escape/new.txt')).toThrow(/symlink/);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
