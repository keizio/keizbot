'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  CircleDot,
  Clock3,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { StatusPill, TaskPill } from '@/components/status-pill';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { copyText, useContextMenu } from '@/components/ui/context-menu';
import { agentContextItems } from '@/lib/context-menus';
import { api, isUnauthorized } from '@/lib/client/api';
import { BotAvatar } from '@/lib/avatar';
import type { Approval, Bot, Run, Task } from '@/lib/types';
import { cn, formatRelative, truncate } from '@/lib/utils';

interface Overview {
  bots: Bot[];
  tasks: Record<string, Task[]>;
  runs: Record<string, Run[]>;
  approvals: Record<string, Approval[]>;
  stats: {
    bots: number;
    running: number;
    needsYou: number;
    openTasks: number;
    doneTasks: number;
  };
}

interface ProviderView {
  nearaiKeySet: boolean;
  openaiKeySet: boolean;
}

function SectionHead({
  title,
  note,
  action,
}: {
  title: string;
  note?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-baseline gap-2">
      <h2 className="text-[12px] font-medium text-fog">{title}</h2>
      {note && <span className="text-[11px] text-dim">{note}</span>}
      <div className="ml-auto">{action}</div>
    </div>
  );
}

export default function HomePage() {
  const router = useRouter();
  const contextMenu = useContextMenu();
  const [data, setData] = useState<Overview | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Bot | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [providers, setProviders] = useState<ProviderView | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const load = async () => {
      try {
        const [overview, settings] = await Promise.all([
          api<Overview>('/api/overview'),
          api<{ settings: ProviderView }>('/api/settings'),
        ]);
        setData(overview);
        setProviders(settings.settings);
      } catch (cause) {
        if (!isUnauthorized(cause)) {
          setError(cause instanceof Error ? cause.message : 'Could not load the agents');
        }
      }
    };
    void load();
    timer = setInterval(load, 8_000);
    return () => {
      if (timer) clearInterval(timer);
    };
  }, []);

  const pending = data
    ? Object.values(data.approvals).flat().filter((approval) => approval.status === 'pending')
    : [];
  const running = data?.bots.filter((bot) => bot.status === 'running') ?? [];

  const openBotMenu = (event: React.MouseEvent, bot: Bot) => {
    contextMenu.open(
      event,
      agentContextItems(bot, {
        onOpen: () => router.push(`/bots/${bot.id}`),
        onEdit: () => router.push(`/bots/new?edit=${bot.id}`),
        onDelete: () => setPendingDelete(bot),
      }),
    );
  };

  const removeBot = async () => {
    const bot = pendingDelete;
    if (!bot) return;
    setDeleting(true);
    try {
      await api(`/api/bots/${bot.id}`, { method: 'DELETE' });
      setData((prev) =>
        prev
          ? {
              ...prev,
              bots: prev.bots.filter((item) => item.id !== bot.id),
              stats: { ...prev.stats, bots: Math.max(0, prev.stats.bots - 1) },
            }
          : prev,
      );
      setPendingDelete(null);
      router.refresh();
    } finally {
      setDeleting(false);
    }
  };
  const recentRuns = data
    ? Object.entries(data.runs)
        .flatMap(([botId, runs]) => runs.map((run) => ({ ...run, botId })))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, 8)
    : [];
  const openTasks = data
    ? data.bots
        .flatMap((bot) =>
          (data.tasks[bot.id] ?? [])
            .filter((task) => !['done', 'cancelled'].includes(task.status))
            .map((task) => ({ ...task, botName: bot.name, avatarSeed: bot.avatarSeed })),
        )
        .sort((a, b) => {
          if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
          if (b.status === 'in_progress' && a.status !== 'in_progress') return 1;
          return a.createdAt.localeCompare(b.createdAt);
        })
        .slice(0, 8)
    : [];

  return (
    <AppShell
      title="Agents"
      subtitle="Local teammates, workspaces and task boards"
      actions={
        <Link href="/bots/new" className="btn btn-primary h-7">
          <Plus size={12} /> New agent
        </Link>
      }
    >
      <div className="enter">
        <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-line-soft pb-2.5">
          <p className="text-[11px] text-dim">
            <span className="text-ink-soft">{data?.stats.bots ?? '—'}</span> teammates
          </p>
          <span className="text-dim">·</span>
          <p className="text-[11px] text-dim">
            <span className="text-ink-soft">{data?.stats.openTasks ?? 0}</span> open tasks
          </p>
          <span className="text-dim">·</span>
          <p className="text-[11px] text-dim">
            <span className="text-ink-soft">{data?.stats.running ?? 0}</span> working
          </p>
          {data?.stats.needsYou ? (
            <span className="chip chip-amber ml-auto">
              <ShieldAlert size={9} /> {data.stats.needsYou} needs you
            </span>
          ) : (
            <span className="ml-auto text-[11px] text-dim">No approvals waiting</span>
          )}
        </div>

        {error && (
          <div className="mb-3 rounded-md border border-danger/30 bg-danger/[0.07] px-3 py-2 text-[11.5px] text-danger">
            {error}
          </div>
        )}

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_292px]">
          <div className="min-w-0">
            <section className="mb-5">
              <SectionHead
                title="Needs you"
                note={`${pending.length} approvals · ${running.length} working`}
                action={
                  <Link href="/tasks" className="text-[11px] text-muted hover:text-fog">
                    Task board →
                  </Link>
                }
              />
              <div className="border-y border-line-soft">
                {!data ? (
                  <div className="h-9 shimmer opacity-50" />
                ) : pending.length === 0 && running.length === 0 ? (
                  <div className="flex items-center gap-2 py-2.5 text-[11.5px] text-dim">
                    <CheckCircle2 size={12} className="text-ok" />
                    Nothing waiting. Agents are idle.
                  </div>
                ) : (
                  <>
                    {pending.map((approval) => {
                      const bot = data.bots.find((item) => item.id === approval.botId);
                      return (
                        <Link
                          key={approval.id}
                          href={bot ? `/bots/${bot.id}` : '/'}
                          onContextMenu={(event) => bot ? openBotMenu(event, bot) : undefined}
                          className="row-hover flex items-center gap-2 border-b border-line-soft px-1 py-2 last:border-b-0"
                        >
                          {bot && <BotAvatar seed={bot.avatarSeed} size={20} className="rounded-[5px]" />}
                          <span className="truncate text-[11.5px] text-fog">
                            <span className="font-medium">{bot?.name ?? 'Agent'}</span>{' '}
                            <span className="text-dim">needs approval</span>
                          </span>
                          <span className="truncate text-[11px] text-muted">{approval.summary}</span>
                          <span className="ml-auto shrink-0 text-[11px] text-dim">
                            {formatRelative(approval.createdAt)}
                          </span>
                        </Link>
                      );
                    })}
                    {running.map((bot) => (
                      <Link
                        key={bot.id}
                        href={`/bots/${bot.id}`}
                        onContextMenu={(event) => openBotMenu(event, bot)}
                        className="row-hover flex items-center gap-2 border-b border-line-soft px-1 py-2 last:border-b-0"
                      >
                        <BotAvatar seed={bot.avatarSeed} size={20} className="rounded-[5px]" />
                        <span className="truncate text-[11.5px] text-fog">
                          <span className="font-medium">{bot.name}</span>{' '}
                          <span className="text-dim">is working</span>
                        </span>
                        <span className="truncate text-[11px] text-muted">{bot.activity}</span>
                        <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-accent">
                          <span className="size-1 animate-pulse rounded-full bg-accent" />
                          live
                        </span>
                      </Link>
                    ))}
                  </>
                )}
              </div>
            </section>

            <section>
              <SectionHead
                title="All agents"
                note="persistent teammates"
                action={
                  <Link href="/bots/new" className="text-[11px] text-muted hover:text-fog">
                    + new
                  </Link>
                }
              />
              {!data ? (
                <div className="space-y-1">
                  {[0, 1, 2, 3].map((index) => (
                    <div key={index} className="h-10 shimmer opacity-50" />
                  ))}
                </div>
              ) : data.bots.length === 0 ? (
                <div className="flex items-center gap-3 border border-dashed border-line px-3 py-6">
                  <BotAvatar seed="keiz-empty" size={36} className="rounded-[10px]" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] text-fog">No agents yet.</p>
                    <p className="text-[11px] text-dim">
                      Describe a role and keizbot builds the workspace, skills and guardrails.
                    </p>
                  </div>
                  <Link href="/bots/new" className="btn btn-primary h-7 shrink-0">
                    Create agent
                  </Link>
                </div>
              ) : (
                <div className="border-t border-line-soft">
                  <div className="hidden grid-cols-[minmax(0,1.5fr)_140px_minmax(0,1.2fr)_80px_70px] items-center gap-3 border-b border-line-soft px-2 py-1.5 text-[11px] text-dim lg:grid">
                    <span>Agent</span>
                    <span>Provider</span>
                    <span>Activity</span>
                    <span>Tasks</span>
                    <span className="text-right">State</span>
                  </div>
                  {data.bots.map((bot) => {
                    const tasks = data.tasks[bot.id] ?? [];
                    const open = tasks.filter(
                      (task) => !['done', 'cancelled'].includes(task.status),
                    ).length;
                    return (
                      <Link
                        key={bot.id}
                        href={`/bots/${bot.id}`}
                        onContextMenu={(event) => openBotMenu(event, bot)}
                        className="row-hover grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-line-soft px-2 py-2.5 lg:grid-cols-[minmax(0,1.5fr)_140px_minmax(0,1.2fr)_80px_70px]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <BotAvatar seed={bot.avatarSeed} size={30} className="shrink-0 rounded-[8px]" />
                          <div className="min-w-0">
                            <p className="truncate text-[12.5px] font-medium text-fog">{bot.name}</p>
                            <p className="truncate text-[11px] text-dim">{bot.role}</p>
                          </div>
                        </div>
                        <div className="hidden min-w-0 lg:block">
                          <p className="truncate text-[11px] text-muted">{bot.provider}</p>
                          <p className="truncate font-mono text-[11px] text-dim">
                            {bot.model.replace(/^nearai\//, '').split('/').pop()}
                          </p>
                        </div>
                        <p className="hidden truncate text-[11px] text-muted lg:block">{bot.activity}</p>
                        <span className="hidden text-[11px] text-muted lg:block">
                          {open} open
                        </span>
                        <div className="flex items-center justify-end gap-1.5">
                          <StatusPill status={bot.status} />
                          <ArrowUpRight size={12} className="text-dim" />
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>

            {openTasks.length > 0 && (
              <section className="mt-5">
                <SectionHead
                  title="Open tasks"
                  note={`${openTasks.length} shown`}
                  action={
                    <Link href="/tasks" className="text-[11px] text-muted hover:text-fog">
                      board →
                    </Link>
                  }
                />
                <div className="border-t border-line-soft">
                  {openTasks.map((task) => (
                    <Link
                      key={task.id}
                      href={`/bots/${task.botId}`}
                      onContextMenu={(event) =>
                        contextMenu.open(event, [
                          { type: 'item', label: 'Open agent', onSelect: () => router.push(`/bots/${task.botId}`) },
                          { type: 'separator' },
                          { type: 'item', label: 'Copy title', onSelect: () => void copyText(task.title) },
                          { type: 'item', label: 'Copy task ID', onSelect: () => void copyText(task.id) },
                          { type: 'item', label: 'Copy agent name', onSelect: () => void copyText(task.botName) },
                        ])
                      }
                      className="row-hover flex items-center gap-2 border-b border-line-soft px-2 py-2 last:border-b-0"
                    >
                      <BotAvatar seed={task.avatarSeed} size={16} className="rounded-[4px]" />
                      <span className="min-w-0 flex-1 truncate text-[11.5px] text-fog">{task.title}</span>
                      <span className="hidden text-[11px] text-dim sm:block">{task.botName}</span>
                      <TaskPill status={task.status} />
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </div>

          <aside className="flex min-w-0 flex-col gap-5">
            <section>
              <SectionHead title="Recent runs" />
              <div className="border-y border-line-soft">
                {recentRuns.length === 0 ? (
                  <p className="py-3 text-[11px] text-dim">No runs yet.</p>
                ) : (
                  recentRuns.map((run) => {
                    const bot = data?.bots.find((item) => item.id === run.botId);
                    return (
                      <div
                        key={run.id}
                        className="flex items-start gap-2 border-b border-line-soft py-2 last:border-b-0"
                      >
                        <CircleDot
                          size={10}
                          className={cn(
                            'mt-1 shrink-0',
                            run.status === 'failed'
                              ? 'text-danger'
                              : run.status === 'waiting_approval'
                                ? 'text-warn'
                                : run.status === 'done'
                                  ? 'text-ok'
                                  : 'text-accent',
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11px] text-fog">
                            {bot?.name ?? 'Agent'}{' '}
                            <span className="text-dim">· {run.status.replace('_', ' ')}</span>
                          </p>
                          <p className="truncate text-[11px] text-dim">
                            {run.summary ? truncate(run.summary, 54) : run.trigger}
                          </p>
                        </div>
                        <span className="shrink-0 text-[11px] text-dim">
                          {formatRelative(run.startedAt)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            <section>
              <SectionHead
                title="Providers"
                action={
                  <Link href="/settings" className="text-[11px] text-muted hover:text-fog">
                    settings
                  </Link>
                }
              />
              <dl className="border-y border-line-soft py-1.5 text-[11px]">
                <div className="flex items-center justify-between py-1">
                  <dt className="text-muted">NEAR AI</dt>
                  <dd className={providers?.nearaiKeySet ? 'text-ok' : 'text-dim'}>
                    {providers?.nearaiKeySet ? 'key set' : 'no key'}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1">
                  <dt className="text-muted">OpenAI-compatible</dt>
                  <dd className={providers?.openaiKeySet ? 'text-ok' : 'text-dim'}>
                    {providers?.openaiKeySet ? 'key set' : 'no key'}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1">
                  <dt className="text-muted">Fallback</dt>
                  <dd className="text-dim">offline</dd>
                </div>
              </dl>
            </section>

            <section className="border-t border-line-soft pt-3">
              <div className="flex items-start gap-2 text-[11px] leading-relaxed text-dim">
                <Clock3 size={12} className="mt-0.5 shrink-0" />
                <p>
                  Workspaces, conversations, files and wrapped passkey seeds stay on this machine.
                  Approvals gate writes and commands.
                </p>
              </div>
            </section>
          </aside>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this agent?"
        message={
          pendingDelete
            ? `${pendingDelete.name}, its workspace, tasks, messages and approvals will be removed. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete agent"
        busy={deleting}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => void removeBot()}
      />
    </AppShell>
  );
}
