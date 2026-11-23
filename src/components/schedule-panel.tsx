'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { AlertTriangle, CalendarClock, Check, Loader2, Plus, Trash2 } from 'lucide-react';
import type { Bot, Channel, Schedule, ScheduleInterval, UsageSummary } from '@/lib/types';
import { api } from '@/lib/client/api';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (value: number) => String(value).padStart(2, '0');

function scheduleLabel(schedule: Schedule): string {
  if (schedule.interval === 'hourly') return `Hourly at :${pad(schedule.minute)}`;
  if (schedule.interval === 'daily') return `Daily ${pad(schedule.hour)}:${pad(schedule.minute)}`;
  return `${SHORT_WEEKDAYS[schedule.weekday] ?? 'Mon'} ${pad(schedule.hour)}:${pad(schedule.minute)}`;
}

function formatNextRun(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown';
  const now = new Date();
  const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dayDiff = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
  if (dayDiff === 0) return `today ${time}`;
  if (dayDiff === 1) return `tomorrow ${time}`;
  if (dayDiff > 1 && dayDiff < 7) return `${SHORT_WEEKDAYS[date.getDay()]} ${time}`;
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

function excerpt(prompt: string): string {
  const flat = prompt.replace(/\s+/g, ' ').trim();
  return flat.length > 110 ? `${flat.slice(0, 109)}…` : flat;
}

export function SchedulePanel({
  bot,
  onOpenState,
}: {
  bot: Bot;
  onOpenState?: () => void;
}) {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [usageError, setUsageError] = useState('');
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savedNextRun, setSavedNextRun] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Schedule | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [prompt, setPrompt] = useState('');
  const [repeat, setRepeat] = useState<ScheduleInterval>('daily');
  const [hour, setHour] = useState('9');
  const [minute, setMinute] = useState('0');
  const [weekday, setWeekday] = useState('1');
  const [channelId, setChannelId] = useState('');
  const formId = useId();
  const promptId = `${formId}-prompt`;
  const intervalId = `${formId}-interval`;
  const weekdayId = `${formId}-weekday`;
  const hourId = `${formId}-hour`;
  const minuteId = `${formId}-minute`;
  const channelSelectId = `${formId}-channel`;

  const loadSchedules = useCallback(async () => {
    try {
      const result = await api<{ schedules: Schedule[] }>(`/api/bots/${bot.id}/schedules`);
      setSchedules(result.schedules);
      setLoadError('');
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : 'Could not load schedules');
    } finally {
      setLoading(false);
    }
  }, [bot.id]);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  useEffect(() => {
    let alive = true;
    void api<UsageSummary>('/api/usage?days=7')
      .then((result) => {
        if (alive) {
          setUsage(result);
          setUsageError('');
        }
      })
      .catch((cause) => {
        if (alive) setUsageError(cause instanceof Error ? cause.message : 'Usage unavailable');
      });
    return () => {
      alive = false;
    };
  }, [bot.id]);

  useEffect(() => {
    if (!bot.teamId) {
      setChannels([]);
      return;
    }
    let alive = true;
    void api<{ channels: Channel[] }>(`/api/teams/${bot.teamId}/channels`)
      .then((result) => {
        if (alive) setChannels(result.channels);
      })
      .catch(() => {
        // The schedule still works without a channel picker; the server uses
        // the team default when no channel is supplied.
        if (alive) setChannels([]);
      });
    return () => {
      alive = false;
    };
  }, [bot.teamId]);

  const botUsage = usage?.bots.find((entry) => entry.botId === bot.id);
  const used = botUsage?.todayTokens ?? 0;
  const cap = botUsage?.cap ?? bot.dailyTokenCap ?? 0;
  const capped = cap > 0 && used >= cap;

  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);
  const weekdayNumber = Number(weekday);
  const timingValid =
    minute.trim() !== ''
    && Number.isInteger(minuteNumber) && minuteNumber >= 0 && minuteNumber <= 59
    && (repeat === 'hourly'
      || (hour.trim() !== '' && Number.isInteger(hourNumber) && hourNumber >= 0 && hourNumber <= 23))
    && (repeat !== 'weekly'
      || (Number.isInteger(weekdayNumber) && weekdayNumber >= 0 && weekdayNumber <= 6));
  const promptValid = prompt.trim().length > 0 && prompt.trim().length <= 4000;
  const canCreate = promptValid && timingValid && !creating;

  const create = async () => {
    setFormError('');
    setSavedNextRun(null);
    if (!promptValid) {
      setFormError('Write the prompt first (up to 4,000 characters).');
      return;
    }
    if (!timingValid) {
      setFormError('Check the time fields: hour 0–23, minute 0–59.');
      return;
    }
    setCreating(true);
    try {
      const body = {
        prompt: prompt.trim(),
        interval: repeat,
        hour: hourNumber,
        minute: minuteNumber,
        weekday: weekdayNumber,
        ...(bot.teamId && channelId ? { channelId } : {}),
      };
      const result = await api<{ schedule: Schedule }>(`/api/bots/${bot.id}/schedules`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setPrompt('');
      // The server computes the next slot; show its value rather than a guess.
      setSavedNextRun(result.schedule.nextRunAt);
      await loadSchedules();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not create the schedule');
    } finally {
      setCreating(false);
    }
  };

  const toggle = async (schedule: Schedule) => {
    setBusyId(schedule.id);
    setActionError('');
    try {
      const result = await api<{ schedule: Schedule }>(`/api/schedules/${schedule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !schedule.enabled }),
      });
      setSchedules((current) =>
        current.map((entry) => (entry.id === result.schedule.id ? result.schedule : entry)),
      );
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not update the schedule');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/api/schedules/${pendingDelete.id}`, { method: 'DELETE' });
      setSchedules((current) => current.filter((entry) => entry.id !== pendingDelete.id));
      setPendingDelete(null);
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Could not delete the schedule');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="divide-y divide-line-soft">
      <section className="p-4">
        <div className="mb-2 flex items-center gap-2">
          <CalendarClock size={12} className="text-accent" />
          <p className="text-[12.5px] font-medium text-fog">Auto runs</p>
          <span className="ml-auto text-[11px] text-muted">{schedules.length} of 10</span>
        </div>

        <div className="rounded-md border border-line-soft bg-ink-950 px-2.5 py-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-semibold leading-none text-fog">
              {usage ? used.toLocaleString() : '—'}
            </span>
            <span className="text-[11px] text-muted">tokens today</span>
            <span className="ml-auto text-[11px] text-muted">
              {cap > 0 ? `cap ${cap.toLocaleString()}` : 'no cap'}
            </span>
          </div>
          {cap > 0 && (
            <div
              className="mt-2 h-1 overflow-hidden rounded-full bg-ink-800"
              role="progressbar"
              aria-label="Today's tokens against the daily cap"
              aria-valuemin={0}
              aria-valuemax={cap}
              aria-valuenow={Math.min(used, cap)}
            >
              <div
                className={cn('h-full rounded-full', capped ? 'bg-danger' : 'bg-accent')}
                style={{ width: `${Math.min(100, Math.max(0, (used / cap) * 100))}%` }}
              />
            </div>
          )}
          {capped ? (
            <p className="mt-2 text-[11px] leading-snug text-warn">
              Today&apos;s cap is reached. Scheduled runs are paused until tomorrow; chat runs are not blocked.
            </p>
          ) : (
            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              {cap > 0
                ? usage
                  ? `A scheduled run stops at this total. ${Math.max(0, cap - used).toLocaleString()} left today.`
                  : 'A scheduled run stops at this total.'
                : 'No daily cap is set. Every scheduled run counts toward today’s total.'}
            </p>
          )}
          {onOpenState && (
            <button
              type="button"
              onClick={onOpenState}
              className="mt-1.5 text-[11px] text-accent-soft underline-offset-2 transition hover:underline"
            >
              Change the cap in State
            </button>
          )}
          {usageError && <p className="mt-1.5 text-[11px] text-danger">{usageError}</p>}
        </div>
      </section>

      <section className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[12.5px] font-medium text-fog">Schedules</p>
          {loading && <span className="text-[11px] text-muted">loading…</span>}
        </div>

        {loadError && (
          <p role="alert" className="mb-2 text-[11px] text-danger">
            {loadError}
          </p>
        )}
        {actionError && (
          <p role="alert" className="mb-2 text-[11px] text-danger">
            {actionError}
          </p>
        )}

        {schedules.length === 0 && !loading ? (
          <p className="text-[11px] leading-relaxed text-muted">
            No schedules yet. A scheduled run starts only while this agent is idle and is not waiting
            for approval; a read-only agent never wakes. A skipped slot is not replayed.
          </p>
        ) : (
          <div className="border-t border-line-soft">
            {schedules.map((schedule) => {
              const channel = schedule.channelId
                ? channels.find((entry) => entry.id === schedule.channelId)
                : null;
              const label = excerpt(schedule.prompt);
              return (
                <div key={schedule.id} className="flex items-start gap-2 border-b border-line-soft py-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={schedule.enabled}
                    aria-label={`${schedule.enabled ? 'Disable' : 'Enable'} scheduled run: ${label}`}
                    disabled={busyId === schedule.id}
                    onClick={() => void toggle(schedule)}
                    className={cn(
                      'relative mt-0.5 h-3.5 w-6 shrink-0 rounded-full transition disabled:opacity-50',
                      schedule.enabled ? 'bg-accent' : 'bg-ink-700',
                    )}
                    title={schedule.enabled ? 'Enabled' : 'Disabled'}
                  >
                    <span
                      className={cn(
                        'absolute top-0.5 size-2.5 rounded-full bg-fog transition-all',
                        schedule.enabled ? 'left-3' : 'left-0.5',
                      )}
                    />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className={cn('text-[11.5px] font-medium', schedule.enabled ? 'text-fog' : 'text-muted')}>
                      {scheduleLabel(schedule)}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted" title={schedule.prompt}>
                      {label}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {schedule.enabled ? `Next run: ${formatNextRun(schedule.nextRunAt)}` : 'Paused'}
                      {channel ? ` · #${channel.name}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError('');
                      setPendingDelete(schedule);
                    }}
                    aria-label={`Delete schedule: ${label}`}
                    title="Delete schedule"
                    className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded text-dim transition hover:bg-ink-800 hover:text-danger"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="p-4">
        <div className="mb-2 flex items-center gap-1.5">
          <Plus size={12} className="text-muted" />
          <p className="text-[12.5px] font-medium text-fog">New schedule</p>
        </div>

        <div className="space-y-2.5">
          <div>
            <label className="label" htmlFor={promptId}>
              Prompt
            </label>
            <textarea
              id={promptId}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              rows={3}
              maxLength={4000}
              placeholder="Write the morning report from the task board."
              className="textarea text-[12px]"
            />
          </div>

          <div>
            <label className="label" htmlFor={intervalId}>
              Repeat
            </label>
            <select
              id={intervalId}
              value={repeat}
              onChange={(event) => setRepeat(event.target.value as ScheduleInterval)}
              className="select h-8 text-[12px]"
            >
              <option value="hourly">Hourly</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </div>

          {repeat === 'weekly' && (
            <div>
              <label className="label" htmlFor={weekdayId}>
                Weekday
              </label>
              <select
                id={weekdayId}
                value={weekday}
                onChange={(event) => setWeekday(event.target.value)}
                className="select h-8 text-[12px]"
              >
                {WEEKDAYS.map((day, index) => (
                  <option key={day} value={index}>
                    {day}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            {repeat !== 'hourly' && (
              <div>
                <label className="label" htmlFor={hourId}>
                  Hour
                </label>
                <input
                  id={hourId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={23}
                  step={1}
                  value={hour}
                  onChange={(event) => setHour(event.target.value)}
                  className="input h-8 font-mono text-[12px]"
                />
              </div>
            )}
            <div>
              <label className="label" htmlFor={minuteId}>
                Minute
              </label>
              <input
                id={minuteId}
                type="number"
                inputMode="numeric"
                min={0}
                max={59}
                step={1}
                value={minute}
                onChange={(event) => setMinute(event.target.value)}
                className="input h-8 font-mono text-[12px]"
              />
            </div>
          </div>
          {!timingValid && (
            <p className="text-[11px] text-muted">Hour must be 0–23 and minute 0–59.</p>
          )}

          {bot.teamId && (
            <div>
              <label className="label" htmlFor={channelSelectId}>
                Channel
              </label>
              <select
                id={channelSelectId}
                value={channelId}
                onChange={(event) => setChannelId(event.target.value)}
                className="select h-8 text-[12px]"
              >
                <option value="">Team default</option>
                {channels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    #{channel.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => void create()}
            disabled={!canCreate}
            className="btn btn-primary h-8 w-full text-[11.5px]"
          >
            {creating ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
            {creating ? 'Saving…' : 'Add schedule'}
          </button>

          <p className="text-[11px] leading-relaxed text-muted">
            Times use this computer&apos;s timezone. The server computes the first slot when you save.
          </p>

          {savedNextRun && (
            <p role="status" className="flex items-start gap-1.5 text-[11px] text-ok">
              <Check size={11} className="mt-0.5 shrink-0" />
              Scheduled. Next run: {formatNextRun(savedNextRun)}.
            </p>
          )}
          {formError && (
            <p role="alert" className="flex items-start gap-1.5 text-[11px] text-danger">
              <AlertTriangle size={11} className="mt-0.5 shrink-0" />
              {formError}
            </p>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this schedule?"
        message={`The schedule stops. Past runs and their messages stay. This cannot be undone.${deleteError ? ` ${deleteError}` : ''}`}
        confirmLabel="Delete schedule"
        busy={deleting}
        onClose={() => {
          if (deleting) return;
          setPendingDelete(null);
          setDeleteError('');
        }}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
