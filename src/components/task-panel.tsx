'use client';

import { useState } from 'react';
import { Circle, CircleCheck, CircleDot, Plus, ShieldAlert, X } from 'lucide-react';
import type { Task, TaskStatus } from '@/lib/types';
import { TaskPill } from '@/components/status-pill';
import { cn } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

const NEXT: Record<TaskStatus, TaskStatus> = {
  pending: 'in_progress',
  in_progress: 'done',
  done: 'pending',
  blocked: 'in_progress',
  cancelled: 'pending',
};

export function TaskPanel({
  tasks,
  onAdd,
  onStatus,
}: {
  tasks: Task[];
  onAdd: (title: string) => Promise<void>;
  onStatus: (id: string, status: TaskStatus) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const contextMenu = useContextMenu();
  const [busy, setBusy] = useState(false);
  const open = tasks.filter((task) => task.status !== 'done' && task.status !== 'cancelled');
  const closed = tasks.filter((task) => task.status === 'done' || task.status === 'cancelled');
  const done = tasks.filter((task) => task.status === 'done').length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;

  const submit = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      await onAdd(title.trim());
      setTitle('');
    } finally {
      setBusy(false);
    }
  };

  const taskMenu = (event: React.MouseEvent, task: Task) => {
    contextMenu.open(event, [
      {
        type: 'submenu',
        label: 'Set status',
        items: (['pending', 'in_progress', 'blocked', 'done', 'cancelled'] as TaskStatus[]).map((status) => ({
          type: 'item' as const,
          label: status.replace('_', ' '),
          checked: task.status === status,
          onSelect: () => void onStatus(task.id, status),
        })),
      },
      { type: 'separator' },
      { type: 'item', label: 'Copy title', onSelect: () => void copyText(task.title) },
      ...(task.detail
        ? [{ type: 'item' as const, label: 'Copy detail', onSelect: () => void copyText(task.detail) }]
        : []),
      { type: 'item', label: 'Copy task ID', onSelect: () => void copyText(task.id) },
    ]);
  };

  return (
    <div className="space-y-4 p-4">
      <div>
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-muted">Progress</span>
          <span className="text-dim">
            {done} of {tasks.length} done
            {closed.length > done && ` · ${closed.length - done} cancelled`}
          </span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-ink-800">
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="flex gap-1.5">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
          placeholder="Add a task…"
          className="input h-9 text-[12.5px]"
        />
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || !title.trim()}
          className="btn btn-primary h-9 shrink-0 px-2.5"
        >
          <Plus size={13} />
        </button>
      </div>

      <div>
        {open.length === 0 && closed.length === 0 && (
          <p className="border border-dashed border-line px-3 py-7 text-center text-[12px] text-dim">
            No tasks yet. Ask the bot for a plan, or add one above.
          </p>
        )}
        {open.map((task) => (
          <button
            key={task.id}
            type="button"
            onClick={() => void onStatus(task.id, NEXT[task.status])}
            onContextMenu={(event) => taskMenu(event, task)}
            className="flex w-full items-start gap-2.5 border-b border-line-soft px-1 py-2.5 text-left transition hover:bg-ink-850"
            title="Click to advance status"
          >
            {task.status === 'in_progress' ? (
              <CircleDot size={13} className="mt-0.5 shrink-0 text-accent" />
            ) : task.status === 'blocked' ? (
              <ShieldAlert size={13} className="mt-0.5 shrink-0 text-danger" />
            ) : (
              <Circle size={13} className="mt-0.5 shrink-0 text-dim" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] leading-snug text-fog">{task.title}</span>
              {task.detail && (
                <span className="mt-0.5 block line-clamp-2 text-[11.5px] leading-snug text-dim">
                  {task.detail}
                </span>
              )}
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <TaskPill status={task.status} />
              {task.priority === 'high' && <span className="text-[11px] text-warn">High</span>}
            </span>
          </button>
        ))}

        {closed.length > 0 && (
          <div className="pt-3">
            <p className="mb-1 px-1 text-[11.5px] text-dim">Finished</p>
            {closed.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => void onStatus(task.id, NEXT[task.status])}
                onContextMenu={(event) => taskMenu(event, task)}
                className="flex w-full items-start gap-2.5 border-b border-line-soft px-1 py-2 text-left opacity-55 transition hover:bg-ink-850 hover:opacity-90"
              >
                {task.status === 'done' ? (
                  <CircleCheck size={13} className="mt-0.5 shrink-0 text-ok" />
                ) : (
                  <X size={13} className="mt-0.5 shrink-0 text-dim" />
                )}
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-[12.5px] text-muted',
                    task.status === 'done' && 'line-through',
                  )}
                >
                  {task.title}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
