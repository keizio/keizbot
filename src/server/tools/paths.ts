import fs from 'node:fs';
import path from 'node:path';
import { workspaceRootForBot } from '../db';

export function ensureWorkspace(botId: string): string {
  const root = workspaceRootForBot(botId);
  fs.mkdirSync(root, { recursive: true });
  return fs.realpathSync(root);
}

/**
 * Resolve a model-supplied path inside the bot workspace.
 *
 * Three checks, because each one alone is bypassable:
 *  1. lexical resolve must stay under the lexical root;
 *  2. the deepest existing ancestor must realpath under the real root (symlink escape);
 *  3. the final path must not contain a NUL byte.
 */
export function resolveInside(root: string, relative: string): string {
  if (relative.includes('\0')) throw new Error('Path contains a NUL byte');
  const realRoot = fs.realpathSync(/* turbopackIgnore: true */ root);
  const lexicalRoot = path.resolve(root);
  const target = path.resolve(lexicalRoot, relative || '.');
  if (target !== lexicalRoot && !target.startsWith(`${lexicalRoot}${path.sep}`)) {
    throw new Error(`Path escapes the workspace: ${relative}`);
  }

  let probe = target;
  while (!fs.existsSync(/* turbopackIgnore: true */ probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const realProbe = fs.realpathSync(/* turbopackIgnore: true */ probe);
  if (realProbe !== realRoot && !realProbe.startsWith(`${realRoot}${path.sep}`)) {
    throw new Error(`Path escapes the workspace through a symlink: ${relative}`);
  }
  return target;
}

export function relativeTo(root: string, absolute: string): string {
  const rel = path.relative(root, absolute) || '.';
  return rel.split(path.sep).join('/');
}

const SKIP = new Set(['node_modules', '.git', '.next', 'dist', 'target', '.turbo', '.cache']);

export interface WalkOptions {
  maxDepth?: number;
  maxFiles?: number;
  includeHidden?: boolean;
}

export function walkFiles(
  root: string,
  start = '.',
  options: WalkOptions = {},
): Array<{ path: string; size: number; isDirectory: boolean }> {
  const maxDepth = options.maxDepth ?? 8;
  const maxFiles = options.maxFiles ?? 4000;
  const includeHidden = options.includeHidden ?? false;
  const base = resolveInside(root, start);
  const out: Array<{ path: string; size: number; isDirectory: boolean }> = [];

  const visit = (dir: string, depth: number) => {
    if (depth > maxDepth || out.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      if (!includeHidden && entry.name.startsWith('.')) continue;
      if (SKIP.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(abs);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      const rel = relativeTo(root, abs);
      if (stat.isDirectory()) {
        out.push({ path: rel, size: 0, isDirectory: true });
        visit(abs, depth + 1);
      } else if (stat.isFile()) {
        out.push({ path: rel, size: stat.size, isDirectory: false });
      }
    }
  };

  const stat = fs.lstatSync(base);
  if (stat.isFile()) return [{ path: relativeTo(root, base), size: stat.size, isDirectory: false }];
  visit(base, 0);
  return out;
}

export function globToRegExp(pattern: string): RegExp {
  let source = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        source += '(?:.*/)?';
        i += 2;
      } else {
        source += '.*';
        i += 1;
      }
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else if ('\\^$+?.()|{}[]'.includes(char)) {
      source += `\\${char}`;
    } else {
      source += char;
    }
  }
  return new RegExp(`${source}$`);
}

export function isProbablyBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 8000);
  return sample.includes(0);
}
