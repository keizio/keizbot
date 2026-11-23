import type { Schedule, ScheduleInterval } from '@/lib/types';
import { capReached } from './runs/cap';
import {
  getBot,
  getTeamChannel,
  isQueuePaused,
  listDueSchedules,
  pendingApprovalCount,
  removeQueuedMessage,
  resolveTeamChannel,
  setScheduleLastRun,
  setScheduleNextRun,
  todayTokensForBot,
} from './store';

const TICK_MS = 30_000;
/**
 * A slot older than this was missed while the app was not running. It is
 * consumed, not replayed: opening the app at noon must not run the 09:00 report
 * the operator did not see. Five minutes leaves room for a slow tick or a short
 * sleep.
 */
const MISSED_GRACE_MS = 5 * 60 * 1000;

export interface ScheduleTiming {
  interval: ScheduleInterval;
  hour: number;
  minute: number;
  weekday: number;
}

/**
 * The next slot strictly after `from`, in the server's local timezone, returned
 * as an ISO UTC string for storage. Strictness matters: a schedule created at
 * 09:00 for 09:00 waits until tomorrow instead of firing immediately.
 */
export function computeNextRun(timing: ScheduleTiming, from: Date = new Date()): string {
  const minute = Math.trunc(timing.minute);
  const hour = Math.trunc(timing.hour);
  const weekday = Math.trunc(timing.weekday);

  if (timing.interval === 'hourly') {
    let candidate = new Date(
      from.getFullYear(),
      from.getMonth(),
      from.getDate(),
      from.getHours(),
      minute,
      0,
      0,
    );
    if (candidate.getTime() <= from.getTime()) {
      candidate = new Date(
        from.getFullYear(),
        from.getMonth(),
        from.getDate(),
        from.getHours() + 1,
        minute,
        0,
        0,
      );
    }
    return candidate.toISOString();
  }

  if (timing.interval === 'weekly') {
    const delta = ((weekday - from.getDay()) % 7 + 7) % 7;
    let candidate = new Date(
      from.getFullYear(),
      from.getMonth(),
      from.getDate() + delta,
      hour,
      minute,
      0,
      0,
    );
    if (candidate.getTime() <= from.getTime()) {
      candidate = new Date(
        from.getFullYear(),
        from.getMonth(),
        from.getDate() + delta + 7,
        hour,
        minute,
        0,
        0,
      );
    }
    return candidate.toISOString();
  }

  let candidate = new Date(
    from.getFullYear(),
    from.getMonth(),
    from.getDate(),
    hour,
    minute,
    0,
    0,
  );
  if (candidate.getTime() <= from.getTime()) {
    candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1, hour, minute, 0, 0);
  }
  return candidate.toISOString();
}

export type ScheduleSkipReason =
  | 'read_only'
  | 'busy'
  | 'pending_approval'
  | 'queue_paused'
  | 'capped'
  | 'missed'
  | 'queued'
  | 'capacity'
  | 'error';

export interface ScheduleTickOutcome {
  scheduleId: string;
  botId: string;
  status: 'started' | 'skipped';
  runId?: string;
  reason?: ScheduleSkipReason;
  message?: string;
}

function skip(schedule: Schedule, reason: ScheduleSkipReason, message?: string): ScheduleTickOutcome {
  return { scheduleId: schedule.id, botId: schedule.botId, status: 'skipped', reason, ...(message ? { message } : {}) };
}

/**
 * One scheduler pass. Exported and free of timers so tests can drive it with a
 * fixed clock. Every due schedule is advanced before any check, so a failure or
 * a skip cannot hot-loop, and a restart that jumps several slots still produces
 * at most one run per schedule.
 */
export async function runDueSchedules(now: Date = new Date()): Promise<ScheduleTickOutcome[]> {
  const due = listDueSchedules(now.toISOString());
  if (due.length === 0) return [];

  const { getRunManager } = await import('./runs/manager');
  const manager = getRunManager();
  const outcomes: ScheduleTickOutcome[] = [];

  for (const schedule of due) {
    // Advance first: the slot is consumed even if the bot is skipped.
    const dueAt = Date.parse(schedule.nextRunAt);
    const missed = Number.isFinite(dueAt) && now.getTime() - dueAt > MISSED_GRACE_MS;
    setScheduleNextRun(schedule.id, computeNextRun(schedule, now));
    if (missed) {
      outcomes.push(skip(schedule, 'missed'));
      continue;
    }

    const bot = getBot(schedule.botId);
    if (!bot) {
      outcomes.push(skip(schedule, 'error', 'Bot not found'));
      continue;
    }
    if (bot.autonomy === 'read_only') {
      outcomes.push(skip(schedule, 'read_only'));
      continue;
    }
    if (manager.getActiveRunForBot(bot.id)) {
      outcomes.push(skip(schedule, 'busy'));
      continue;
    }
    if (pendingApprovalCount(bot.id) > 0) {
      outcomes.push(skip(schedule, 'pending_approval'));
      continue;
    }
    if (isQueuePaused(bot.id)) {
      outcomes.push(skip(schedule, 'queue_paused'));
      continue;
    }
    const cap = bot.dailyTokenCap ?? 0;
    if (capReached(cap, todayTokensForBot(bot.id, now))) {
      outcomes.push(skip(schedule, 'capped'));
      continue;
    }

    // Resolve the room now, not at creation: the bot may have changed teams or
    // the stored channel may have been archived.
    let channelId: string | null = null;
    if (bot.teamId) {
      const stored = schedule.channelId ? getTeamChannel(bot.teamId, schedule.channelId) : null;
      const channel = stored && !stored.archived ? stored : resolveTeamChannel(bot.teamId);
      channelId = channel?.id ?? null;
    }

    try {
      // Depth 1 is the same bound mail wake uses: unattended work cannot hand
      // off, so a schedule cannot multiply spend onto teammates whose caps the
      // operator never set. Chatting with the bot still delegates normally.
      const result = manager.startRun(bot, schedule.prompt, 'schedule', bot.teamId, 1, [], channelId);
      if (result.kind === 'started') {
        setScheduleLastRun(schedule.id, now.toISOString());
        outcomes.push({
          scheduleId: schedule.id,
          botId: bot.id,
          status: 'started',
          runId: result.runId,
        });
      } else {
        // A schedule skips, never queues. This branch is a race guard; remove
        // what startRun queued so the operator's queue stays a chat queue.
        removeQueuedMessage(result.item.id, bot.id);
        outcomes.push(skip(schedule, 'queued'));
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not start the scheduled run';
      const reason: ScheduleSkipReason = /capacity|at most/i.test(message) ? 'capacity' : 'error';
      outcomes.push(skip(schedule, reason, message));
    }
  }

  return outcomes;
}

interface TickerState {
  timer: ReturnType<typeof setInterval> | null;
  ticking: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __keizbotScheduleTicker: TickerState | undefined;
}

function tickerState(): TickerState {
  const state = globalThis.__keizbotScheduleTicker;
  if (!state || typeof state !== 'object') {
    const fresh: TickerState = { timer: null, ticking: false };
    globalThis.__keizbotScheduleTicker = fresh;
    return fresh;
  }
  return state;
}

/**
 * One ticker per process, behind a globalThis guard so Next dev HMR cannot
 * multiply it. Never started in tests: timers would leak between suites and
 * start runs nobody asked for.
 */
export function ensureScheduleTicker(): boolean {
  if (process.env.NODE_ENV === 'test') return false;
  const state = tickerState();
  if (state.timer) return false;
  state.timer = setInterval(() => {
    if (state.ticking) return;
    state.ticking = true;
    void runDueSchedules()
      .catch(() => {
        // A failed pass must not kill the ticker; the next one retries.
      })
      .finally(() => {
        state.ticking = false;
      });
  }, TICK_MS);
  (state.timer as { unref?: () => void }).unref?.();
  return true;
}

export function scheduleTickerRunning(): boolean {
  return Boolean(globalThis.__keizbotScheduleTicker?.timer);
}
