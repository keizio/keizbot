'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';
import {
  ArrowUp,
  CircleStop,
  Eraser,
  Loader2,
  MessageSquare,
  Paperclip,
  Pause,
  ShieldAlert,
  TerminalSquare,
  X,
} from 'lucide-react';
import type { Approval, Attachment, Bot, BotStatus, Message, QueuedMessage } from '@/lib/types';
import { BotAvatar } from '@/lib/avatar';
import { splitAttachmentBlock } from '@/lib/attachments';
import { autonomyLabel } from '@/components/autonomy-control';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ToolCard } from './tool-card';
import { ModelSwitcher } from './model-switcher';
import { copyText, useContextMenu } from '@/components/ui/context-menu';
import { QueuedStrip } from './queued-strip';
import { cn } from '@/lib/utils';

const SUGGESTIONS = [
  'List the files in your workspace',
  "What's on my task board?",
  'Write a short plan for today and add it as tasks',
];

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return nodeText((node as { props: { children?: ReactNode } }).props.children);
  }
  return '';
}

export function ChatPanel({
  bot,
  messages,
  approvals,
  queue,
  queuePaused,
  streaming,
  status,
  activity,
  providerLabel,
  onSend,
  onStop,
  onResolve,
  onRemoveQueued,
  onClearQueue,
  onClearChat,
  onBotChange,
  transcriptScope = 'bot',
}: {
  bot: Bot;
  messages: Message[];
  approvals: Approval[];
  queue: QueuedMessage[];
  queuePaused: boolean;
  streaming: boolean;
  status: BotStatus;
  activity: string;
  providerLabel?: string;
  onSend: (text: string, attachments?: Attachment[]) => Promise<void>;
  onStop: () => void;
  onResolve: (id: string, approved: boolean) => Promise<void>;
  onRemoveQueued: (id: string) => Promise<void>;
  onClearQueue: () => Promise<void>;
  onClearChat?: () => Promise<void>;
  onBotChange?: (bot: Bot) => void;
  transcriptScope?: 'bot' | 'team';
}) {
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const contextMenu = useContextMenu();
  const awaiting = status === 'waiting_approval';
  // A run that is active but not attached to this view (for example after a
  // channel switch) still owns its message rows, so the transcript stays put.
  const clearBlocked = streaming || status === 'running' || status === 'waiting_approval';
  const [resolving, setResolving] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  const markdownComponents = useMemo<Components>(
    () => ({
      a: ({ href, children }) => (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      ),
      code: ({ children, className }) => {
        const code = nodeText(children);
        return (
          <code
            className={className}
            onContextMenu={(event) =>
              contextMenu.open(event, [
                { type: 'item', label: 'Copy code', onSelect: () => void copyText(code) },
                { type: 'item', label: 'Copy selection', onSelect: () => void copyText(window.getSelection()?.toString() ?? '') },
              ])
            }
          >
            {children}
          </code>
        );
      },
      pre: ({ children }) => {
        const code = nodeText(children);
        return (
          <pre
            onContextMenu={(event) =>
              contextMenu.open(event, [
                { type: 'item', label: 'Copy code', onSelect: () => void copyText(code) },
                {
                  type: 'item',
                  label: 'Copy with fences',
                  onSelect: () => void copyText(`\`\`\`\n${code}\n\`\`\``),
                },
                { type: 'separator' },
                { type: 'item', label: 'Copy selection', onSelect: () => void copyText(window.getSelection()?.toString() ?? '') },
              ])
            }
          >
            {children}
          </pre>
        );
      },
    }),
    [contextMenu],
  );

  const messageMenu = (message: Message, event: React.MouseEvent) => {
    if ((event.target as HTMLElement).closest('a[href]')) return;
    const selected = window.getSelection()?.toString() ?? '';
    // A queued turn stores the agent-facing attachment block in its content.
    // Copy and quote the words the operator actually wrote.
    const display = splitAttachmentBlock(message.content);
    const items = [];
    if (selected) {
      items.push({ type: 'item' as const, label: 'Copy selection', onSelect: () => void copyText(selected) });
      items.push({ type: 'separator' as const });
    }
    items.push({ type: 'item' as const, label: 'Copy message', onSelect: () => void copyText(display.text) });
    items.push({
      type: 'item' as const,
      label: 'Copy as quote',
      onSelect: () => {
        setDraft((current) => `> ${display.text.replace(/\n/g, '\n> ')}\n\n${current}`);
        textarea.current?.focus();
      },
    });
    if (message.role === 'user') {
      items.push({
        type: 'item' as const,
        label: 'Resend message',
        // Resend keeps the raw content: the paths let the agent read the same
        // files again without a new upload.
        onSelect: () => void onSend(message.content),
      });
    } else if (message.role === 'assistant') {
      items.push({
        type: 'item' as const,
        label: 'Copy conversation',
        onSelect: () => void copyText(messages.map((item) => `${item.role}\n${item.content}`).join('\n\n')),
      });
    }
    items.push({ type: 'separator' as const });
    items.push({ type: 'item' as const, label: 'Copy message ID', onSelect: () => void copyText(message.id) });
    contextMenu.open(event, items);
  };

  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, streaming]);

  const submit = async () => {
    const text = draft.trim();
    // Sending mid-upload would start a turn without the files still arriving.
    if (!text && attachments.length === 0) return;
    if (uploading) return;
    const outgoing = [...attachments];
    setDraft('');
    setAttachments([]);
    // A file on its own is a valid turn: give the model one sentence to anchor.
    await onSend(text || 'See the attached files.', outgoing);
    textarea.current?.focus();
  };

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadError('');
    try {
      const form = new FormData();
      for (const file of Array.from(files).slice(0, 5 - attachments.length)) {
        form.append('files', file);
      }
      const response = await fetch(`/api/bots/${bot.id}/attachments`, {
        method: 'POST',
        body: form,
        credentials: 'same-origin',
      });
      const payload = (await response.json().catch(() => null)) as
        | { attachments?: Attachment[]; error?: string }
        | null;
      if (!response.ok) throw new Error(payload?.error ?? `Upload failed (${response.status})`);
      setAttachments((current) => [...current, ...(payload?.attachments ?? [])].slice(0, 5));
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : 'Could not upload the file.');
    } finally {
      setUploading(false);
    }
  };

  const resolve = async (id: string, approved: boolean) => {
    setResolving(id);
    try {
      await onResolve(id, approved);
    } finally {
      setResolving(null);
    }
  };

  const clearChat = async () => {
    if (!onClearChat) return;
    setClearing(true);
    setClearError('');
    try {
      await onClearChat();
      setClearOpen(false);
    } catch (cause) {
      setClearError(cause instanceof Error ? cause.message : 'Could not clear the transcript');
    } finally {
      setClearing(false);
    }
  };

  const pendingIds = new Set(
    messages.flatMap((message) =>
      message.toolCalls.filter((call) => call.status === 'pending_approval').map((call) => call.approvalId),
    ),
  );
  const pendingApprovalIds = new Set(approvals.map((approval) => approval.id));
  const orphanApprovals = approvals.filter((approval) => !pendingIds.has(approval.id));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className="flex items-center gap-2 border-b border-line-soft px-3 py-1.5"
        onContextMenu={(event) =>
          contextMenu.open(event, [
            { type: 'item', label: 'Copy activity', onSelect: () => void copyText(activity) },
            { type: 'item', label: 'Copy provider', onSelect: () => void copyText(providerLabel ?? bot.provider) },
            { type: 'item', label: 'Copy model', onSelect: () => void copyText(bot.model) },
            ...(onClearChat
              ? [
                  { type: 'separator' as const },
                  {
                    type: 'item' as const,
                    label: 'Clear chat transcript…',
                    danger: true,
                    disabled: clearBlocked,
                    onSelect: () => {
                      setClearError('');
                      setClearOpen(true);
                    },
                  },
                ]
              : []),
          ])
        }
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate text-[12px] text-dim">
          <span className={cn('status-dot', `status-${status}`)} />
          <span className="truncate">{activity}</span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {streaming && (
            <button
              type="button"
              onClick={onStop}
              className="btn btn-ghost h-7 px-2 text-[11px]"
              title="Stop this run and clear its queue"
            >
              <CircleStop size={11} /> Stop
            </button>
          )}
          {onClearChat && (
            <button
              type="button"
              onClick={() => {
                setClearError('');
                setClearOpen(true);
              }}
              disabled={clearBlocked}
              aria-label="Clear chat transcript"
              title={clearBlocked ? 'Stop the run before clearing the transcript' : 'Clear chat transcript'}
              className="flex size-7 items-center justify-center rounded text-dim transition hover:bg-ink-800 hover:text-danger disabled:opacity-40"
            >
              <Eraser size={12} />
            </button>
          )}
          {onBotChange ? (
            <ModelSwitcher
              bot={bot}
              streaming={streaming}
              providerLabel={providerLabel}
              onBotChange={onBotChange}
            />
          ) : (
            <span className="chip">
              {providerLabel === 'offline'
                ? 'offline'
                : bot.provider === 'nearai'
                  ? 'NEAR AI'
                  : bot.provider}
            </span>
          )}
        </span>
      </div>

      <div ref={scroller} className="scroll-area min-h-0 flex-1 px-3 py-4">
        {messages.length === 0 ? (
          <div className="mx-auto flex max-w-[520px] flex-col items-center pt-6 text-center">
            <BotAvatar seed={bot.avatarSeed} size={56} className="rounded-[14px]" />
            <h2 className="mt-3 text-[17px] font-semibold tracking-[-0.02em] text-fog">
              {bot.name} is ready
            </h2>
            <p className="mt-1 max-w-[400px] text-[12.5px] leading-relaxed text-muted">{bot.role}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-1.5">
              <span className="chip chip-lime">
                <TerminalSquare size={10} /> {bot.tools.length} tools
              </span>
              <span className="chip">{autonomyLabel(bot.autonomy)}</span>
              <span className="chip">{bot.skills.length} skills</span>
            </div>

            <div className="mt-6 w-full space-y-1">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => void onSend(suggestion)}
                  onContextMenu={(event) =>
                    contextMenu.open(event, [
                      { type: 'item', label: 'Send suggestion', onSelect: () => void onSend(suggestion) },
                      { type: 'item', label: 'Copy suggestion', onSelect: () => void copyText(suggestion) },
                    ])
                  }
                  className="flex w-full items-center gap-2.5 rounded-md border border-line-soft bg-ink-900 px-3 py-2 text-left text-[12.5px] text-muted transition hover:border-line hover:bg-ink-850 hover:text-fog"
                >
                  <span className="font-mono text-[11px] text-accent">↗</span>
                  {suggestion}
                </button>
              ))}
            </div>
            <p className="mt-7 flex items-center gap-1.5 text-[11.5px] text-dim">
              <MessageSquare size={11} /> Runs stay local. Writes wait for your approval.
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-[760px] flex-col gap-4">
            {messages.map((message) => {
              if (message.role === 'user') {
                // A queued turn has the attachment block appended to its
                // content and no attachments metadata, so recover the files
                // from the block. Direct turns already carry them.
                const display = splitAttachmentBlock(message.content);
                const files = message.attachments?.length ? message.attachments : display.files;
                return (
                  <div key={message.id} className="flex justify-end">
                    <div
                      className="flex max-w-[86%] flex-col items-end gap-1"
                      onContextMenu={(event) => messageMenu(message, event)}
                    >
                      {display.text && (
                        <div className="whitespace-pre-wrap break-words rounded-[16px] rounded-br-[6px] border border-accent/25 bg-accent/[0.12] px-3 py-2 text-[13.5px] leading-relaxed text-fog">
                          {display.text}
                        </div>
                      )}
                      {files.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1">
                          {files.map((file) => (
                            <span key={file.path} className="chip gap-1 text-[11px]" title={file.path}>
                              <Paperclip size={10} />
                              <span className="max-w-[180px] truncate">{file.name}</span>
                              <span className="text-muted">
                                {Math.max(1, Math.round(file.size / 1024))}k
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              }
              if (message.role === 'system') {
                return (
                  <div
                    key={message.id}
                    className="mx-auto max-w-[92%] rounded-md border border-ok/20 bg-ok/[0.05] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-ink-soft"
                    onContextMenu={(event) => messageMenu(message, event)}
                  >
                    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                      {message.content}
                    </ReactMarkdown>
                  </div>
                );
              }
              const isLive = message.id === 'live';
              return (
                <div
                  key={message.id}
                  className="flex gap-2.5"
                  onContextMenu={(event) => messageMenu(message, event)}
                >
                  <BotAvatar
                    seed={message.authorAvatarSeed ?? bot.avatarSeed}
                    size={26}
                    className="mt-0.5 shrink-0 rounded-[6px]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="text-[11.5px] font-medium text-fog">{message.authorName ?? bot.name}</span>
                      <span className="text-[11.5px] text-dim">
                        {new Date(message.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {isLive && streaming && (
                        <span className="flex items-center gap-1">
                          <span className="typing-dot" />
                          <span className="typing-dot" />
                          <span className="typing-dot" />
                        </span>
                      )}
                    </div>

                    {message.content && (
                      <div className="prose-bot">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                          {message.content}
                        </ReactMarkdown>
                      </div>
                    )}

                    {message.attachments && message.attachments.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {message.attachments.map((file) => (
                          <span
                            key={file.path}
                            className="chip gap-1 text-[11px]"
                            title={file.path}
                          >
                            <Paperclip size={10} />
                            <span className="max-w-[180px] truncate">{file.name}</span>
                            <span className="text-muted">
                              {Math.max(1, Math.round(file.size / 1024))}k
                            </span>
                          </span>
                        ))}
                      </div>
                    )}

                    {message.toolCalls.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {message.toolCalls.map((call) => (
                          <ToolCard
                            key={call.id}
                            call={call}
                            busy={resolving === call.approvalId}
                            resolved={Boolean(call.approvalId) && !pendingApprovalIds.has(call.approvalId!)}
                            onApprove={resolve}
                          />
                        ))}
                      </div>
                    )}

                    {isLive && streaming && !message.content && message.toolCalls.length === 0 && (
                      <div className="flex h-6 items-center gap-1">
                        <span className="typing-dot" />
                        <span className="typing-dot" />
                        <span className="typing-dot" />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {orphanApprovals.map((approval) => (
              <div
                key={approval.id}
                className="rounded-md border border-warn/30 bg-warn/[0.055] p-3.5"
                onContextMenu={(event) =>
                  contextMenu.open(event, [
                    { type: 'item', label: 'Approve', onSelect: () => void resolve(approval.id, true) },
                    { type: 'item', label: 'Reject', danger: true, onSelect: () => void resolve(approval.id, false) },
                    { type: 'separator' },
                    { type: 'item', label: 'Copy summary', onSelect: () => void copyText(approval.summary) },
                    { type: 'item', label: 'Copy approval ID', onSelect: () => void copyText(approval.id) },
                  ])
                }
              >
                <div className="flex items-center gap-2">
                  <ShieldAlert size={13} className="text-warn" />
                  <span className="text-[12.5px] font-medium text-warn">Approval required</span>
                  <span className="ml-auto text-[11.5px] text-dim">
                    {new Date(approval.createdAt).toLocaleTimeString()}
                  </span>
                </div>
                <p className="mt-1.5 text-[12.5px] text-fog">{approval.summary}</p>
                <div className="mt-2.5 flex gap-1.5">
                  <button
                    type="button"
                    disabled={resolving === approval.id}
                    onClick={() => void resolve(approval.id, true)}
                    className="btn btn-primary h-7 flex-1 px-2 text-[11.5px]"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={resolving === approval.id}
                    onClick={() => void resolve(approval.id, false)}
                    className="btn btn-ghost h-7 flex-1 px-2 text-[11.5px]"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-line-soft bg-ink-850 px-3 py-2.5">
        <div className="mx-auto max-w-[760px]">
          <QueuedStrip
            queue={queue}
            paused={queuePaused}
            onRemove={onRemoveQueued}
            onClear={onClearQueue}
          />
          {queuePaused && !awaiting && (
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] text-warn">
              <Pause size={10} />
              Queue paused. New messages will wait here.
            </div>
          )}
          {attachments.length > 0 && (
            <div className="mb-1.5 flex flex-wrap gap-1">
              {attachments.map((file) => (
                <span key={file.path} className="chip gap-1 text-[11px]">
                  <Paperclip size={10} />
                  <span className="max-w-[160px] truncate">{file.name}</span>
                  <span className="text-muted">{Math.max(1, Math.round(file.size / 1024))}k</span>
                  <button
                    type="button"
                    aria-label={`Remove ${file.name}`}
                    onClick={() =>
                      setAttachments((current) => current.filter((item) => item.path !== file.path))
                    }
                    className="-my-1 -mr-1 flex size-6 items-center justify-center rounded text-muted transition hover:bg-ink-750 hover:text-danger"
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {uploadError && (
            <p role="alert" className="mb-1 px-1 text-[11px] text-danger">
              {uploadError}
            </p>
          )}
          <div className="relative rounded-md border border-line bg-ink-800 transition focus-within:border-accent focus-within:shadow-[0_0_0_1px_var(--color-accent)]">
            <textarea
              ref={textarea}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit();
                }
              }}
              rows={2}
              disabled={awaiting}
              placeholder={
                awaiting
                  ? 'Resolve the approval above first'
                  : queuePaused
                    ? `Queue a message for ${bot.name}…`
                    : streaming
                      ? 'Queue a message…'
                      : `Message ${bot.name}…`
              }
              className="block max-h-40 min-h-[48px] w-full resize-none bg-transparent px-3 py-2.5 pr-11 text-[13.5px] leading-relaxed text-fog outline-none placeholder:text-dim disabled:opacity-50"
            />
            <input
              ref={fileInput}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => {
                void upload(event.target.files);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={awaiting || uploading || attachments.length >= 5}
              aria-label="Attach files"
              className="absolute bottom-2 left-2 flex size-7 items-center justify-center rounded-md text-muted transition hover:bg-ink-750 hover:text-fog disabled:opacity-40"
              title="Attach files (10 MB each, 5 max)"
            >
              {uploading ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={awaiting || uploading || (!draft.trim() && attachments.length === 0)}
              aria-label={queuePaused || streaming ? 'Queue message' : 'Send message'}
              className="absolute bottom-2 right-2 flex size-7 items-center justify-center rounded-md bg-accent text-accent-ink transition hover:bg-[#1f8fff] disabled:bg-ink-750 disabled:text-dim"
              title={queuePaused || streaming ? 'Queue message' : 'Send'}
            >
              <ArrowUp size={14} />
            </button>
          </div>
          <div className="mt-1 flex items-center gap-2 px-1 text-[11px] text-dim">
            <span className="min-w-0 truncate">
              {awaiting
                ? 'Approve or reject the pending action first'
                : queuePaused
                  ? 'Queue paused · resume in the Queue panel'
                  : streaming
                    ? 'Enter to queue · Shift + Enter for a new line'
                    : 'Enter to send · Shift + Enter for a new line'}
            </span>
            <span className="ml-auto hidden max-w-[55%] truncate font-mono sm:block">
              {bot.model}
            </span>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={clearOpen}
        title="Clear this transcript?"
        message={`${transcriptScope === 'team' ? `The transcript for ${bot.name} in every channel` : `The transcript for ${bot.name}`} is deleted and cannot be undone. Workspace files, tasks and queued messages stay.${clearError ? ` ${clearError}` : ''}`}
        confirmLabel="Delete transcript"
        busy={clearing}
        onClose={() => {
          if (clearing) return;
          setClearOpen(false);
          setClearError('');
        }}
        onConfirm={() => void clearChat()}
      />
    </div>
  );
}
