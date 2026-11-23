'use client';

import { ChevronDown, ChevronUp, ListOrdered, Paperclip, Pause, Play, Trash2, X } from 'lucide-react';
import type { QueuedMessage } from '@/lib/types';
import { splitAttachmentBlock } from '@/lib/attachments';
import { cn } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

export function QueuePanel({
  queue,
  paused,
  onTogglePause,
  onReorder,
  onRemove,
  onClear,
}: {
  queue: QueuedMessage[];
  paused: boolean;
  onTogglePause: (paused: boolean) => Promise<void>;
  onReorder: (ids: string[]) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onClear: () => Promise<void>;
}) {
  const contextMenu = useContextMenu();
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= queue.length) return;
    const ids = queue.map((item) => item.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void onReorder(ids);
  };

  return (
    <div className="flex h-full flex-col">
      <div
        className="flex items-center gap-1.5 border-b border-line-soft px-3 py-2"
        onContextMenu={(event) =>
          contextMenu.open(event, [
            { type: 'item', label: paused ? 'Resume queue' : 'Pause queue', onSelect: () => void onTogglePause(!paused) },
            { type: 'item', label: 'Copy message count', onSelect: () => void copyText(String(queue.length)) },
            { type: 'separator' },
            { type: 'item', label: 'Clear queue', danger: true, disabled: queue.length === 0, onSelect: () => void onClear() },
          ])
        }
      >
        <ListOrdered size={12} className="text-accent" />
        <span className="text-[12px] font-medium text-fog">Queue</span>
        <span className="text-[11px] text-dim">
          {queue.length} message{queue.length === 1 ? '' : 's'}
        </span>
        {paused && <span className="chip chip-amber ml-1">paused</span>}
        <div className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => void onTogglePause(!paused)}
            className={cn(
              'flex h-6 items-center gap-1 rounded px-1.5 text-[11px] transition',
              paused
                ? 'bg-accent/15 text-accent hover:bg-accent/25'
                : 'text-dim hover:bg-ink-800 hover:text-fog',
            )}
            title={paused ? 'Resume queue' : 'Pause queue'}
          >
            {paused ? <Play size={10} /> : <Pause size={10} />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={() => void onClear()}
            disabled={queue.length === 0}
            className="flex size-6 items-center justify-center rounded text-dim transition hover:bg-ink-800 hover:text-danger disabled:opacity-30"
            title="Clear queue"
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>

      {paused && (
        <div className="border-b border-warn/20 bg-warn/[0.05] px-3 py-2 text-[11px] leading-relaxed text-warn">
          New messages wait here. The queue starts again when you resume.
        </div>
      )}

      <div className="scroll-area min-h-0 flex-1">
        {queue.length === 0 ? (
          <div className="flex flex-col items-start gap-1 px-3 py-6 text-[11.5px] text-dim">
            <p className="text-muted">Nothing queued.</p>
            <p>Send a message while an agent is working, or while paused, to add one.</p>
          </div>
        ) : (
          <div className="p-2">
            {queue.map((item, index) => {
              // Queued rows hold the agent-facing text: operator message plus an
              // appended attachment block. Render the message and real chips.
              const display = splitAttachmentBlock(item.content);
              const text = display.text || 'See the attached files.';
              return (
              <div
                key={item.id}
                className="group mb-1 flex items-start gap-2 rounded-md border border-line-soft bg-ink-850 px-2 py-2"
                onContextMenu={(event) =>
                  contextMenu.open(event, [
                    { type: 'item', label: 'Copy message', onSelect: () => void copyText(text) },
                    { type: 'item', label: 'Copy queue ID', onSelect: () => void copyText(item.id) },
                    { type: 'separator' },
                    { type: 'item', label: 'Move up', disabled: index === 0, onSelect: () => move(index, -1) },
                    { type: 'item', label: 'Move down', disabled: index === queue.length - 1, onSelect: () => move(index, 1) },
                    { type: 'separator' },
                    { type: 'item', label: 'Remove from queue', danger: true, onSelect: () => void onRemove(item.id) },
                  ])
                }
              >
                <span className="mt-0.5 w-3 shrink-0 font-mono text-[11px] text-muted">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11.5px] leading-snug text-muted">{text}</p>
                  {display.files.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {display.files.map((file) => (
                        <span key={file.path} className="chip gap-1 text-[11px]" title={file.path}>
                          <Paperclip size={9} />
                          <span className="max-w-[150px] truncate">{file.name}</span>
                          <span className="text-muted">{Math.max(1, Math.round(file.size / 1024))}k</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                    aria-label="Move up"
                    className="flex size-6 items-center justify-center rounded text-muted transition hover:bg-ink-750 hover:text-fog disabled:opacity-20"
                    title="Move up"
                  >
                    <ChevronUp size={11} />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(index, 1)}
                    disabled={index === queue.length - 1}
                    aria-label="Move down"
                    className="flex size-6 items-center justify-center rounded text-muted transition hover:bg-ink-750 hover:text-fog disabled:opacity-20"
                    title="Move down"
                  >
                    <ChevronDown size={11} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRemove(item.id)}
                    aria-label="Remove from queue"
                    className="flex size-6 items-center justify-center rounded text-muted transition hover:bg-ink-750 hover:text-danger"
                    title="Remove"
                  >
                    <X size={11} />
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
