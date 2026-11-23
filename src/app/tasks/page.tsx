'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  CircleDot,
  Loader2,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { BotAvatar } from '@/lib/avatar';
import { api } from '@/lib/client/api';
import type { Bot, Task, TaskStatus } from '@/lib/types';
import { cn, formatRelative } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

type BoardTask = Task & { botName: string; avatarSeed: string };

const COLUMNS: Array<{ status: TaskStatus; label: string; icon: typeof Circle; tint: string }> = [
  { status: 'pending', label: 'Pending', icon: Circle, tint: 'text-dim' },
  { status: 'in_progress', label: 'In progress', icon: CircleDot, tint: 'text-accent' },
  { status: 'blocked', label: 'Blocked', icon: AlertTriangle, tint: 'text-danger' },
  { status: 'done', label: 'Done', icon: CheckCircle2, tint: 'text-ok' },
];

export default function TasksPage() {
  const [tasks, setTasks] = useState<BoardTask[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [botId, setBotId] = useState('');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high'>('normal');
  const [busy, setBusy] = useState(false);
  const contextMenu = useContextMenu();

  const load = async () => {
    const [taskResult, botResult] = await Promise.all([
      api<{ tasks: BoardTask[] }>('/api/tasks'),
      api<{ bots: Bot[] }>('/api/bots'),
    ]);
    setTasks(taskResult.tasks);
    setBots(botResult.bots);
    setBotId((current) => current || botResult.bots[0]?.id || '');
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const visible = useMemo(
    () => (filter === 'all' ? tasks : tasks.filter((task) => task.botId === filter)),
    [tasks, filter],
  );

  const change = async (task: Task, status: TaskStatus) => {
    const result = await api<{ tasks: Task[] }>(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    const bot = tasks.find((item) => item.id === task.id);
    setTasks((prev) =>
      prev.map((item) =>
        item.id === task.id
          ? { ...item, ...result.tasks.find((next) => next.id === task.id), botName: item.botName, avatarSeed: item.avatarSeed }
          : item,
      ),
    );
    void bot;
  };

  const add = async () => {
    if (!title.trim() || !botId) return;
    setBusy(true);
    try {
      await api(`/api/bots/${botId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), detail: '', status: 'pending', priority }),
      });
      setTitle('');
      setAdding(false);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const counts = COLUMNS.map((column) => ({
    ...column,
    count: visible.filter((task) => task.status === column.status).length,
  }));

  return (
    <AppShell
      title="Task board"
      subtitle="Every bot's work, in one place"
      actions={
        <>
          <select value={filter} onChange={(event) => setFilter(event.target.value)} className="select h-8 w-[150px] py-0 text-[12px]">
            <option value="all">All bots</option>
            {bots.map((bot) => (
              <option key={bot.id} value={bot.id}>
                {bot.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => setAdding((value) => !value)} className="btn btn-primary h-8">
            <Plus size={13} /> Add task
          </button>
        </>
      }
    >
      <div className="mb-4 grid grid-cols-2 border-y border-line-soft sm:grid-cols-4">
        {counts.map((column) => {
          const Icon = column.icon;
          return (
            <div key={column.status} className="flex items-center gap-2.5 border-r border-line-soft px-3 py-3 last:border-r-0">
              <Icon size={13} className={column.tint} />
              <span className="text-[12.5px] text-muted">{column.label}</span>
              <span className="ml-auto text-[17px] font-semibold text-fog">{column.count}</span>
            </div>
          );
        })}
      </div>

      {adding && (
        <div className="panel mb-4 flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
          <select value={botId} onChange={(event) => setBotId(event.target.value)} className="select h-9 sm:w-[160px]">
            {bots.map((bot) => (
              <option key={bot.id} value={bot.id}>
                {bot.name}
              </option>
            ))}
          </select>
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void add();
            }}
            placeholder="What needs doing?"
            className="input h-9"
          />
          <select
            value={priority}
            onChange={(event) => setPriority(event.target.value as 'low' | 'normal' | 'high')}
            className="select h-9 sm:w-[120px]"
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
          </select>
          <button type="button" onClick={() => void add()} disabled={busy || !title.trim()} className="btn btn-primary h-9">
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            Add
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="panel h-[320px] shimmer opacity-50" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-4">
          {counts.map((column) => {
            const Icon = column.icon;
            const items = visible.filter((task) => task.status === column.status);
            return (
              <section key={column.status} className="panel flex min-h-[260px] flex-col p-2.5">
                <div className="mb-2 flex items-center gap-2 px-1 py-1">
                  <Icon size={12} className={column.tint} />
                  <h2 className="text-[12.5px] font-medium text-muted">
                    {column.label}
                  </h2>
                  <span className="ml-auto rounded bg-ink-800 px-1.5 text-[11px] text-dim">
                    {items.length}
                  </span>
                </div>
                <div className="flex-1 space-y-2">
                  {items.length === 0 && (
                    <p className="rounded-md border border-dashed border-line-soft px-2 py-6 text-center text-[11.5px] text-dim">
                      Empty
                    </p>
                  )}
                  {items.map((task) => (
                    <article
                      key={task.id}
                      className="group rounded-md border border-line-soft bg-ink-900 p-3 transition duration-150 hover:-translate-y-0.5 hover:border-line"
                      onContextMenu={(event) =>
                        contextMenu.open(event, [
                          {
                            type: 'submenu',
                            label: 'Set status',
                            items: (['pending', 'in_progress', 'blocked', 'done', 'cancelled'] as TaskStatus[]).map((status) => ({
                              type: 'item' as const,
                              label: status.replace('_', ' '),
                              checked: task.status === status,
                              onSelect: () => void change(task, status),
                            })),
                          },
                          { type: 'separator' },
                          { type: 'item', label: 'Copy title', onSelect: () => void copyText(task.title) },
                          ...(task.detail
                            ? [{ type: 'item' as const, label: 'Copy detail', onSelect: () => void copyText(task.detail) }]
                            : []),
                          { type: 'item', label: 'Copy task ID', onSelect: () => void copyText(task.id) },
                          { type: 'separator' },
                          { type: 'item', label: 'Open agent', onSelect: () => { window.location.href = `/bots/${task.botId}`; } },
                        ])
                      }
                    >
                      <div className="flex items-center gap-1.5">
                        <BotAvatar seed={task.avatarSeed} size={16} className="rounded-[5px]" />
                        <Link
                          href={`/bots/${task.botId}`}
                          className="truncate text-[12px] font-medium text-muted hover:text-fog"
                        >
                          {task.botName}
                        </Link>
                        {task.priority === 'high' && (
                          <span className="ml-auto text-[11px] text-warn">High</span>
                        )}
                      </div>
                      <p
                        className={cn(
                          'mt-1.5 text-[12.5px] leading-snug text-fog',
                          task.status === 'done' && 'text-dim line-through',
                        )}
                      >
                        {task.title}
                      </p>
                      {task.detail && (
                        <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-dim">{task.detail}</p>
                      )}
                      <div className="mt-2 flex items-center gap-1">
                        <select
                          value={task.status}
                          onChange={(event) => void change(task, event.target.value as TaskStatus)}
                          className="h-7 flex-1 rounded border border-line bg-ink-950 px-1 text-[11px] text-muted outline-none"
                        >
                          <option value="pending">Pending</option>
                          <option value="in_progress">In progress</option>
                          <option value="blocked">Blocked</option>
                          <option value="done">Done</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                        <span className="text-[11.5px] text-dim">{formatRelative(task.updatedAt)}</span>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <div className="mt-6 flex items-center gap-2 rounded-md border border-line-soft bg-ink-950 px-3.5 py-2.5 text-[12px] text-dim">
        <SlidersHorizontal size={12} className="text-ok" />
        Click a status to change it. Bots can update the same board through their tools, so both stay in sync.
      </div>
    </AppShell>
  );
}
