'use client';

import type { Autonomy } from '@/lib/types';

export function autonomyLabel(value: Autonomy): string {
  if (value === 'read_only') return 'read only';
  if (value === 'auto') return 'no approval';
  return 'approval';
}

function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={[
        'relative mt-0.5 h-4 w-7 shrink-0 rounded-full border transition',
        checked ? 'border-accent/40 bg-accent' : 'border-line bg-ink-800',
        disabled ? 'cursor-not-allowed opacity-35' : 'hover:border-line-strong',
      ].join(' ')}
    >
      <span
        className={[
          'absolute top-0.5 size-3 rounded-full bg-white shadow-sm transition-transform duration-[120ms]',
          checked ? 'translate-x-3.5' : 'translate-x-0.5',
        ].join(' ')}
      />
    </button>
  );
}

export function AutonomyControl({
  value,
  onChange,
  disabled,
}: {
  value: Autonomy;
  onChange: (value: Autonomy) => void;
  disabled?: boolean;
}) {
  const readOnly = value === 'read_only';
  const approval = value === 'approve';

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3 rounded-md border border-line bg-ink-950 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-medium text-fog">Allow actions</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-dim">
            File writes, edits and shell commands. Off keeps this agent read-only.
          </p>
        </div>
        <Switch
          checked={!readOnly}
          disabled={disabled}
          label="Allow file writes and shell commands"
          onChange={() => onChange(readOnly ? 'approve' : 'read_only')}
        />
      </div>

      <div className="flex items-start gap-3 rounded-md border border-line bg-ink-950 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-medium text-fog">Require approval</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-dim">
            Writes and shell commands wait for you. Reads and task-board updates remain free.
          </p>
        </div>
        <Switch
          checked={approval}
          disabled={disabled || readOnly}
          label="Require approval before file writes and shell commands"
          onChange={() => onChange(approval ? 'auto' : 'approve')}
        />
      </div>

      <p className="text-[11px] leading-relaxed text-dim">
        {readOnly
          ? 'Read-only. The agent can inspect files and tasks but cannot modify the workspace.'
          : approval
            ? 'Approval required. Every write or command waits for an operator.'
            : 'No approval. The agent can act without asking. Use only in a trusted workspace.'}
      </p>
    </div>
  );
}
