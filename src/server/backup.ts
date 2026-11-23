import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BackupResult } from '@/lib/types';
import { dataDir, db } from './db';

export class BackupInProgressError extends Error {
  constructor() {
    super('A backup is already running');
  }
}

let inFlight: Promise<BackupResult> | null = null;

/** Visible for the route so a refused call can be reported as 409. */
export function backupRunning(): boolean {
  return inFlight !== null;
}

function stamp(at: Date): string {
  // Colons and dots are not portable in file names, including on Windows.
  return at.toISOString().replace(/[:.]/g, '-');
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Bytes on disk under `root`, without following symlinks out of the workspace.
 * A missing path is zero bytes, which is what an empty backup should report.
 */
export function directorySize(root: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const child = path.join(root, entry.name);
    if (entry.isDirectory()) total += directorySize(child);
    else {
      try {
        total += fs.lstatSync(child).size;
      } catch {
        // A file removed during the copy is not a reason to fail the backup.
      }
    }
  }
  return total;
}

export function backupsRoot(): string {
  return path.join(dataDir(), 'backups');
}

/**
 * One consistent snapshot plus the bot workspaces, in a new directory the
 * request cannot influence. `VACUUM INTO` reads the committed database
 * including WAL, without blocking writers for the whole copy.
 *
 * The returned directory is complete when this resolves. On any failure the
 * partial directory is removed before the error reaches the caller.
 */
export async function createBackup(): Promise<BackupResult> {
  if (inFlight) throw new BackupInProgressError();

  const task = runBackup();
  inFlight = task;
  try {
    return await task;
  } finally {
    if (inFlight === task) inFlight = null;
  }
}

async function runBackup(): Promise<BackupResult> {
  const createdAt = new Date();
  const root = backupsRoot();
  const random = crypto.randomBytes(3).toString('hex');
  const target = path.join(root, `keizbot-${stamp(createdAt)}-${random}`);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });

  try {
    fs.mkdirSync(target, { recursive: false, mode: 0o700 });
    const databaseFile = path.join(target, 'keizbot.db');
    // VACUUM INTO takes a literal path, not a bound parameter. The value is
    // built here from dataDir() and a random name; no request field reaches it.
    db().exec(`VACUUM INTO ${sqlString(databaseFile)}`);
    // The snapshot holds encrypted provider credentials; keep it private even
    // if the process umask is permissive.
    fs.chmodSync(databaseFile, 0o600);

    const workspaceSource = path.join(dataDir(), 'workspaces');
    let workspaceBytes = 0;
    if (fs.existsSync(workspaceSource)) {
      const workspaceTarget = path.join(target, 'workspaces');
      fs.cpSync(workspaceSource, workspaceTarget, { recursive: true, force: true, dereference: false });
      workspaceBytes = directorySize(workspaceTarget);
    }

    return {
      path: target,
      databaseBytes: fs.statSync(databaseFile).size,
      workspaceBytes,
      createdAt: createdAt.toISOString(),
    };
  } catch (cause) {
    fs.rmSync(target, { recursive: true, force: true });
    throw cause;
  }
}
