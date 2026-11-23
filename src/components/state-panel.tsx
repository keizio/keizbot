'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Check,
  ChevronRight,
  Copy,
  FolderOpen,
  ListChecks,
  Shield,
  Sparkles,
} from 'lucide-react';
import type { Approval, Autonomy, Bot, Run, Task } from '@/lib/types';
import { BOT_TOOLS } from '@/lib/types';
import { AutonomyControl } from '@/components/autonomy-control';
import { StatusPill } from '@/components/status-pill';
import { api } from '@/lib/client/api';
import { formatRelative } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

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
  const contextMenu = useContextMenu();
  // The meter measures against the history allowance the run actually uses, not
  // the whole model window. Measuring against the window made the bar top out at
  // 75% and the old 85% warning could never fire.
  const allowance = Math.max(1, contextBudget ?? contextWindow);
  const done = tasks.filter((task) => task.status === 'done').length;
  const open = tasks.filter((task) => !['done', 'cancelled'].includes(task.status)).length;
  const blocked = tasks.filter((task) => task.status === 'blocked').length;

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
