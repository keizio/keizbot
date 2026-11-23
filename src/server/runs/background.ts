import fs from 'node:fs';
import path from 'node:path';
import type { ActiveRunView } from '@/lib/types';
import { dataDir } from '../db';
import { listApprovals, listBots, queueCountAll } from '../store';

export type BackgroundNoticeKind = 'approval' | 'done' | 'failed';

export interface BackgroundNotice {
  id: number;
  kind: BackgroundNoticeKind;
  title: string;
  body: string;
  at: string;
}

interface BackgroundFile {
  running: ActiveRunView[];
  approvals: number;
  queued: number;
  notifications: BackgroundNotice[];
}

const EMPTY: BackgroundFile = { running: [], approvals: 0, queued: 0, notifications: [] };

declare global {
  // eslint-disable-next-line no-var
  var __keizbotBackgroundTimer: ReturnType<typeof setTimeout> | undefined;
}

function filePath(): string {
  return path.join(dataDir(), 'background.json');
}

function read(): BackgroundFile {
  try {
    const raw = fs.readFileSync(filePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<BackgroundFile>;
    return {
      running: Array.isArray(parsed.running) ? parsed.running : [],
      approvals: Number(parsed.approvals ?? 0),
      queued: Number(parsed.queued ?? 0),
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
    };
  } catch {
    return { ...EMPTY };
  }
}

function write(value: BackgroundFile): void {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    const target = filePath();
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch {
    // The tray poller tolerates a missing file; never fail a run for telemetry.
  }
}

function counts(): { approvals: number; queued: number } {
  const bots = listBots();
  return {
    approvals: bots.reduce((sum, bot) => sum + listApprovals(bot.id, 'pending').length, 0),
    queued: queueCountAll(),
  };
}

/** Write the tray/notification snapshot. Called on state changes, never per token. */
export function writeBackgroundStatus(running: ActiveRunView[]): void {
  const current = read();
  const { approvals, queued } = counts();
  write({ running, approvals, queued, notifications: current.notifications.slice(-20) });
}

/** Debounced so a burst of tool/state events only writes one file. */
export function scheduleBackgroundStatus(getRunning: () => ActiveRunView[]): void {
  if (globalThis.__keizbotBackgroundTimer) return;
  const timer = setTimeout(() => {
    globalThis.__keizbotBackgroundTimer = undefined;
    writeBackgroundStatus(getRunning());
  }, 220);
  (timer as unknown as { unref?: () => void }).unref?.();
  globalThis.__keizbotBackgroundTimer = timer;
}

export function addBackgroundNotification(
  kind: BackgroundNoticeKind,
  title: string,
  body: string,
): void {
  const current = read();
  const id = (current.notifications.at(-1)?.id ?? 0) + 1;
  current.notifications = [
    ...current.notifications.slice(-19),
    { id, kind, title, body: body.slice(0, 240), at: new Date().toISOString() },
  ];
  write(current);
}
