'use client';

import { useEffect, useRef, useState } from 'react';
import { Hash } from 'lucide-react';
import { Modal } from '@/components/ui/modal';

export function ChannelDialog({
  open,
  mode,
  initialName = '',
  busy = false,
  error = '',
  onClose,
  onSubmit,
}: {
  open: boolean;
  mode: 'create' | 'rename';
  initialName?: string;
  busy?: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setName(initialName);
  }, [initialName, open]);

  useEffect(() => {
    if (!open) return;
    // The modal focuses its close button on mount; put the cursor in the field
    // the operator came for once that has settled.
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  const valid = name.trim().length > 0 && name.trim().length <= 40;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'New channel' : 'Rename channel'}
      description={
        mode === 'create'
          ? 'Each channel keeps its own messages, queue and approvals.'
          : 'Messages and runs stay attached to the channel; only its name changes.'
      }
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-ghost h-8">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              if (valid) onSubmit(name.trim());
            }}
            disabled={busy || !valid}
            className="btn btn-primary h-8"
          >
            {mode === 'create' ? 'Create channel' : 'Rename'}
          </button>
        </>
      }
    >
      <label className="label" htmlFor="channel-name">
        Channel name
      </label>
      <div className="flex items-center gap-1 rounded-md border border-line bg-ink-800 px-2 focus-within:border-accent focus-within:shadow-[0_0_0_1px_var(--color-accent)]">
        <Hash size={12} className="shrink-0 text-dim" aria-hidden />
        <input
          id="channel-name"
          ref={inputRef}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && valid && !busy) {
              event.preventDefault();
              onSubmit(name.trim());
            }
          }}
          autoComplete="off"
          maxLength={40}
          autoFocus
          placeholder="design-review"
          className="min-w-0 flex-1 bg-transparent py-2 text-[13px] text-fog outline-none placeholder:text-dim"
        />
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
        Spaces become dashes; names are lowercase. 40 characters max.
      </p>
      {error && (
        <p role="alert" className="mt-2 rounded border border-danger/25 bg-danger/[0.06] px-2 py-1.5 text-[11.5px] text-danger">
          {error}
        </p>
      )}
    </Modal>
  );
}
