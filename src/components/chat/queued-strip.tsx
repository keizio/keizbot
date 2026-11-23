'use client';

import { ListOrdered, Paperclip, X } from 'lucide-react';
import type { QueuedMessage } from '@/lib/types';
import { splitAttachmentBlock } from '@/lib/attachments';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

export function QueuedStrip({
  queue,
  paused,
  onRemove,
  onClear,
}: {
  queue: QueuedMessage[];
  paused?: boolean;
  onRemove: (id: string) => Promise<void>;
  onClear: () => Promise<void>;
}) {
  const contextMenu = useContextMenu();
  if (queue.length === 0) return null;
  return (
    <div className="mb-2 rounded-md border border-line-soft bg-ink-950 px-2.5 py-2">
      <div
        className="flex items-center gap-1.5 text-[11.5px] text-muted"
        onContextMenu={(event) =>
          contextMenu.open(event, [
            { type: 'item', label: 'Copy queue count', onSelect: () => void copyText(String(queue.length)) },
            { type: 'item', label: 'Clear queue', danger: true, onSelect: () => void onClear() },
          ])
        }
      >
        <ListOrdered size={11} />
        <span>
          {queue.length} queued
        </span>
        {paused && <span className="text-warn">· paused</span>}
        <button
          type="button"
          onClick={() => void onClear()}
          className="ml-auto text-[11px] text-muted transition hover:text-danger"
        >
          Clear
        </button>
      </div>
      <div className="scroll-area mt-1.5 max-h-28 space-y-1 pr-1">
        {queue.map((item, index) => {
          // Queued rows hold the agent-facing text, which has the attachment
          // block appended. Show the typed message and a file count instead.
          const display = splitAttachmentBlock(item.content);
          const text = display.text || 'See the attached files.';
          return (
            <div
              key={item.id}
              className="group flex items-center gap-2 rounded border border-line-soft/70 bg-ink-900 px-2 py-1.5"
              onContextMenu={(event) =>
                contextMenu.open(event, [
                  { type: 'item', label: 'Copy message', onSelect: () => void copyText(text) },
                  { type: 'item', label: 'Copy queue ID', onSelect: () => void copyText(item.id) },
                  { type: 'separator' },
                  { type: 'item', label: 'Remove from queue', danger: true, onSelect: () => void onRemove(item.id) },
                ])
              }
            >
              <span className="w-4 shrink-0 font-mono text-[11px] text-muted">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <span className="block truncate text-[11.5px] text-muted">{text}</span>
                {display.files.length > 0 && (
                  <span
                    className="chip mt-0.5 gap-1 text-[11px]"
                    title={display.files.map((file) => file.name).join(', ')}
                  >
                    <Paperclip size={9} />
                    {display.files.length} file{display.files.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void onRemove(item.id)}
                aria-label="Remove from queue"
                className="flex size-6 shrink-0 items-center justify-center rounded text-muted transition hover:bg-ink-800 hover:text-danger"
                title="Remove from queue"
              >
                <X size={10} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
