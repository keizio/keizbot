'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Approval,
  Attachment,
  Bot,
  BotStatus,
  ChatEvent,
  Message,
  QueuedMessage,
  Run,
  RunStatus,
  Task,
  ToolCallView,
} from '@/lib/types';
import { api } from './api';

export interface BotBundle {
  bot: Bot;
  workspace?: string;
  tasks: Task[];
  runs: Run[];
  approvals: Approval[];
  queue: QueuedMessage[];
  queuePaused: boolean;
  activeRun: { id: string; status: RunStatus } | null;
  counts: Record<string, number>;
}

interface StreamHandle {
  runId: string;
  abort: AbortController;
  alive: boolean;
}

interface StartResponse {
  runId?: string;
  userMessage?: Message;
  queued?: boolean;
  item?: QueuedMessage;
  position?: number;
  error?: string;
  reason?: string;
}

function liveMessage(botId: string, runId: string | null): Message {
  return {
    id: 'live',
    botId,
    runId,
    role: 'assistant',
    content: '',
    toolCalls: [],
    createdAt: new Date().toISOString(),
  };
}

function updateLive(
  messages: Message[],
  botId: string,
  runId: string | null,
  mutate: (message: Message) => Message,
): Message[] {
  const index = messages.findIndex((message) => message.id === 'live');
  if (index === -1) return [...messages, mutate(liveMessage(botId, runId))];
  const copy = [...messages];
  copy[index] = mutate(copy[index]);
  return copy;
}

function applyToolCall(calls: ToolCallView[], call: ToolCallView, phase: 'call' | 'result'): ToolCallView[] {
  if (phase === 'call') return [...calls, call];
  const index = [...calls]
    .map((item, position) => ({ item, position }))
    .reverse()
    .find(
      ({ item }) =>
        item.id === call.id ||
        (item.name === call.name && (item.status === 'running' || item.status === 'pending_approval')),
    )?.position;
  if (index === undefined) return [...calls, call];
  const copy = [...calls];
  const result = call.result as { requiresApproval?: boolean; approvalId?: string } | undefined;
  if (result?.requiresApproval && result.approvalId) {
    copy[index] = {
      ...copy[index],
      result: call.result,
      status: 'pending_approval',
      approvalId: result.approvalId,
    };
    return copy;
  }
  copy[index] = { ...copy[index], result: call.result, status: 'done' };
  return copy;
}

export function useBotWorkspace(botId: string) {
  const [bot, setBot] = useState<Bot | null>(null);
  const [workspace, setWorkspace] = useState<string | undefined>();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<BotStatus>('idle');
  const [activity, setActivity] = useState('Ready for a task');
  const [providerLabel, setProviderLabel] = useState<string>('');
  const [streaming, setStreaming] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const streamRef = useRef<StreamHandle | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRunRef = useRef<string | null>(null);
  const finalizedRef = useRef(new Set<string>());
  const attachRef = useRef<(runId: string, after?: number) => void>(() => undefined);
  const mountedRef = useRef(true);

  const applyBundle = useCallback((bundle: BotBundle) => {
    setBot(bundle.bot);
    setWorkspace(bundle.workspace);
    setTasks(bundle.tasks);
    setRuns(bundle.runs);
    setApprovals(bundle.approvals);
    setQueue(bundle.queue ?? []);
    setQueuePaused(bundle.queuePaused ?? false);
    setStatus(bundle.bot.status);
    setActivity(bundle.bot.activity);
  }, []);

  const handleEvent = useCallback(
    (event: ChatEvent) => {
      switch (event.type) {
        case 'meta':
          setProviderLabel(event.provider);
          break;
        case 'text':
          setMessages((prev) =>
            updateLive(prev, botId, activeRunRef.current, (message) => ({
              ...message,
              content: message.content + event.delta,
            })),
          );
          break;
        case 'tool':
          setMessages((prev) =>
            updateLive(prev, botId, activeRunRef.current, (message) => ({
              ...message,
              toolCalls: applyToolCall(message.toolCalls, event.call, event.phase),
            })),
          );
          break;
        case 'tool-output':
          setMessages((prev) =>
            updateLive(prev, botId, activeRunRef.current, (message) => {
              const index = [...message.toolCalls]
                .map((call, position) => ({ call, position }))
                .reverse()
                .find(({ call }) => call.name === event.name && call.status === 'running')?.position;
              if (index === undefined) return message;
              const calls = [...message.toolCalls];
              const current = calls[index];
              const next = `${current[event.stream] ?? ''}${event.delta}`;
              calls[index] = {
                ...current,
                [event.stream]: next.slice(0, 200_000),
                ...(next.length > 200_000 ? { outputTruncated: true } : {}),
              };
              return { ...message, toolCalls: calls };
            }),
          );
          break;
        case 'approval':
          setApprovals((prev) => [
            event.approval,
            ...prev.filter((item) => item.id !== event.approval.id),
          ]);
          setMessages((prev) =>
            updateLive(prev, botId, activeRunRef.current, (message) => ({
              ...message,
              toolCalls: message.toolCalls.map((call) =>
                call.name === event.approval.toolName && call.status === 'running'
                  ? { ...call, status: 'pending_approval', approvalId: event.approval.id }
                  : call,
              ),
            })),
          );
          break;
        case 'task':
          setTasks(event.tasks);
          break;
        case 'state':
          setStatus(event.status);
          setActivity(event.activity);
          break;
        case 'error':
          setError(event.message);
          setMessages((prev) =>
            updateLive(prev, botId, activeRunRef.current, (message) => ({
              ...message,
              content: `${message.content}\n\n> ${event.message}`,
            })),
          );
          break;
        default:
          break;
      }
    },
    [botId],
  );

  const stopLocalStream = useCallback(() => {
    if (retryRef.current) {
      clearTimeout(retryRef.current);
      retryRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.alive = false;
      streamRef.current.abort.abort();
      streamRef.current = null;
    }
  }, []);

  const finalizeRun = useCallback(
    async (runId: string) => {
      if (finalizedRef.current.has(runId)) return;
      finalizedRef.current.add(runId);

      if (streamRef.current?.runId === runId) {
        streamRef.current.alive = false;
        streamRef.current = null;
      }
      if (activeRunRef.current === runId) {
        activeRunRef.current = null;
        setActiveRunId(null);
        setStreaming(false);
      }

      // The next queued run starts a few milliseconds after done; give the
      // manager a beat so the refetch sees it as active.
      await new Promise((resolve) => setTimeout(resolve, 140));

      try {
        const [bundle, history] = await Promise.all([
          api<BotBundle>(`/api/bots/${botId}`),
          api<{ messages: Message[] }>(`/api/bots/${botId}/messages`),
        ]);
        if (!mountedRef.current) return;
        applyBundle(bundle);
        setMessages(history.messages);
        if (bundle.activeRun && bundle.activeRun.id !== runId) {
          const next = bundle.activeRun.id;
          setTimeout(() => attachRef.current(next, 0), 0);
        }
      } catch (cause) {
        if (!mountedRef.current) return;
        setError(cause instanceof Error ? cause.message : 'Could not refresh the run');
      }
    },
    [botId, applyBundle],
  );

  const attachRun = useCallback(
    (runId: string, after = 0) => {
      if (
        streamRef.current?.runId === runId &&
        streamRef.current.alive &&
        !streamRef.current.abort.signal.aborted
      ) {
        return;
      }
      stopLocalStream();

      const abort = new AbortController();
      const handle: StreamHandle = { runId, abort, alive: true };
      streamRef.current = handle;
      activeRunRef.current = runId;
      setActiveRunId(runId);
      setStreaming(true);
      setError('');

      void (async () => {
        let lastSeq = after;
        try {
          const response = await fetch(
            `/api/runs/${runId}/events?after=${encodeURIComponent(String(after))}`,
            { signal: abort.signal, credentials: 'same-origin', cache: 'no-store' },
          );
          if (!response.ok) {
            if (response.status === 404) {
              await finalizeRun(runId);
              return;
            }
            const payload = (await response.json().catch(() => null)) as { error?: string } | null;
            throw new Error(payload?.error ?? `Stream failed (${response.status})`);
          }
          if (!response.body) throw new Error('The run stream could not be opened');

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split('\n\n');
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              const idLine = frame.split('\n').find((line) => line.startsWith('id:'));
              if (idLine) {
                const seq = Number(idLine.slice(3).trim());
                if (Number.isFinite(seq)) lastSeq = seq;
              }
              const data = frame
                .split('\n')
                .filter((line) => line.startsWith('data:'))
                .map((line) => line.slice(5).trim())
                .join('\n');
              if (!data) continue;
              try {
                const event = JSON.parse(data) as ChatEvent;
                handleEvent(event);
              } catch {
                // Ignore one malformed frame; the next seq replays cleanly.
              }
            }
          }
          if (!abort.signal.aborted) {
            handle.alive = false;
            await finalizeRun(runId);
          }
        } catch (cause) {
          handle.alive = false;
          if (abort.signal.aborted || !mountedRef.current) return;
          setError(cause instanceof Error ? cause.message : 'The run stream was interrupted');
          if (activeRunRef.current === runId) {
            if (retryRef.current) clearTimeout(retryRef.current);
            retryRef.current = setTimeout(() => {
              retryRef.current = null;
              if (activeRunRef.current === runId && mountedRef.current) {
                attachRef.current(runId, lastSeq);
              }
            }, 1500);
          } else {
            // An older stream must not overwrite the run that is now attached.
            return;
          }
        }
      })();
    },
    [finalizeRun, handleEvent, stopLocalStream],
  );
  attachRef.current = attachRun;

  const sync = useCallback(async () => {
    try {
      const bundle = await api<BotBundle>(`/api/bots/${botId}`);
      if (!mountedRef.current) return;
      applyBundle(bundle);
      if (bundle.activeRun) {
        if (activeRunRef.current !== bundle.activeRun.id) {
          const history = await api<{ messages: Message[] }>(`/api/bots/${botId}/messages`);
          if (!mountedRef.current) return;
          setMessages(history.messages);
          attachRef.current(bundle.activeRun.id, 0);
        }
      } else {
        if (activeRunRef.current) {
          stopLocalStream();
          activeRunRef.current = null;
          setActiveRunId(null);
          setStreaming(false);
        }
        const history = await api<{ messages: Message[] }>(`/api/bots/${botId}/messages`);
        if (mountedRef.current) setMessages(history.messages);
      }
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : 'Could not refresh the bot');
      }
    }
  }, [botId, applyBundle, stopLocalStream]);

  useEffect(() => {
    mountedRef.current = true;
    setLoading(true);
    void (async () => {
      try {
        const [bundle, history] = await Promise.all([
          api<BotBundle>(`/api/bots/${botId}`),
          api<{ messages: Message[] }>(`/api/bots/${botId}/messages`),
        ]);
        if (!mountedRef.current) return;
        applyBundle(bundle);
        setMessages(history.messages);
        if (bundle.activeRun) attachRef.current(bundle.activeRun.id, 0);
      } catch (cause) {
        if (mountedRef.current) {
          setError(cause instanceof Error ? cause.message : 'Could not load bot');
        }
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    })();

    return () => {
      mountedRef.current = false;
      // Only the subscription dies here. The run lives in the sidecar.
      stopLocalStream();
    };
  }, [botId, applyBundle, stopLocalStream]);

  useEffect(() => {
    const resync = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    window.addEventListener('focus', resync);
    document.addEventListener('visibilitychange', resync);
    return () => {
      window.removeEventListener('focus', resync);
      document.removeEventListener('visibilitychange', resync);
    };
  }, [sync]);

  const send = useCallback(
    async (text: string, attachments: Attachment[] = []) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      setError('');
      try {
        const response = await fetch(`/api/bots/${botId}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: trimmed, attachments }),
          credentials: 'same-origin',
        });
        const payload = (await response.json().catch(() => null)) as StartResponse | null;
        if (!response.ok) {
          throw new Error(payload?.error ?? `Request failed (${response.status})`);
        }
        if (payload?.queued && payload.item) {
          setQueue((prev) => [...prev, payload.item!]);
          return;
        }
        if (payload?.runId && payload.userMessage) {
          const runId = payload.runId;
          const userMessage = payload.userMessage;
          setMessages((prev) =>
            prev.some((item) => item.id === userMessage.id)
              ? prev
              : [...prev, userMessage, liveMessage(botId, runId)],
          );
          setStatus('running');
          setActivity('Thinking…');
          attachRef.current(runId, 0);
          return;
        }
        throw new Error('The server did not return a run');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not start the run');
        void sync();
      }
    },
    [botId, sync],
  );

  const stop = useCallback(async () => {
    const runId = activeRunRef.current;
    if (!runId) {
      stopLocalStream();
      return;
    }
    try {
      await api(`/api/runs/${runId}/cancel`, { method: 'POST', body: '{}' });
    } catch {
      // The run may already be terminal; sync will settle the UI.
    }
    stopLocalStream();
    activeRunRef.current = null;
    setActiveRunId(null);
    setStreaming(false);
    setQueue([]);
    await new Promise((resolve) => setTimeout(resolve, 160));
    await sync();
  }, [stopLocalStream, sync]);

  const updateApprovalCall = useCallback(
    (approvalId: string, mutate: (call: ToolCallView) => ToolCallView) => {
      setMessages((prev) =>
        prev.map((message) => ({
          ...message,
          toolCalls: message.toolCalls.map((call) =>
            call.approvalId === approvalId ? mutate(call) : call,
          ),
        })),
      );
    },
    [],
  );

  const streamApproval = useCallback(
    async (approvalId: string) => {
      const response = await fetch(`/api/approvals/${approvalId}/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved: true }),
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? `Approval failed (${response.status})`);
      }
      if (!response.body) throw new Error('The approval stream could not be opened');
      updateApprovalCall(approvalId, (call) => ({
        ...call,
        status: 'running',
        stdout: call.stdout ?? '',
        stderr: call.stderr ?? '',
      }));
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let event:
            | { type: 'start' }
            | { type: 'stdout'; data: string }
            | { type: 'stderr'; data: string }
            | { type: 'result'; result: unknown }
            | { type: 'error'; message: string };
          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }
          if (event.type === 'stdout' || event.type === 'stderr') {
            updateApprovalCall(approvalId, (call) => {
              const next = `${call[event.type] ?? ''}${event.data}`;
              return {
                ...call,
                [event.type]: next.slice(0, 200_000),
                ...(next.length > 200_000 ? { outputTruncated: true } : {}),
              };
            });
          } else if (event.type === 'result') {
            updateApprovalCall(approvalId, (call) => ({ ...call, status: 'done', result: event.result }));
          } else if (event.type === 'error') {
            updateApprovalCall(approvalId, (call) => ({
              ...call,
              status: 'error',
              result: { error: event.message },
            }));
            setError(event.message);
          }
        }
      }
    },
    [updateApprovalCall],
  );

  const resolveApproval = useCallback(
    async (id: string, approved: boolean) => {
      try {
        const approval = approvals.find((item) => item.id === id);
        if (approved && approval?.toolName === 'run_command') {
          await streamApproval(id);
        } else {
          await api(`/api/approvals/${id}`, {
            method: 'POST',
            body: JSON.stringify({ approved }),
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 160));
        await sync();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not resolve approval');
      }
    },
    [approvals, streamApproval, sync],
  );

  const addTask = useCallback(
    async (title: string) => {
      try {
        const result = await api<{ tasks: Task[] }>(`/api/bots/${botId}/tasks`, {
          method: 'POST',
          body: JSON.stringify({ title, detail: '', status: 'pending', priority: 'normal' }),
        });
        setTasks(result.tasks);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not add task');
      }
    },
    [botId],
  );

  const setTaskStatus = useCallback(async (taskId: string, next: Task['status']) => {
    try {
      const result = await api<{ tasks: Task[] }>(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      setTasks(result.tasks);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update task');
    }
  }, []);

  const removeQueued = useCallback(
    async (id: string) => {
      try {
        const result = await api<{ queue: QueuedMessage[]; paused: boolean }>(
          `/api/bots/${botId}/queue?id=${encodeURIComponent(id)}`,
          { method: 'DELETE' },
        );
        setQueue(result.queue);
        setQueuePaused(result.paused);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not remove the queued message');
      }
    },
    [botId],
  );

  const clearQueued = useCallback(async () => {
    try {
      const result = await api<{ queue: QueuedMessage[]; paused: boolean }>(`/api/bots/${botId}/queue`, {
        method: 'DELETE',
      });
      setQueue(result.queue);
      setQueuePaused(result.paused);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not clear the queue');
    }
  }, [botId]);

  const clearChat = useCallback(async () => {
    try {
      await api(`/api/bots/${botId}/messages`, { method: 'DELETE' });
      setMessages([]);
      await sync();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not clear the transcript');
      throw cause;
    }
  }, [botId, sync]);

  const toggleQueuePause = useCallback(
    async (paused: boolean) => {
      try {
        const result = await api<{ queue: QueuedMessage[]; paused: boolean }>(
          `/api/bots/${botId}/queue`,
          { method: 'PATCH', body: JSON.stringify({ paused }) },
        );
        setQueue(result.queue);
        setQueuePaused(result.paused);
        void sync();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not update the queue');
      }
    },
    [botId, sync],
  );

  const reorderQueue = useCallback(
    async (order: string[]) => {
      try {
        const result = await api<{ queue: QueuedMessage[]; paused: boolean }>(
          `/api/bots/${botId}/queue`,
          { method: 'PATCH', body: JSON.stringify({ order }) },
        );
        setQueue(result.queue);
        setQueuePaused(result.paused);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not reorder the queue');
      }
    },
    [botId],
  );

  const refresh = useCallback(async () => {
    await sync();
  }, [sync]);

  return {
    bot,
    workspace,
    tasks,
    runs,
    approvals,
    queue,
    queuePaused,
    messages,
    status,
    activity,
    providerLabel,
    streaming,
    activeRunId,
    error,
    loading,
    setError,
    send,
    stop,
    resolveApproval,
    addTask,
    setTaskStatus,
    removeQueued,
    clearQueued,
    clearChat,
    toggleQueuePause,
    reorderQueue,
    refresh,
  };
}
