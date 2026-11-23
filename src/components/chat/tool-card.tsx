'use client';

import { useState } from 'react';
import {
  Check,
  ChevronDown,
  FileText,
  FolderTree,
  ListChecks,
  PencilLine,
  Search,
  TerminalSquare,
  Wrench,
  X,
} from 'lucide-react';
import type { ToolCallView } from '@/lib/types';
import { safeJson, truncate, cn } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

const ICONS: Record<string, typeof Wrench> = {
  read_file: FileText,
  write_file: PencilLine,
  edit_file: PencilLine,
  list_dir: FolderTree,
  glob: Search,
  grep: Search,
  run_command: TerminalSquare,
  create_task: ListChecks,
  update_task: ListChecks,
  list_tasks: ListChecks,
};

function summary(call: ToolCallView): string {
  const args = call.args ?? {};
  const value =
    args.path ?? args.command ?? args.pattern ?? args.title ?? args.task_id ?? args.name ?? '';
  return typeof value === 'string' ? truncate(value, 80) : '';
}

export function ToolCard({
  call,
  onApprove,
  busy,
  resolved,
}: {
  call: ToolCallView;
  onApprove?: (approvalId: string, approved: boolean) => void;
  busy?: boolean;
  resolved?: boolean;
}) {
  const [open, setOpen] = useState(call.status === 'pending_approval');
  const contextMenu = useContextMenu();
  const Icon = ICONS[call.name] ?? Wrench;
  const label = call.name.replaceAll('_', ' ');
  const pending = call.status === 'pending_approval' && call.approvalId && !resolved;

  return (
    <div
      onContextMenu={(event) =>
        contextMenu.open(event, [
          { type: 'item', label: open ? 'Collapse details' : 'Expand details', onSelect: () => setOpen((value) => !value) },
          ...(pending && call.approvalId
            ? [
                { type: 'item' as const, label: 'Approve action', onSelect: () => onApprove?.(call.approvalId!, true) },
                { type: 'item' as const, label: 'Reject action', danger: true, onSelect: () => onApprove?.(call.approvalId!, false) },
                { type: 'separator' as const },
              ]
            : []),
          { type: 'item', label: 'Copy tool name', onSelect: () => void copyText(call.name) },
          { type: 'item', label: 'Copy input', onSelect: () => void copyText(safeJson(call.args)) },
          ...(call.stdout
            ? [{ type: 'item' as const, label: 'Copy stdout', onSelect: () => void copyText(call.stdout ?? '') }]
            : []),
          ...(call.stderr
            ? [{ type: 'item' as const, label: 'Copy stderr', onSelect: () => void copyText(call.stderr ?? '') }]
            : []),
          ...(call.result !== undefined
            ? [{ type: 'item' as const, label: 'Copy result', onSelect: () => void copyText(safeJson(call.result)) }]
            : []),
          { type: 'separator' },
          { type: 'item', label: 'Copy tool-call ID', onSelect: () => void copyText(call.id) },
        ])
      }
      className={cn(
        'overflow-hidden rounded-[8px] border',
        pending
          ? 'border-warn/30 bg-warn/[0.045]'
          : call.status === 'running'
            ? 'border-accent/25 bg-accent/[0.03]'
            : 'border-line-soft bg-ink-950/40',
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left"
      >
        <span
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded-[4px]',
            pending ? 'bg-warn/15 text-warn' : 'bg-ink-800 text-muted',
          )}
        >
          <Icon size={11} />
        </span>
        <span className="shrink-0 font-mono text-[11.5px] text-fog">{label}</span>
        {summary(call) && (
          <span className="truncate font-mono text-[11.5px] text-dim">{summary(call)}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {call.status === 'running' && (
            <span className="flex items-center gap-1 text-[11.5px] text-accent">
              <span className="size-1 animate-pulse rounded-full bg-accent" /> running
            </span>
          )}
          {pending && <span className="chip chip-amber">approval</span>}
          {call.status === 'pending_approval' && resolved && (
            <span className="chip">resolved</span>
          )}
          {call.status === 'done' && <Check size={11} className="text-ok" />}
          <ChevronDown
            size={12}
            className={cn('text-dim transition-transform duration-150', open && 'rotate-180')}
          />
        </span>
      </button>

      {pending && (
        <div className="border-t border-warn/15 px-2.5 py-2.5">
          <p className="mb-2 text-[11.5px] leading-relaxed text-warn/90">
            This action has not run. Approve it to execute inside the bot workspace.
          </p>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => onApprove?.(call.approvalId!, true)}
              className="btn btn-primary h-7 flex-1 px-2 text-[11.5px]"
            >
              <Check size={11} /> Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onApprove?.(call.approvalId!, false)}
              className="btn btn-ghost h-7 flex-1 px-2 text-[11.5px]"
            >
              <X size={11} /> Reject
            </button>
          </div>
        </div>
      )}

      {(call.stdout || call.stderr) && (
        <div className="space-y-1.5 border-t border-line-soft px-2.5 py-2">
          <p className="text-[11px] text-dim">
            {call.status === 'running' ? 'Streaming output' : 'Output'}
            {call.outputTruncated ? ' · truncated' : ''}
          </p>
          {call.stdout && (
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded bg-ink-950 p-2 font-mono text-[11px] leading-relaxed text-ink-soft">
              {call.stdout}
            </pre>
          )}
          {call.stderr && (
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded bg-ink-950 p-2 font-mono text-[11px] leading-relaxed text-danger/80">
              {call.stderr}
            </pre>
          )}
        </div>
      )}

      {open && (
        <div className="space-y-2 border-t border-line-soft px-2.5 py-2.5">
          <div>
            <p className="mb-1 text-[11.5px] text-dim">Input</p>
            <pre className="code-block max-h-40">{safeJson(call.args)}</pre>
          </div>
          {call.result !== undefined && (
            <div>
              <p className="mb-1 text-[11.5px] text-dim">Result</p>
              <pre className="code-block max-h-64">{truncate(safeJson(call.result), 4000)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
