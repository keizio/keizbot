'use client';

import { useEffect, useRef, useState } from 'react';
import { CircleStop, CornerDownLeft, Loader2, TerminalSquare, Trash2 } from 'lucide-react';
import { formatDuration } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

interface LogEntry {
  id: number;
  command: string;
  stdout: string;
  stderr: string;
  code: number | null;
  durationMs: number;
  timedOut: boolean;
  cancelled?: boolean;
  truncated?: boolean;
  running: boolean;
}

type TerminalEvent =
  | { type: 'start'; command: string }
  | { type: 'stdout'; data: string }
  | { type: 'stderr'; data: string }
  | {
      type: 'exit';
      code: number;
      durationMs: number;
      timedOut: boolean;
      cancelled?: boolean;
      truncated?: boolean;
    }
  | { type: 'error'; message: string };

const PRESETS = ['pwd', 'ls -la', 'git status', 'find . -maxdepth 2 -type f | head -30'];

export function TerminalPanel({ botId }: { botId: string }) {
  const [command, setCommand] = useState('');
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const contextMenu = useContextMenu();
  const scroller = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const idRef = useRef(0);

  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [log, busy]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const updateEntry = (id: number, mutate: (entry: LogEntry) => LogEntry) => {
    setLog((prev) => prev.map((entry) => (entry.id === id ? mutate(entry) : entry)));
  };

  const run = async (override?: string) => {
    const value = (override ?? command).trim();
    if (!value || busy) return;
    const id = ++idRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError('');
    setCommand('');
    setLog((prev) => [
      ...prev,
      {
        id,
        command: value,
        stdout: '',
        stderr: '',
        code: null,
        durationMs: 0,
        timedOut: false,
        running: true,
      },
    ]);

    try {
      const response = await fetch(`/api/bots/${botId}/terminal/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: value, timeoutMs: 120_000 }),
        signal: controller.signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? `Command failed (${response.status})`);
      }
      if (!response.body) throw new Error('The command stream could not be opened');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value: chunk, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let event: TerminalEvent;
          try {
            event = JSON.parse(line) as TerminalEvent;
          } catch {
            continue;
          }
          if (event.type === 'stdout') {
            updateEntry(id, (entry) => ({ ...entry, stdout: entry.stdout + event.data }));
          } else if (event.type === 'stderr') {
            updateEntry(id, (entry) => ({ ...entry, stderr: entry.stderr + event.data }));
          } else if (event.type === 'exit') {
            updateEntry(id, (entry) => ({
              ...entry,
              code: event.code,
              durationMs: event.durationMs,
              timedOut: event.timedOut,
              cancelled: event.cancelled,
              truncated: event.truncated,
              running: false,
            }));
          } else if (event.type === 'error') {
            throw new Error(event.message);
          }
        }
      }
      updateEntry(id, (entry) =>
        entry.running
          ? { ...entry, code: entry.code ?? -1, running: false }
          : entry,
      );
    } catch (cause) {
      if (controller.signal.aborted) {
        updateEntry(id, (entry) => ({ ...entry, code: entry.code ?? -1, cancelled: true, running: false }));
      } else {
        const message = cause instanceof Error ? cause.message : 'Command failed';
        setError(message);
        updateEntry(id, (entry) => ({
          ...entry,
          code: entry.code ?? -1,
          stderr: entry.stderr || message,
          running: false,
        }));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  };

  const stop = () => {
    abortRef.current?.abort();
  };

  return (
    <div className="flex h-full flex-col bg-ink-950">
      <div
        className="flex items-center gap-2 border-b border-line-soft px-3 py-2"
        onContextMenu={(event) =>
          contextMenu.open(event, [
            {
              type: 'item',
              label: 'Copy all output',
              onSelect: () =>
                void copyText(
                  log.map((entry) => `$ ${entry.command}\n${entry.stdout}${entry.stderr}`).join('\n\n'),
                ),
            },
            { type: 'item', label: 'Clear log', danger: true, onSelect: () => setLog([]) },
          ])
        }
      >
        <TerminalSquare size={12} className="text-accent/80" />
        <span className="text-[11.5px] text-muted">workspace shell</span>
        {busy && (
          <button
            type="button"
            onClick={stop}
            className="ml-auto flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-dim transition hover:bg-danger/10 hover:text-danger"
            title="Stop command"
          >
            <CircleStop size={11} /> Stop
          </button>
        )}
        <button
          type="button"
          onClick={() => setLog([])}
          className={cnClear(busy)}
          title="Clear"
        >
          <Trash2 size={11} />
        </button>
      </div>

      <div ref={scroller} className="scroll-area min-h-0 flex-1 space-y-3.5 p-3 font-mono text-[11.5px] leading-relaxed">
        {log.length === 0 && (
          <div className="space-y-3 pt-1 text-dim">
            <p className="text-[11.5px] leading-relaxed">
              Streaming non-interactive shell inside this bot&apos;s workspace.
            </p>
            <p className="text-[11.5px] leading-relaxed">
              Commands run as you, not as the model. Agent commands go through the approval gate in
              chat.
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void run(preset)}
                  onContextMenu={(event) =>
                    contextMenu.open(event, [
                      { type: 'item', label: 'Run command', onSelect: () => void run(preset) },
                      { type: 'item', label: 'Copy command', onSelect: () => void copyText(preset) },
                    ])
                  }
                  className="rounded border border-line px-2 py-1 text-[11px] text-muted transition hover:border-accent/40 hover:text-accent"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        )}

        {log.map((entry) => (
          <div
            key={entry.id}
            onContextMenu={(event) =>
              contextMenu.open(event, [
                { type: 'item', label: 'Copy command', onSelect: () => void copyText(entry.command) },
                { type: 'item', label: 'Copy stdout', disabled: !entry.stdout, onSelect: () => void copyText(entry.stdout) },
                { type: 'item', label: 'Copy stderr', disabled: !entry.stderr, onSelect: () => void copyText(entry.stderr) },
                {
                  type: 'item',
                  label: 'Copy all output',
                  onSelect: () => void copyText(`$ ${entry.command}\n${entry.stdout}${entry.stderr}`),
                },
                { type: 'separator' },
                { type: 'item', label: 'Rerun command', onSelect: () => void run(entry.command) },
              ])
            }
          >
            <div className="flex items-center gap-2">
              <span className="text-accent">$</span>
              <span className="min-w-0 flex-1 break-all text-fog">{entry.command}</span>
              {entry.running && <Loader2 size={11} className="shrink-0 animate-spin text-accent" />}
            </div>
            {entry.stdout && (
              <pre className="mt-1 whitespace-pre-wrap break-words text-ink-soft">{entry.stdout}</pre>
            )}
            {entry.stderr && (
              <pre className="mt-1 whitespace-pre-wrap break-words text-danger/80">{entry.stderr}</pre>
            )}
            {entry.code !== null && (
              <p className="mt-1 text-[11px] text-dim">
                exit {entry.code} · {formatDuration(entry.durationMs)}
                {entry.timedOut ? ' · timed out' : ''}
                {entry.cancelled ? ' · stopped' : ''}
                {entry.truncated ? ' · output truncated' : ''}
              </p>
            )}
            {entry.running && !entry.stdout && !entry.stderr && (
              <p className="mt-1 text-[11px] text-dim">waiting for output…</p>
            )}
          </div>
        ))}

        {error && <p className="text-[11.5px] text-danger">{error}</p>}
      </div>

      <div className="flex items-center gap-2 border-t border-line-soft px-2.5 py-2">
        <span className="font-mono text-[11.5px] text-accent">$</span>
        <input
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void run();
          }}
          placeholder="ls -la"
          spellCheck={false}
          disabled={busy}
          className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-fog outline-none placeholder:text-dim disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy || !command.trim()}
          className="flex size-6 items-center justify-center rounded text-dim transition hover:text-accent disabled:opacity-30"
          title="Run"
        >
          <CornerDownLeft size={12} />
        </button>
      </div>
    </div>
  );
}

function cnClear(busy: boolean) {
  return [
    'flex size-6 items-center justify-center rounded transition hover:bg-ink-850 hover:text-danger',
    busy ? 'ml-1 text-dim' : 'ml-auto text-dim',
  ].join(' ');
}
