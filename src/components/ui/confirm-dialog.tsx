'use client';

import { AlertTriangle, Loader2 } from 'lucide-react';
import { Modal } from './modal';

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-ghost h-8">
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`btn h-8 ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
          >
            {busy ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <AlertTriangle size={12} />
            )}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-2.5 rounded-md border border-danger/20 bg-danger/[0.045] px-3 py-2.5">
        <AlertTriangle size={14} className="mt-0.5 shrink-0 text-danger" />
        <p className="text-[12.5px] leading-relaxed text-muted">{message}</p>
      </div>
    </Modal>
  );
}
