'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Approval,
  Bot,
  Channel,
  ChatEvent,
  Message,
  QueuedMessage,
  Run,
  RunStatus,
  Task,
  TaskStatus,
  Team,
  ToolCallView,
} from '@/lib/types';
import { api, ApiError } from './api';

export interface TeamBundle {
  team: Team;
  members: Bot[];
  tasks: Task[];
  runs: Run[];
  approvals: Approval[];
  channels?: Channel[];
  archivedChannels?: Channel[];
  channelId?: string;
  messages: Message[];
  queue: QueuedMessage[];
  queuePaused: Record<string, boolean>;
  activeRuns: Array<{ botId: string; active: { id: string; status: RunStatus } | null }>;
}

function liveMessage(bot: Bot, runId: string, teamId: string): Message {
  return {
    id: 'live',
    botId: bot.id,
    runId,
    role: 'assistant',
    content: '',
    toolCalls: [],
    teamId,
    authorBotId: bot.id,
    authorName: bot.name,
    authorAvatarSeed: bot.avatarSeed,
    createdAt: new Date().toISOString(),
  };
}

function updateLive(messages: Message[], bot: Bot, runId: string, teamId: string, mutate: (message: Message) => Message): Message[] {
  const index = messages.findIndex((message) => message.id === 'live');
  if (index < 0) return [...messages, mutate(liveMessage(bot, runId, teamId))];
  const copy = [...messages];
  copy[index] = mutate(copy[index]);
  return copy;
}

function applyToolCall(calls: ToolCallView[], call: ToolCallView, phase: 'call' | 'result'): ToolCallView[] {
  if (phase === 'call') return [...calls, call];
  const index = [...calls]
    .map((item, position) => ({ item, position }))
    .reverse()
    .find(({ item }) => item.id === call.id || (item.name === call.name && (item.status === 'running' || item.status === 'pending_approval')))?.position;
  if (index === undefined) return [...calls, call];
  const copy = [...calls];
  const result = call.result as { requiresApproval?: boolean; approvalId?: string } | undefined;
  if (result?.requiresApproval && result.approvalId) {
    copy[index] = { ...copy[index], result: call.result, status: 'pending_approval', approvalId: result.approvalId };
  } else {
    copy[index] = { ...copy[index], result: call.result, status: 'done' };
  }
  return copy;
}

export function useTeamWorkspace(teamId: string, initialChannelId?: string | null) {
  const [bundle, setBundle] = useState<TeamBundle | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [channelId, setChannelId] = useState<string | null>(initialChannelId ?? null);
  const [targetBotId, setTargetBotId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [providerLabel, setProviderLabel] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [loading, setLoading] = useState(true);
  const streamRef = useRef<{ runId: string; abort: AbortController } | null>(null);
  const activeRef = useRef<string | null>(null);
  const targetRef = useRef<Bot | null>(null);
  const finalized = useRef(new Set<string>());
  const mounted = useRef(true);
  // The selection lives in a ref as well so the 3 s poll and an explicit
  // refresh always ask for the same room, even before React commits state.
  const channelRef = useRef<string | null>(initialChannelId ?? null);
  const appliedChannel = useRef<string | null>(null);

  const targetBot = bundle?.members.find((bot) => bot.id === targetBotId)
    ?? bundle?.members.find((bot) => bot.id === bundle.team.leadBotId)
    ?? bundle?.members[0]
    ?? null;
  targetRef.current = targetBot;

  const apply = useCallback((next: TeamBundle) => {
    setBundle(next);
    setMessages(next.messages);
    const channelChanged = (next.channelId ?? null) !== appliedChannel.current;
    appliedChannel.current = next.channelId ?? null;
    setTargetBotId((current) => {
      if (!channelChanged && current && next.members.some((bot) => bot.id === current)) {
        return current;
      }
      // A new room starts at its own lead when it has one; the operator can
      // still pick another member for this channel afterwards.
      const channelLead = next.channels?.find((channel) => channel.id === next.channelId)?.leadBotId;
      if (channelLead && next.members.some((bot) => bot.id === channelLead)) return channelLead;
      return next.team.leadBotId ?? next.members[0]?.id ?? null;
    });
    // The server is the authority on which room was resolved; it can differ
    // from the requested id when that channel no longer exists.
    if (next.channelId) {
      channelRef.current = next.channelId;
      setChannelId(next.channelId);
    }
    setLoadError('');
  }, []);

  const refresh = useCallback(async (): Promise<TeamBundle | null> => {
    const requested = channelRef.current;
    try {
      let next: TeamBundle;
      try {
        next = await api<TeamBundle>(
          `/api/teams/${teamId}${requested ? `?channelId=${encodeURIComponent(requested)}` : ''}`,
        );
      } catch (cause) {
        // A link from before a channel was archived/hard-removed must still
        // open the team rather than dead-end on a 404.
        if (!requested || !(cause instanceof ApiError) || cause.status !== 404) throw cause;
        channelRef.current = null;
        setChannelId(null);
        next = await api<TeamBundle>(`/api/teams/${teamId}`);
      }
      if (!mounted.current) return null;
      apply(next);
      if (next.activeRuns.some((entry) => entry.active)) {
        const active = next.activeRuns.find((entry) => entry.active);
        if (active?.active?.id) {
          activeRef.current = active.active.id;
          setActiveRunId(active.active.id);
        }
      }
      return next;
    } catch (cause) {
      if (mounted.current) setLoadError(cause instanceof Error ? cause.message : 'Could not load the team');
      return null;
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [apply, teamId]);

  const switchChannel = useCallback(async (id: string) => {
    if (channelRef.current === id) return null;
    // Leaving a room detaches the live subscription only. The run keeps going
    // server-side; switching back reattaches from the team bundle.
    if (streamRef.current) {
      streamRef.current.abort.abort();
      streamRef.current = null;
    }
    activeRef.current = null;
    setActiveRunId(null);
    setStreaming(false);
    channelRef.current = id;
    setChannelId(id);
    setMessages([]);
    return refresh();
  }, [refresh]);

  const createChannel = useCallback(async (name: string, leadBotId?: string | null) => {
    const result = await api<{ channel: Channel }>(`/api/teams/${teamId}/channels`, {
      method: 'POST',
      body: JSON.stringify({ name, ...(leadBotId ? { leadBotId } : {}) }),
    });
    await refresh();
    return result.channel;
  }, [refresh, teamId]);

  const renameChannel = useCallback(async (id: string, name: string) => {
    await api<{ channel: Channel }>(`/api/teams/${teamId}/channels/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    });
    await refresh();
  }, [refresh, teamId]);

  const setChannelLead = useCallback(async (id: string, leadBotId: string | null) => {
    await api<{ channel: Channel }>(`/api/teams/${teamId}/channels/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ leadBotId }),
    });
    const next = await refresh();
    // The composer sends an explicit target, so move it with the override when
    // the operator changes the room they are looking at.
    if (next && id === channelRef.current) {
      const lead = next.channels?.find((channel) => channel.id === id)?.leadBotId;
      setTargetBotId(lead ?? next.team.leadBotId ?? next.members[0]?.id ?? null);
    }
  }, [refresh, teamId]);

  const setChannelArchived = useCallback(async (id: string, archived: boolean) => {
    await api<{ channel: Channel }>(`/api/teams/${teamId}/channels/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived }),
    });
    if (archived && channelRef.current === id) {
      channelRef.current = null;
      setChannelId(null);
    }
    const next = await refresh();
    return next?.channelId ?? null;
  }, [refresh, teamId]);

  const clearTranscript = useCallback(async () => {
    const target = targetRef.current;
    if (!target) return;
    try {
      await api(`/api/bots/${target.id}/messages`, { method: 'DELETE' });
      setMessages([]);
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not clear the transcript');
      throw cause;
    }
  }, [refresh]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = setInterval(() => {
      if (!streamRef.current) void refresh();
    }, 3000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      if (streamRef.current) {
        streamRef.current.abort.abort();
        streamRef.current = null;
      }
    };
  }, [refresh]);

  const handleEvent = useCallback((event: ChatEvent) => {
    const target = targetRef.current;
    if (!target) return;
    switch (event.type) {
      case 'meta':
        setProviderLabel(event.provider);
        break;
      case 'text':
        setMessages((prev) => updateLive(prev, target, activeRef.current ?? '', teamId, (message) => ({ ...message, content: message.content + event.delta })));
        break;
      case 'tool':
        setMessages((prev) => updateLive(prev, target, activeRef.current ?? '', teamId, (message) => ({ ...message, toolCalls: applyToolCall(message.toolCalls, event.call, event.phase) })));
        break;
      case 'tool-output':
        setMessages((prev) => updateLive(prev, target, activeRef.current ?? '', teamId, (message) => {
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
        }));
        break;
      case 'approval':
        setBundle((prev) => prev ? { ...prev, approvals: [event.approval, ...prev.approvals.filter((item) => item.id !== event.approval.id)] } : prev);
        setMessages((prev) => updateLive(prev, target, activeRef.current ?? '', teamId, (message) => ({
          ...message,
          toolCalls: message.toolCalls.map((call) => call.name === event.approval.toolName && call.status === 'running' ? { ...call, status: 'pending_approval', approvalId: event.approval.id } : call),
        })));
        break;
      case 'state':
        setBundle((prev) => prev ? { ...prev, members: prev.members.map((bot) => bot.id === target.id ? { ...bot, status: event.status, activity: event.activity } : bot) } : prev);
        break;
      case 'error':
        setActionError(event.message);
        break;
      default:
        break;
    }
  }, [teamId]);

  const finalize = useCallback(async (runId: string) => {
    if (finalized.current.has(runId)) return;
    finalized.current.add(runId);
    if (streamRef.current?.runId === runId) {
      streamRef.current = null;
    }
    activeRef.current = null;
    setActiveRunId(null);
    setStreaming(false);
    await new Promise((resolve) => setTimeout(resolve, 160));
    await refresh();
  }, [refresh]);

  const attach = useCallback((runId: string, after = 0) => {
    if (streamRef.current?.runId === runId) return;
    streamRef.current?.abort.abort();
    const abort = new AbortController();
    streamRef.current = { runId, abort };
    activeRef.current = runId;
    setActiveRunId(runId);
    setStreaming(true);
    void (async () => {
      try {
        const response = await fetch(`/api/runs/${runId}/events?after=${after}`, {
          signal: abort.signal,
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!response.ok || !response.body) {
          await finalize(runId);
          return;
        }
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
            const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
            if (!data) continue;
            try {
              handleEvent(JSON.parse(data) as ChatEvent);
            } catch {
              // Ignore malformed frames; replay handles the next sequence.
            }
          }
        }
        if (!abort.signal.aborted) await finalize(runId);
      } catch {
        if (!abort.signal.aborted) await finalize(runId);
      }
    })();
  }, [finalize, handleEvent]);

  useEffect(() => {
    if (streamRef.current) return;
    const entry = bundle?.activeRuns.find((item) => item.active);
    if (!entry?.active) return;
    const target = bundle?.members.find((bot) => bot.id === entry.botId);
    if (target) {
      targetRef.current = target;
      setTargetBotId(target.id);
    }
    attach(entry.active.id);
  }, [attach, bundle]);

  const send = useCallback(async (text: string, targetId?: string | null) => {
    const target = bundle?.members.find((bot) => bot.id === (targetId ?? targetBotId))
      ?? bundle?.members.find((bot) => bot.id === bundle.team.leadBotId)
      ?? bundle?.members[0];
    if (!target) {
      setActionError('Add an agent to the team before sending a message');
      return;
    }
    setActionError('');
    try {
      const result = await api<{
        kind?: 'started' | 'queued';
        runId?: string;
        userMessage?: Message;
        queued?: boolean;
        item?: QueuedMessage;
        target?: { id: string; name: string; avatarSeed: string };
      }>(`/api/teams/${teamId}/chat`, {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          targetBotId: target.id,
          ...(channelRef.current ? { channelId: channelRef.current } : {}),
        }),
      });
      const actual = result.target
        ? bundle?.members.find((bot) => bot.id === result.target!.id) ?? target
        : target;
      setTargetBotId(actual.id);
      targetRef.current = actual;
      if ((result.kind === 'queued' || result.queued) && result.item) {
        setBundle((prev) => prev ? { ...prev, queue: [...prev.queue, result.item!] } : prev);
        return;
      }
      if (result.runId && result.userMessage) {
        const userMessage = { ...result.userMessage, authorName: actual.name, authorAvatarSeed: actual.avatarSeed };
        setMessages((prev) => [...prev.filter((message) => message.id !== 'live'), userMessage, liveMessage(actual, result.runId!, teamId)]);
        setStreaming(true);
        attach(result.runId);
        return;
      }
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not send the team message');
      await refresh();
    }
  }, [attach, bundle, refresh, targetBotId, teamId]);

  const stop = useCallback(async () => {
    const runId = activeRef.current;
    if (!runId) return;
    try {
      await api(`/api/runs/${runId}/cancel`, { method: 'POST', body: '{}' });
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not stop the team run');
    } finally {
      await finalize(runId);
    }
  }, [finalize]);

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
            setActionError(event.message);
          }
        }
      }
    },
    [updateApprovalCall],
  );

  const resolveApproval = useCallback(async (id: string, approved: boolean) => {
    try {
      const approval = bundle?.approvals.find((item) => item.id === id);
      if (approved && approval?.toolName === 'run_command') {
        await streamApproval(id);
      } else {
        await api(`/api/approvals/${id}`, { method: 'POST', body: JSON.stringify({ approved }) });
      }
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not resolve the approval');
    }
  }, [bundle, refresh, streamApproval]);

  const addTask = useCallback(async (title: string) => {
    try {
      await api(`/api/teams/${teamId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({ title, detail: '', status: 'pending', priority: 'normal' }),
      });
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not add the task');
    }
  }, [refresh, teamId]);

  const setTaskStatus = useCallback(async (id: string, status: TaskStatus) => {
    try {
      await api(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not update the task');
    }
  }, [refresh]);

  const removeQueued = useCallback(async (id: string) => {
    const item = bundle?.queue.find((entry) => entry.id === id);
    if (!item) return;
    try {
      await api(`/api/bots/${item.botId}/queue?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not remove the queued message');
    }
  }, [bundle, refresh]);

  const clearQueue = useCallback(async () => {
    const botIds = [...new Set((bundle?.queue ?? []).map((item) => item.botId))];
    try {
      for (const botId of botIds) {
        await api(`/api/bots/${botId}/queue?teamId=${encodeURIComponent(teamId)}`, { method: 'DELETE' });
      }
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not clear the team queue');
    }
  }, [bundle, refresh, teamId]);

  const setQueuePaused = useCallback(async (paused: boolean) => {
    const target = targetBot;
    if (!target) return;
    try {
      await api(`/api/bots/${target.id}/queue`, {
        method: 'PATCH',
        body: JSON.stringify({ paused }),
      });
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not update the queue');
    }
  }, [refresh, targetBot]);

  return {
    team: bundle?.team ?? null,
    members: bundle?.members ?? [],
    tasks: bundle?.tasks ?? [],
    runs: bundle?.runs ?? [],
    approvals: bundle?.approvals ?? [],
    messages,
    queue: bundle?.queue ?? [],
    channels: bundle?.channels ?? [],
    archivedChannels: bundle?.archivedChannels ?? [],
    channelId,
    queuePaused: targetBot ? bundle?.queuePaused?.[targetBot.id] ?? false : false,
    activeRuns: bundle?.activeRuns ?? [],
    targetBot,
    targetBotId,
    setTargetBotId,
    providerLabel,
    streaming,
    activeRunId,
    error: actionError || loadError,
    loading,
    send,
    stop,
    switchChannel,
    createChannel,
    renameChannel,
    setChannelLead,
    setChannelArchived,
    clearTranscript,
    resolveApproval,
    addTask,
    setTaskStatus,
    removeQueued,
    clearQueue,
    setQueuePaused,
    refresh,
  };
}
