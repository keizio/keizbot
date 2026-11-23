'use client';

import { useState } from 'react';
import {
  CalendarClock,
  FolderTree,
  ListChecks,
  ListOrdered,
  Mail,
  SlidersHorizontal,
  TerminalSquare,
  X,
} from 'lucide-react';
import type { Approval, Bot, QueuedMessage, Run, Task, TaskStatus } from '@/lib/types';
import { TaskPanel } from '@/components/task-panel';
import { FilePanel } from '@/components/file-panel';
import { TerminalPanel } from '@/components/terminal-panel';
import { StatePanel } from '@/components/state-panel';
import { QueuePanel } from '@/components/queue-panel';
import { MailPanel } from '@/components/mail-panel';
import { SchedulePanel } from '@/components/schedule-panel';
import { cn } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

type Tab = 'tasks' | 'queue' | 'files' | 'terminal' | 'mail' | 'auto' | 'state';

const TABS: Array<{ id: Tab; label: string; icon: typeof ListChecks; fullLabel?: string }> = [
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'queue', label: 'Queue', icon: ListOrdered },
  { id: 'files', label: 'Files', icon: FolderTree },
  { id: 'terminal', label: 'Shell', icon: TerminalSquare },
  { id: 'mail', label: 'Mail', icon: Mail },
  { id: 'auto', label: 'Auto', icon: CalendarClock, fullLabel: 'Scheduled runs' },
  { id: 'state', label: 'State', icon: SlidersHorizontal },
];

export function RightRail({
  bot,
  tasks,
  runs,
  approvals,
  queue,
  queuePaused,
  contextTokens,
  contextWindow,
  contextBudget,
  compactedMessages,
  workspace,
  onAddTask,
  onTaskStatus,
  onBotChange,
  onToggleQueuePause,
  onReorderQueue,
  onRemoveQueued,
  onClearQueue,
  onClose,
}: {
  bot: Bot;
  tasks: Task[];
  runs: Run[];
  approvals: Approval[];
  queue: QueuedMessage[];
  queuePaused: boolean;
  contextTokens: number;
  contextWindow: number;
  contextBudget?: number;
  compactedMessages?: number;
  workspace?: string;
  onAddTask: (title: string) => Promise<void>;
  onTaskStatus: (id: string, status: TaskStatus) => Promise<void>;
  onBotChange: (bot: Bot) => void;
  onToggleQueuePause: (paused: boolean) => Promise<void>;
  onReorderQueue: (ids: string[]) => Promise<void>;
  onRemoveQueued: (id: string) => Promise<void>;
  onClearQueue: () => Promise<void>;
  onClose?: () => void;
}) {
  const [tab, setTab] = useState<Tab>('tasks');
  const contextMenu = useContextMenu();
  const openTasks = tasks.filter((task) => !['done', 'cancelled'].includes(task.status)).length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-ink-900">
      <div className="flex shrink-0 items-center gap-px border-b border-line-soft px-1 py-1.5">
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              onContextMenu={(event) =>
                contextMenu.open(event, [
                  { type: 'item', label: 'Open tab', onSelect: () => setTab(item.id) },
                  { type: 'item', label: 'Copy tab name', onSelect: () => void copyText(item.label) },
                  ...(onClose
                    ? [{ type: 'item' as const, label: 'Close side panel', danger: true, onSelect: onClose }]
                    : []),
                ])
              }
              title={item.id === 'queue' ? `Queue${queue.length ? ` · ${queue.length}` : ''}` : item.fullLabel}
              aria-label={item.fullLabel ? `${item.label}: ${item.fullLabel}` : undefined}
              className={cn(
                'tab min-w-0 flex-1 justify-center gap-0.5 px-0 text-[11px]',
                tab === item.id && 'active',
              )}
            >
              <Icon size={10} />
              {item.label}
              {item.id === 'tasks' && openTasks > 0 && (
                <span className="size-1 rounded-full bg-accent" />
              )}
              {item.id === 'queue' && (queue.length > 0 || queuePaused) && (
                <span
                  className={cn(
                    'size-1 rounded-full',
                    queuePaused ? 'bg-warn' : 'bg-accent',
                  )}
                />
              )}
              {item.id === 'state' && approvals.length > 0 && (
                <span className="size-1 rounded-full bg-warn" />
              )}
            </button>
          );
        })}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close side panel"
            className="ml-0.5 flex size-6 shrink-0 items-center justify-center rounded text-dim transition hover:bg-ink-800 hover:text-fog"
            title="Close side panel"
          >
            <X size={11} />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'tasks' && (
          <div className="scroll-area h-full">
            <TaskPanel tasks={tasks} onAdd={onAddTask} onStatus={onTaskStatus} />
          </div>
        )}
        {tab === 'queue' && (
          <QueuePanel
            queue={queue}
            paused={queuePaused}
            onTogglePause={onToggleQueuePause}
            onReorder={onReorderQueue}
            onRemove={onRemoveQueued}
            onClear={onClearQueue}
          />
        )}
        {tab === 'files' && <FilePanel botId={bot.id} workspace={workspace} />}
        {tab === 'terminal' && <TerminalPanel botId={bot.id} />}
        {tab === 'mail' && <MailPanel botId={bot.id} />}
        {tab === 'auto' && (
          <div className="scroll-area h-full">
            <SchedulePanel bot={bot} onOpenState={() => setTab('state')} />
          </div>
        )}
        {tab === 'state' && (
          <div className="scroll-area h-full">
            <StatePanel
              bot={bot}
              tasks={tasks}
              runs={runs}
              approvals={approvals}
              contextTokens={contextTokens}
              contextWindow={contextWindow}
              contextBudget={contextBudget}
              compactedMessages={compactedMessages}
              workspace={workspace}
              onBotChange={onBotChange}
            />
          </div>
        )}
      </div>
    </div>
  );
}
