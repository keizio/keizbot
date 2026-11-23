'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ShieldAlert, Square, Timer, X } from 'lucide-react';
import type { ActiveRunView, ApprovalNotice, BackgroundSnapshot } from '@/lib/types';
import { api } from '@/lib/client/api';
import { BotAvatar } from '@/lib/avatar';
import { formatDuration } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

export function RunsIndicator() {
  const [snapshot, setSnapshot] = useState<BackgroundSnapshot | null>(null);
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const load = async () => {
    try {
      setSnapshot(await api<BackgroundSnapshot>('/api/runs/active'));
    } catch {
      // A transient poll failure should not clear the last known state.
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(load, 1500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const stop = async (runId: string) => {
    setStopping(runId);
    try {
      await api(`/api/runs/${runId}/cancel`, { method: 'POST', body: '{}' });
      setSnapshot((prev) =>
        prev ? { ...prev, runs: prev.runs.filter((run) => run.runId !== runId) } : prev,
      );
      setTimeout(() => void load(), 400);
    } finally {
      setStopping(null);
    }
  };

  const runs = snapshot?.runs ?? [];
  const approvals = snapshot?.approvals ?? [];
  const queued = snapshot?.queued ?? 0;

  if (runs.length === 0 && approvals.length === 0 && queued === 0) return null;

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex h-8 items-center gap-2 rounded-md border border-line-soft bg-ink-900 px-2.5 text-[11.5px] text-muted transition hover:border-line hover:text-fog"
        title="Background runs"
      >
        {runs.length > 0 && (
          <span className="flex items-center gap-1.5 text-accent">
            <span className="size-1.5 animate-pulse rounded-full bg-accent" />
            {runs.length} running
          </span>
        )}
        {runs.length > 0 && (approvals.length > 0 || queued > 0) && (
          <span className="text-dim">·</span>
        )}
        {approvals.length > 0 && (
          <span className="flex items-center gap-1 text-warn">
            <ShieldAlert size={11} />
            {approvals.reduce((sum, item) => sum + item.count, 0)} approval
            {approvals.reduce((sum, item) => sum + item.count, 0) === 1 ? '' : 's'}
          </span>
        )}
        {approvals.length > 0 && queued > 0 && <span className="text-dim">·</span>}
        {queued > 0 && <span>{queued} queued</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Background runs"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-[320px] rounded-lg border border-line bg-ink-900 p-2 shadow-[0_18px_50px_-24px_rgba(0,0,0,0.9)]"
        >
          <div className="flex items-center gap-2 px-2 py-1.5">
            <span className="text-[12px] font-medium text-fog">Background</span>
            <span className="text-[11px] text-dim">updates every 1.5s</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close background panel"
              className="ml-auto flex size-7 items-center justify-center rounded-md text-dim transition hover:bg-ink-800 hover:text-fog"
              title="Close"
            >
              <X size={12} />
            </button>
          </div>

          <div className="space-y-1">
            {runs.map((run) => (
              <RunRow
                key={run.runId}
                run={run}
                stopping={stopping === run.runId}
                onStop={() => void stop(run.runId)}
                onNavigate={() => setOpen(false)}
              />
            ))}
            {approvals.map((item) => (
              <ApprovalRow key={item.botId} item={item} onNavigate={() => setOpen(false)} />
            ))}
          </div>

          {queued > 0 && (
            <div className="mt-1 flex items-center gap-2 border-t border-line-soft px-2 py-2 text-[11px] text-dim">
              <Timer size={11} />
              {queued} message{queued === 1 ? '' : 's'} waiting in a bot queue
            </div>
          )}

          {runs.length === 0 && approvals.length === 0 && (
            <p className="px-2 py-3 text-[11.5px] text-dim">
              Nothing running. Queued messages will start when a bot is free.
            </p>
          )}

          <div className="mt-1 flex items-center justify-between border-t border-line-soft px-2 pt-2">
            <Link
              href="/tasks"
              onClick={() => setOpen(false)}
              className="text-[11.5px] text-muted transition hover:text-fog"
            >
              Task board
            </Link>
            <Link
              href="/settings"
              onClick={() => setOpen(false)}
              className="flex items-center gap-1 text-[11.5px] text-muted transition hover:text-fog"
            >
              Settings <ArrowUpRight size={10} />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function RunRow({
  run,
  stopping,
  onStop,
  onNavigate,
}: {
  run: ActiveRunView;
  stopping: boolean;
  onStop: () => void;
  onNavigate: () => void;
}) {
  const contextMenu = useContextMenu();
  const elapsed = Math.max(0, Date.now() - new Date(run.startedAt).getTime());
  return (
    <div
      className="flex items-center gap-2 rounded-md px-2 py-1.5 transition hover:bg-ink-850"
      onContextMenu={(event) =>
        contextMenu.open(event, [
          { type: 'item', label: 'Open agent', onSelect: () => { window.location.href = `/bots/${run.botId}`; } },
          { type: 'item', label: 'Stop run', danger: true, disabled: stopping, onSelect: onStop },
          { type: 'separator' },
          { type: 'item', label: 'Copy run ID', onSelect: () => void copyText(run.runId) },
          { type: 'item', label: 'Copy summary', onSelect: () => void copyText(run.activity) },
        ])
      }
    >
      <BotAvatar seed={run.avatarSeed} size={20} className="rounded-[5px]" />
      <div className="min-w-0 flex-1">
        <Link
          href={`/bots/${run.botId}`}
          onClick={onNavigate}
          className="block truncate text-[11.5px] font-medium text-fog hover:underline"
        >
          {run.botName}
        </Link>
        <p className="truncate text-[11px] text-dim">{run.activity}</p>
      </div>
      <span className="shrink-0 font-mono text-[11px] text-dim">
        {formatDuration(elapsed)}
      </span>
      <button
        type="button"
        onClick={onStop}
        disabled={stopping}
        className="flex size-6 shrink-0 items-center justify-center rounded text-dim transition hover:bg-danger/10 hover:text-danger disabled:opacity-40"
        title="Stop run and clear its queue"
      >
        <Square size={10} />
      </button>
    </div>
  );
}

function ApprovalRow({ item, onNavigate }: { item: ApprovalNotice; onNavigate: () => void }) {
  const contextMenu = useContextMenu();
  return (
    <Link
      href={`/bots/${item.botId}`}
      onClick={onNavigate}
      onContextMenu={(event) =>
        contextMenu.open(event, [
          { type: 'item', label: 'Open agent', onSelect: () => { window.location.href = `/bots/${item.botId}`; } },
          { type: 'separator' },
          { type: 'item', label: 'Copy summary', onSelect: () => void copyText(item.summary) },
          { type: 'item', label: 'Copy agent name', onSelect: () => void copyText(item.botName) },
        ])
      }
      className="flex items-center gap-2 rounded-md border border-warn/15 bg-warn/[0.045] px-2 py-1.5 transition hover:border-warn/30"
    >
      <BotAvatar seed={item.avatarSeed} size={20} className="rounded-[5px]" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[11.5px] font-medium text-warn">
          {item.botName} needs approval
        </p>
        <p className="truncate text-[11px] text-dim">{item.summary}</p>
      </div>
      <span className="chip chip-amber">{item.count}</span>
    </Link>
  );
}
