'use client';

import { useCallback, useEffect, useState } from 'react';
import { Inbox, Loader2, Mail as MailIcon, Send } from 'lucide-react';
import type { AgentMail } from '@/lib/types';
import { api } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

type Direction = 'inbox' | 'sent';

/** Receipt wording: only claim what the store can prove. */
function statusLabel(mail: AgentMail): string {
  if (mail.status === 'read') return 'read';
  if (mail.status === 'delivered') return 'delivered';
  return 'queued';
}

function relative(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Date.now() - then;
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * Mailbox for addressed agent-to-agent messages.
 *
 * "delivered" means the recipient started a run after the mail arrived, and
 * "read" means the message was opened. A row that only sits in the table stays
 * "queued", so this list never overstates what happened.
 */
export function MailPanel({ botId }: { botId: string }) {
  const [direction, setDirection] = useState<Direction>('inbox');
  const [mail, setMail] = useState<AgentMail[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [wakeOnMail, setWake] = useState(false);
  const [savingWake, setSavingWake] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const contextMenu = useContextMenu();

  const load = useCallback(
    async (next: Direction = direction) => {
      setLoading(true);
      try {
        const result = await api<{ mail: AgentMail[]; unread: number; wakeOnMail: boolean }>(
          `/api/bots/${botId}/mail?direction=${next}`,
        );
        setMail(result.mail);
        setUnread(result.unread);
        setWake(Boolean(result.wakeOnMail));
        setError('');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not load mail.');
      } finally {
        setLoading(false);
      }
    },
    [botId, direction],
  );

  useEffect(() => {
    void load(direction);
  }, [load, direction]);

  const openMail = async (item: AgentMail) => {
    const next = open === item.id ? null : item.id;
    setOpen(next);
    if (next && item.status !== 'read' && direction === 'inbox') {
      try {
        const result = await api<{ mail: AgentMail }>(`/api/bots/${botId}/mail`, {
          method: 'PATCH',
          body: JSON.stringify({ mailId: item.id }),
        });
        setMail((current) => current.map((row) => (row.id === result.mail.id ? result.mail : row)));
        setUnread((count) => Math.max(0, count - 1));
      } catch {
        // The list still shows the message; a failed receipt is not worth an alert.
      }
    }
  };

  const toggleWake = async () => {
    const next = !wakeOnMail;
    setSavingWake(true);
    try {
      await api(`/api/bots/${botId}/mail`, {
        method: 'PATCH',
        body: JSON.stringify({ wakeOnMail: next }),
      });
      setWake(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change this setting.');
    } finally {
      setSavingWake(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1.5 border-b border-line-soft px-3 py-2">
        <MailIcon size={12} className="text-accent" />
        <span className="text-[12px] font-medium text-fog">Mail</span>
        {unread > 0 && <span className="chip chip-accent">{unread} unread</span>}
        <div className="ml-auto flex items-center gap-0.5">
          {(['inbox', 'sent'] as Direction[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setDirection(value);
                setOpen(null);
              }}
              aria-pressed={direction === value}
              className={cn(
                'flex h-6 items-center gap-1 rounded px-1.5 text-[11px] capitalize transition',
                direction === value
                  ? 'bg-accent/15 text-accent'
                  : 'text-muted hover:bg-ink-800 hover:text-fog',
              )}
            >
              {value === 'inbox' ? <Inbox size={10} /> : <Send size={10} />}
              {value}
            </button>
          ))}
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2 border-b border-line-soft px-3 py-1.5 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={wakeOnMail}
          disabled={savingWake}
          onChange={() => void toggleWake()}
          className="size-3 accent-[var(--color-accent)]"
        />
        <span className="flex-1">
          Wake this agent when mail arrives
          <span className="block text-[11px] leading-snug text-muted">
            Spends tokens without you asking. Skipped while read-only or waiting for an approval.
          </span>
        </span>
      </label>

      {loading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[11.5px] text-muted">
          <Loader2 size={12} className="animate-spin" /> Loading mail…
        </div>
      ) : error ? (
        <p role="alert" className="p-3 text-[11.5px] text-danger">
          {error}
        </p>
      ) : mail.length === 0 ? (
        <div className="p-4 text-[11.5px] leading-relaxed text-muted">
          {direction === 'inbox'
            ? 'No addressed messages. Agents send these with send_mail; handoffs start a run instead.'
            : 'This agent has not written to a teammate yet.'}
        </div>
      ) : (
        <div className="scroll-area min-h-0 flex-1">
          {mail.map((item) => {
            const expanded = open === item.id;
            const who = direction === 'inbox' ? item.fromName || item.fromBotId : item.toName || item.toBotId;
            return (
              <div key={item.id} className="border-b border-line-soft last:border-b-0">
                <button
                  type="button"
                  onClick={() => void openMail(item)}
                  aria-expanded={expanded}
                  onContextMenu={(event) =>
                    contextMenu.open(event, [
                      { type: 'item', label: 'Copy subject', onSelect: () => void copyText(item.subject) },
                      { type: 'item', label: 'Copy body', onSelect: () => void copyText(item.body) },
                      { type: 'item', label: 'Copy id', onSelect: () => void copyText(item.id) },
                    ])
                  }
                  className="flex w-full items-start gap-2 px-3 py-2 text-left transition hover:bg-ink-800/60"
                >
                  <span
                    className={cn(
                      'mt-1 size-1.5 shrink-0 rounded-full',
                      item.status === 'read' ? 'bg-transparent' : 'bg-accent',
                    )}
                  />
                  {item.status !== 'read' && <span className="sr-only">Unread. </span>}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span
                        className={cn(
                          'truncate text-[12px]',
                          item.status === 'read' ? 'text-muted' : 'font-medium text-fog',
                        )}
                      >
                        {item.subject || '(no subject)'}
                      </span>
                      <span className="ml-auto shrink-0 text-[11px] text-muted">
                        {relative(item.createdAt)}
                      </span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                      <span className="truncate">{who}</span>
                      <span>·</span>
                      <span
                        className={cn(
                          'shrink-0',
                          item.status === 'read'
                            ? 'text-ok'
                            : item.status === 'delivered'
                              ? 'text-accent-soft'
                              : 'text-muted',
                        )}
                      >
                        {statusLabel(item)}
                      </span>
                    </span>
                  </span>
                </button>
                {expanded && (
                  <div className="px-3 pb-3">
                    <pre className="whitespace-pre-wrap break-words rounded-md border border-line bg-ink-950 p-2 font-sans text-[11.5px] leading-relaxed text-ink-soft">
                      {item.body}
                    </pre>
                    {item.readAt && (
                      <p className="mt-1.5 text-[11px] text-muted">Opened {relative(item.readAt)}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
