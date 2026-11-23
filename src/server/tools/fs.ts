import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ensureWorkspace, resolveInside } from './paths';

const MAX_READ = 256 * 1024;
const MAX_WRITE = 2 * 1024 * 1024;
const MAX_OUTPUT = 200 * 1024;

export function readWorkspaceFile(botId: string, relative: string): {
  path: string;
  content: string;
  truncated: boolean;
} {
  const root = ensureWorkspace(botId);
  const abs = resolveInside(root, relative);
  const stat = fs.statSync(abs);
  if (!stat.isFile()) throw new Error('Not a file');
  if (stat.size > MAX_READ) throw new Error('File is larger than 256 KB; use grep instead');
  const buffer = fs.readFileSync(abs);
  if (buffer.includes(0)) throw new Error('Binary file');
  return { path: relative, content: buffer.toString('utf8'), truncated: false };
}

export function writeWorkspaceFile(
  botId: string,
  relative: string,
  content: string,
): { path: string; bytes: number } {
  if (content.length > MAX_WRITE) throw new Error('File is larger than 2 MB');
  const root = ensureWorkspace(botId);
  const abs = resolveInside(root, relative);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
  return { path: relative, bytes: Buffer.byteLength(content) };
}

export function editWorkspaceFile(
  botId: string,
  relative: string,
  oldString: string,
  newString: string,
): { path: string; replacements: number } {
  const root = ensureWorkspace(botId);
  const abs = resolveInside(root, relative);
  const current = fs.readFileSync(abs, 'utf8');
  if (!oldString) throw new Error('oldString must not be empty');
  const count = current.split(oldString).length - 1;
  if (count === 0) throw new Error('oldString was not found in the file');
  if (count > 1) throw new Error(`oldString matched ${count} times; include more context`);
  fs.writeFileSync(abs, current.replace(oldString, newString), 'utf8');
  return { path: relative, replacements: 1 };
}

export function listWorkspaceDir(botId: string, relative = '.') {
  const root = ensureWorkspace(botId);
  const abs = resolveInside(root, relative);
  const stat = fs.statSync(abs);
  if (!stat.isDirectory()) throw new Error('Not a directory');
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.name !== '.git' && entry.name !== 'node_modules')
    .map((entry) => ({
      name: entry.name,
      type: entry.isDirectory() ? ('dir' as const) : entry.isSymbolicLink() ? ('link' as const) : ('file' as const),
    }))
    .sort((a, b) => Number(b.type === 'dir') - Number(a.type === 'dir') || a.name.localeCompare(b.name));
}

export function safeEnv(): NodeJS.ProcessEnv {
  const allow = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR', 'SHELL', 'USER'];
  const env: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV ?? 'production' };
  for (const key of allow) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  env.PATH = env.PATH || '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
  return env;
}

export interface CommandResult {
  command: string;
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled?: boolean;
  truncated?: boolean;
}

export interface CommandOptions {
  signal?: AbortSignal;
  onOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
}

/** Non-interactive command execution, equivalent to opencode's bash tool. */
export function runWorkspaceCommand(
  botId: string,
  command: string,
  timeoutMs = 120_000,
  options: CommandOptions = {},
): Promise<CommandResult> {
  const root = ensureWorkspace(botId);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn('/bin/bash', ['-lc', command], {
      cwd: root,
      env: safeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let cancelled = false;
    let truncated = false;
    let settled = false;

    const killTree = () => {
      if (!child.pid) return;
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // The process may already have exited.
        }
      }
    };

    const append = (target: 'stdout' | 'stderr', chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (!text) return;
      const current = target === 'stdout' ? stdout : stderr;
      const remaining = MAX_OUTPUT - current.length;
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      const part = text.slice(0, remaining);
      if (part.length < text.length) truncated = true;
      if (target === 'stdout') stdout += part;
      else stderr += part;
      try {
        options.onOutput?.(target, part);
      } catch {
        // A disconnected stream must not break the command.
      }
    };

    const onAbort = () => {
      cancelled = true;
      killTree();
    };
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => append('stdout', chunk));
    child.stderr.on('data', (chunk: Buffer) => append('stderr', chunk));

    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, Math.min(Math.max(timeoutMs, 1000), 600_000));

    const finish = (code: number, errorText = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (errorText) {
        append('stderr', Buffer.from(`${stderr ? '\n' : ''}${errorText}`));
      }
      resolve({
        command,
        code,
        stdout,
        stderr,
        durationMs: Date.now() - started,
        timedOut,
        cancelled,
        truncated,
      });
    };

    child.on('close', (code) => finish(code ?? -1));
    child.on('error', (error) => finish(-1, error.message));
  });
}
