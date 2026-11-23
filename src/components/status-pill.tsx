import type { BotStatus, TaskStatus } from '@/lib/types';

const LABELS: Record<BotStatus, string> = {
  draft: 'Draft',
  idle: 'Idle',
  running: 'Working',
  waiting_approval: 'Needs you',
  paused: 'Paused',
  error: 'Error',
};

const COLORS: Record<BotStatus, string> = {
  draft: 'text-dim',
  idle: 'text-muted',
  running: 'text-accent',
  waiting_approval: 'text-warn',
  paused: 'text-sky',
  error: 'text-danger',
};

export function StatusDot({ status, className = '' }: { status: BotStatus; className?: string }) {
  return <span className={`status-dot status-${status} ${className}`} title={LABELS[status]} />;
}

export function StatusPill({ status }: { status: BotStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border border-line-soft bg-ink-850 px-1.5 py-0.5 text-[11.5px] font-medium ${COLORS[status]}`}
    >
      <StatusDot status={status} />
      {LABELS[status]}
    </span>
  );
}

const TASK_LABEL: Record<TaskStatus, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
  cancelled: 'Cancelled',
};

const TASK_CHIP: Record<TaskStatus, string> = {
  pending: '',
  in_progress: 'chip-lime',
  blocked: 'chip-rose',
  done: 'chip-mint',
  cancelled: '',
};

export function TaskPill({ status }: { status: TaskStatus }) {
  return <span className={`chip ${TASK_CHIP[status]}`}>{TASK_LABEL[status]}</span>;
}

export const taskStatusLabel = (status: TaskStatus) => TASK_LABEL[status];
