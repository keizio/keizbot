'use client';

import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  ChevronRight,
  Copy,
  FolderOpen,
  Gauge,
  ListChecks,
  Shield,
  Sparkles,
} from 'lucide-react';
import type { Approval, Autonomy, Bot, Run, Task, UsageSummary } from '@/lib/types';
import { BOT_TOOLS } from '@/lib/types';
import { AutonomyControl } from '@/components/autonomy-control';
import { StatusPill } from '@/components/status-pill';
import { api } from '@/lib/client/api';
import { formatRelative } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

function localDayKey(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function StatePanel({
  bot,
  tasks,
  runs,
  approvals,
  contextTokens,
  contextWindow,
  contextBudget,
  compactedMessages,
  workspace,
  onBotChange,
}: {
  bot: Bot;
  tasks: Task[];
  runs: Run[];
  approvals: Approval[];
  contextTokens: number;
  contextWindow: number;
  contextBudget?: number;
  compactedMessages?: number;
  workspace?: string;
  onBotChange: (bot: Bot) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [usageError, setUsageError] = useState('');
  const [capDraft, setCapDraft] = useState(String(bot.dailyTokenCap ?? 0));
  const [capSaving, setCapSaving] = useState(false);
  const [capError, setCapError] = useState('');
  const [capSaved, setCapSaved] = useState(false);
  const contextMenu = useContextMenu();
  const capFieldId = useId();
  const capHintId = `${capFieldId}-hint`;
  // The meter measures against the history allowance the run actually uses, not
  // the whole model window. Measuring against the window made the bar top out at
  // 75% and the old 85% warning could never fire.
  const allowance = Math.max(1, contextBudget ?? contextWindow);
  const done = tasks.filter((task) => task.status === 'done').length;
  const open = tasks.filter((task) => !['done', 'cancelled'].includes(task.status)).length;
  const blocked = tasks.filter((task) => task.status === 'blocked').length;

  useEffect(() => {
    let alive = true;
    void api<UsageSummary>('/api/usage?days=7')
      .then((result) => {
        if (!alive) return;
        setUsage(result);
        setUsageError('');
      })
      .catch((cause) => {
        if (alive) setUsageError(cause instanceof Error ? cause.message : 'Usage unavailable');
      });
    return () => {
      alive = false;
    };
  }, [bot.id, runs]);

  useEffect(() => {
    setCapDraft(String(bot.dailyTokenCap ?? 0));
  }, [bot.dailyTokenCap]);

  const todayKey = localDayKey(new Date());
  const todaysRuns = runs.filter((run) => localDayKey(run.startedAt) === todayKey);
  const botUsage = usage?.bots.find((entry) => entry.botId === bot.id);
  const todayTokens = botUsage?.todayTokens
    ?? todaysRuns.reduce((sum, run) => sum + (run.usage?.totalTokens ?? 0), 0);
  const cap = botUsage?.cap ?? bot.dailyTokenCap ?? 0;
  const capped = cap > 0 && todayTokens >= cap;

  const capNumber = Number(capDraft);
  const capDraftValid =
    /^\d+$/.test(capDraft.trim())
    && Number.isInteger(capNumber)
    && capNumber >= 0
    && capNumber <= 100_000_000;
  const capDirty = capDraftValid && capNumber !== cap;

  const saveCap = async () => {
    if (!capDraftValid) {
      setCapError('Enter a whole number from 0 to 100,000,000. 0 means no cap.');
      return;
    }
    setCapSaving(true);
    setCapError('');
    setCapSaved(false);
    try {
      const result = await api<{ bot: Bot }>(`/api/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ dailyTokenCap: capNumber }),
      });
      setUsage((current) =>
        current
          ? {
              ...current,
              bots: current.bots.map((entry) =>
                entry.botId === bot.id
                  ? { ...entry, cap: capNumber, capped: capNumber > 0 && entry.todayTokens >= capNumber }
                  : entry,
              ),
            }
          : current,
      );
      setCapSaved(true);
      onBotChange(result.bot);
    } catch (cause) {
      setCapError(cause instanceof Error ? cause.message : 'Could not save the cap');
    } finally {
      setCapSaving(false);
    }
  };

  const setAutonomy = async (autonomy: Autonomy) => {
    setSaving(true);
    try {
      const result = await api<{ bot: Bot }>(`/api/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ autonomy }),
      });
      onBotChange(result.bot);
    } finally {
      setSaving(false);
    }
  };

  const toggleTool = async (tool: string) => {
    const tools = bot.tools.includes(tool)
      ? bot.tools.filter((item) => item !== tool)
      : [...bot.tools, tool];
    setSaving(true);
    try {
      const result = await api<{ bot: Bot }>(`/api/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ tools }),
      });
      onBotChange(result.bot);
    } finally {
      setSaving(false);
    }
  };

  const copyPath = async () => {
    if (!workspace) return;
    await navigator.clipboard.writeText(workspace);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="divide-y divide-line-soft">
      <section className="p-4">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-medium text-fog">Live state</p>
            <p className="truncate text-[11.5px] text-dim">{bot.activity}</p>
          </div>
          <StatusPill status={bot.status} />
        </div>
        <div className="mt-3 grid grid-cols-3 border-t border-line-soft pt-3">
          {[
            { label: 'open', value: open, color: 'text-fog' },
            { label: 'blocked', value: blocked, color: blocked ? 'text-danger' : 'text-fog' },
            { label: 'done', value: done, color: 'text-ok' },
          ].map((item) => (
            <div key={item.label} className="text-center first:text-left last:text-right">
              <p className={`text-[17px] font-semibold leading-none ${item.color}`}>{item.value}</p>
              <p className="mt-1 text-[11.5px] text-dim">{item.label}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="p-4">
        <div className="mb-2 flex items-center gap-2">
          <Gauge size={12} className="text-accent" />
          <span className="text-[12.5px] font-medium text-fog">Today</span>
          {capped && <span className="chip chip-amber ml-auto h-[18px] text-[11px]">capped</span>}
        </div>
        <div className="grid grid-cols-3 border-t border-line-soft pt-3">
          {[
            { label: 'tokens', value: todayTokens.toLocaleString() },
            { label: 'daily cap', value: cap > 0 ? cap.toLocaleString() : 'no cap' },
            { label: 'runs', value: (botUsage?.runsToday ?? todaysRuns.length).toLocaleString() },
          ].map((item) => (
            <div key={item.label} className="text-center first:text-left last:text-right">
              <p className="text-[15px] font-semibold leading-none text-fog">{item.value}</p>
              <p className="mt-1 text-[11px] text-muted">{item.label}</p>
            </div>
          ))}
        </div>
        {capped && (
          <p className="mt-2 text-[11px] leading-snug text-warn">
            Scheduled runs are paused until tomorrow. Chat runs are not blocked.
          </p>
        )}
        {usageError && (
          <p role="alert" className="mt-1.5 text-[11px] text-danger">
            {usageError}
          </p>
        )}

        <div className="mt-3 border-t border-line-soft pt-2">
          <p className="mb-1 text-[11px] text-muted">All agents · last 7 days</p>
          {usage ? (
            usage.days.map((day) => {
              const date = new Date(`${day.date}T00:00:00`);
              return (
                <div key={day.date} className="flex items-center justify-between py-0.5 text-[11px]">
                  <span className="text-muted">
                    {date.toLocaleDateString([], { weekday: 'short' })} {date.getDate()}
                    {day.date === todayKey ? ' · today' : ''}
                  </span>
                  <span className="font-mono text-muted">{day.totalTokens.toLocaleString()}</span>
                </div>
              );
            })
          ) : (
            <p className="text-[11px] text-muted">Usage is loading.</p>
          )}
        </div>

        <div className="mt-3 border-t border-line-soft pt-2">
          <label htmlFor={capFieldId} className="text-[11px] text-muted">
            Daily cap
          </label>
          <div className="mt-1 flex items-center gap-1.5">
            <input
              id={capFieldId}
              type="number"
              inputMode="numeric"
              min={0}
              max={100_000_000}
              step={1}
              value={capDraft}
              onChange={(event) => {
                setCapDraft(event.target.value);
                setCapError('');
                setCapSaved(false);
              }}
              aria-invalid={!capDraftValid}
              aria-describedby={capHintId}
              className="input h-8 min-w-0 flex-1 font-mono text-[12px]"
            />
            <button
              type="button"
              onClick={() => void saveCap()}
              disabled={capSaving || !capDraftValid || !capDirty}
              className="btn btn-soft h-8 shrink-0 px-2 text-[11px]"
            >
              {capSaving ? 'Saving…' : 'Save'}
            </button>
          </div>
          <p id={capHintId} className="mt-1 text-[11px] leading-snug text-muted">
            0 means no cap. Scheduled runs stop at this total; chat runs still count and are never blocked.
          </p>
          {!capDraftValid && (
            <p className="mt-1 text-[11px] text-muted">
              Enter a whole number from 0 to 100,000,000.
            </p>
          )}
          {capError && (
            <p role="alert" className="mt-1 text-[11px] text-danger">
              {capError}
            </p>
          )}
          {capSaved && (
            <p role="status" className="mt-1 flex items-center gap-1 text-[11px] text-ok">
              <Check size={10} /> Cap saved
            </p>
          )}
        </div>
      </section>

      <section className="p-4">
        <div className="mb-2 flex items-center gap-2">
          <span className="text-[12.5px] font-medium text-fog">Context</span>
          <span className="ml-auto text-[11px] text-muted">
            {Math.min(100, Math.round((contextTokens / allowance) * 100))}%
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-ink-800">
          <div
            className={
              compactedMessages
                ? 'h-full rounded-full bg-warn'
                : 'h-full rounded-full bg-accent'
            }
            style={{ width: `${Math.min(100, Math.max(0, (contextTokens / allowance) * 100))}%` }}
          />
        </div>
        <p className="mt-1.5 text-[11px] text-muted">
          ~{contextTokens.toLocaleString()} of {Math.round(allowance / 1000)}k history tokens
          {contextBudget && contextBudget !== contextWindow
            ? ` · ${Math.round(contextWindow / 1000)}k window`
            : ''}
        </p>
        {compactedMessages ? (
          <p className="mt-1 text-[11px] text-muted">
            {compactedMessages} older {compactedMessages === 1 ? 'message' : 'messages'} left out; a
            short extract is kept.
          </p>
        ) : null}
      </section>

      <section className="p-4">
        <div className="mb-2 flex items-center gap-2">
          <Shield size={12} className="text-warn" />
          <p className="text-[12.5px] font-medium text-fog">Execution</p>
          {saving && <span className="ml-auto text-[11.5px] text-dim">saving…</span>}
        </div>
        <AutonomyControl
          value={bot.autonomy}
          disabled={saving}
          onChange={(autonomy) => void setAutonomy(autonomy)}
        />
      </section>

      <section className="p-4">
        <p className="mb-2 text-[12.5px] font-medium text-fog">Runtime</p>
        <dl className="space-y-1.5 text-[11.5px]">
          <div
            className="flex justify-between gap-3"
            onContextMenu={(event) =>
              contextMenu.open(event, [
                { type: 'item', label: 'Copy provider', onSelect: () => void copyText(bot.provider) },
              ])
            }
          >
            <dt className="text-dim">provider</dt>
            <dd className="truncate font-mono text-muted">{bot.provider}</dd>
          </div>
          <div
            className="flex justify-between gap-3"
            onContextMenu={(event) =>
              contextMenu.open(event, [
                { type: 'item', label: 'Copy model', onSelect: () => void copyText(bot.model) },
              ])
            }
          >
            <dt className="text-dim">model</dt>
            <dd className="max-w-[190px] truncate font-mono text-muted" title={bot.model}>
              {bot.model.replace(/^nearai\//, '')}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-dim">skills</dt>
            <dd className="text-muted">{bot.skills.length}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-dim">approvals</dt>
            <dd className={approvals.length ? 'text-warn' : 'text-muted'}>{approvals.length}</dd>
          </div>
        </dl>
        {workspace && (
          <button
            type="button"
            onClick={() => void copyPath()}
            onContextMenu={(event) =>
              contextMenu.open(event, [
                { type: 'item', label: 'Copy workspace path', onSelect: () => void copyText(workspace ?? '') },
                { type: 'item', label: 'Copy agent ID', onSelect: () => void copyText(bot.id) },
              ])
            }
            className="mt-3 flex w-full items-center gap-2 rounded border border-line-soft bg-ink-950 px-2 py-1.5 text-left transition hover:border-line"
            title="Copy workspace path"
          >
            <FolderOpen size={11} className="shrink-0 text-accent/80" />
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-dim">{workspace}</span>
            {copied ? <Check size={10} className="text-ok" /> : <Copy size={10} className="text-dim" />}
          </button>
        )}
      </section>

      <section className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[12.5px] font-medium text-fog">Tools</p>
          <span className="text-[11.5px] text-dim">
            {bot.tools.length} of {BOT_TOOLS.length}
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {BOT_TOOLS.map((tool) => (
            <span
              key={tool}
              onContextMenu={(event) =>
                contextMenu.open(event, [
                  { type: 'item', label: 'Copy tool name', onSelect: () => void copyText(tool) },
                  ...(tool === 'load_skill'
                    ? [{ type: 'item' as const, label: 'Always on', disabled: true, onSelect: () => undefined }]
                    : [{
                        type: 'item' as const,
                        label: bot.tools.includes(tool) ? 'Disable tool' : 'Enable tool',
                        onSelect: () => void toggleTool(tool),
                      }]),
                ])
              }
              className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${
                bot.tools.includes(tool)
                  ? 'border-line-soft bg-ink-950 text-muted'
                  : 'border-transparent text-dim/40 line-through'
              }`}
            >
              {tool}
            </span>
          ))}
        </div>
      </section>

      {bot.skills.length > 0 && (
        <section className="p-4">
          <div className="mb-2 flex items-center gap-2">
            <Sparkles size={12} className="text-violet" />
            <p className="text-[12.5px] font-medium text-fog">Skills</p>
          </div>
          <div className="space-y-2.5">
            {bot.skills.map((skill) => (
              <div
                key={skill.id}
                onContextMenu={(event) =>
                  contextMenu.open(event, [
                    { type: 'item', label: 'Copy skill name', onSelect: () => void copyText(skill.name) },
                    {
                      type: 'item',
                      label: 'Copy load_skill command',
                      onSelect: () => void copyText(`load_skill("${skill.name}")`),
                    },
                    ...(skill.source
                      ? [{ type: 'item' as const, label: 'Copy source URL', onSelect: () => void copyText(skill.source!.sourceUrl) }]
                      : []),
                  ])
                }
              >
                <p className="text-[12px] text-fog">{skill.name}</p>
                <p className="line-clamp-2 text-[11px] leading-snug text-dim">{skill.description}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="p-4">
        <p className="mb-2 text-[12.5px] font-medium text-fog">Recent runs</p>
        {runs.length === 0 ? (
          <p className="text-[11.5px] text-dim">No runs yet.</p>
        ) : (
          <div className="space-y-1">
            {runs.slice(0, 6).map((run) => (
              <div
                key={run.id}
                className="flex items-center gap-2 py-0.5"
                onContextMenu={(event) =>
                  contextMenu.open(event, [
                    { type: 'item', label: 'Copy run ID', onSelect: () => void copyText(run.id) },
                    { type: 'item', label: 'Copy status', onSelect: () => void copyText(run.status) },
                    { type: 'item', label: 'Copy summary', disabled: !run.summary, onSelect: () => void copyText(run.summary) },
                  ])
                }
              >
                <span
                  className={`size-1.5 rounded-full ${
                    run.status === 'done'
                      ? 'bg-ok'
                      : run.status === 'failed'
                        ? 'bg-danger'
                        : run.status === 'waiting_approval'
                          ? 'bg-warn'
                          : 'bg-accent'
                  }`}
                />
                <span className="truncate text-[11.5px] capitalize text-muted">
                  {run.status.replace('_', ' ')}
                </span>
                {run.usage && (
                  <span
                    className="shrink-0 font-mono text-[11px] text-muted"
                    title={`${run.usage.inputTokens.toLocaleString()} input · ${run.usage.outputTokens.toLocaleString()} output tokens`}
                  >
                    {run.usage.totalTokens.toLocaleString()} tok
                  </span>
                )}
                <span className="ml-auto shrink-0 text-[11.5px] text-dim">
                  {formatRelative(run.startedAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex gap-2 p-4">
        <Link href="/tasks" className="btn btn-ghost h-8 flex-1 text-[11px]">
          <ListChecks size={11} /> Board
        </Link>
        <Link href="/settings" className="btn btn-ghost h-8 flex-1 text-[11px]">
          Models <ChevronRight size={11} />
        </Link>
      </section>
    </div>
  );
}
