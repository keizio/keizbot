'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  FolderTree,
  ListChecks,
  MessageSquare,
  Pause,
  Play,
  Settings2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { ChannelStrip } from '@/components/chat/channel-strip';
import { ChannelDialog } from '@/components/chat/channel-dialog';
import { ChatPanel } from '@/components/chat/chat-panel';
import { FilePanel } from '@/components/file-panel';
import { TaskPanel } from '@/components/task-panel';
import { TeamDialog } from '@/components/teams/team-dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { autonomyLabel } from '@/components/autonomy-control';
import { BotAvatar } from '@/lib/avatar';
import { api } from '@/lib/client/api';
import { useTeamWorkspace } from '@/lib/client/use-team';
import type { Bot, Channel, Run, Team } from '@/lib/types';
import { cn, formatRelative } from '@/lib/utils';

type Tab = 'chat' | 'tasks' | 'files' | 'members' | 'activity';

const TABS: Array<{ id: Tab; label: string; icon: typeof MessageSquare }> = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'files', label: 'Files', icon: FolderTree },
  { id: 'members', label: 'Members', icon: Users },
  { id: 'activity', label: 'Activity', icon: Activity },
];

function TeamPageContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const teamId = params.id;
  const initialChannelId = searchParams.get('channel');
  const team = useTeamWorkspace(teamId, initialChannelId);
  const [tab, setTab] = useState<Tab>('chat');
  const [allBots, setAllBots] = useState<Bot[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [fileBotId, setFileBotId] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [channelDialog, setChannelDialog] = useState<{ mode: 'create' | 'rename'; channel?: Channel } | null>(null);
  const [channelDialogError, setChannelDialogError] = useState('');
  const [channelBusy, setChannelBusy] = useState(false);
  const [channelError, setChannelError] = useState('');

  const setChannelUrl = useCallback((id: string | null) => {
    const next = new URLSearchParams(window.location.search);
    if (id) next.set('channel', id);
    else next.delete('channel');
    const query = next.toString();
    router.replace(`/teams/${teamId}${query ? `?${query}` : ''}`, { scroll: false });
    window.dispatchEvent(
      new CustomEvent('keizbot:channel-changed', { detail: { teamId, channelId: id } }),
    );
  }, [router, teamId]);

  const openChannel = async (id: string) => {
    const next = await team.switchChannel(id);
    setChannelUrl(next?.channelId ?? id);
  };

  const runChannelAction = async (action: () => Promise<void>) => {
    setChannelError('');
    try {
      await action();
    } catch (cause) {
      setChannelError(cause instanceof Error ? cause.message : 'Could not update the channel');
    }
  };

  const submitChannel = async (name: string) => {
    if (!channelDialog) return;
    setChannelBusy(true);
    setChannelDialogError('');
    try {
      if (channelDialog.mode === 'create') {
        const created = await team.createChannel(name);
        setChannelDialog(null);
        const next = await team.switchChannel(created.id);
        setChannelUrl(next?.channelId ?? created.id);
      } else if (channelDialog.channel) {
        await team.renameChannel(channelDialog.channel.id, name);
        setChannelDialog(null);
      }
    } catch (cause) {
      setChannelDialogError(cause instanceof Error ? cause.message : 'Could not save the channel');
    } finally {
      setChannelBusy(false);
    }
  };

  const archiveChannel = (channel: Channel) => {
    void runChannelAction(async () => {
      const wasOpen = team.channelId === channel.id;
      const nextChannelId = await team.setChannelArchived(channel.id, true);
      if (wasOpen) setChannelUrl(nextChannelId);
    });
  };

  const restoreChannel = (channel: Channel) => {
    void runChannelAction(async () => {
      await team.setChannelArchived(channel.id, false);
    });
  };

  // The sidebar and browser history can change `?channel=` without remounting
  // this page; follow the URL so the visible room always matches the address.
  useEffect(() => {
    const requested = searchParams.get('channel');
    if (!requested || requested === team.channelId) return;
    void (async () => {
      const next = await team.switchChannel(requested);
      if (next?.channelId && next.channelId !== requested) setChannelUrl(next.channelId);
    })();
  }, [searchParams, team.channelId, team.switchChannel, setChannelUrl]);

  const loadBots = useCallback(async () => {
    try {
      const result = await api<{ bots: Bot[] }>('/api/bots');
      setAllBots(result.bots);
    } catch {
      // The team bundle still renders if the roster refresh fails.
    }
  }, []);

  useEffect(() => {
    void loadBots();
  }, [loadBots]);

  const lead = team.members.find(
    (bot) => bot.id === team.channels.find((channel) => channel.id === team.channelId)?.leadBotId,
  ) ?? team.members.find((bot) => bot.id === team.team?.leadBotId) ?? team.members[0];
  const fileBot = team.members.find((bot) => bot.id === fileBotId) ?? lead;
  const meeting = team.team;
  const activeCount = team.activeRuns.filter((entry) => entry.active).length;
  const targetActive = team.targetBot
    ? team.activeRuns.find((entry) => entry.botId === team.targetBot!.id)?.active
    : null;

  const runs = useMemo(() => [...team.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [team.runs]);

  const removeTeam = async () => {
    if (!meeting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/api/teams/${meeting.id}`, { method: 'DELETE' });
      window.location.href = '/teams';
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Could not delete the team');
    } finally {
      setDeleting(false);
    }
  };

  if (team.loading) {
    return (
      <AppShell back="/teams" title="Team" subtitle="Loading team">
        <div className="panel h-40 shimmer opacity-40" />
      </AppShell>
    );
  }

  if (!meeting) {
    return (
      <AppShell back="/teams" title="Team not found" subtitle="This team may have been deleted">
        <div className="panel flex items-center gap-3 p-5">
          <p className="text-[12px] text-dim">{team.error || 'Open the team list to choose another team.'}</p>
          <Link href="/teams" className="btn btn-soft ml-auto h-8">Back to teams</Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      back="/teams"
      title={meeting.name}
      subtitle={meeting.description || `${team.members.length} agents · ${meeting.workspaceMode === 'shared' ? 'shared workspace' : 'per-agent workspaces'}`}
      actions={
        <>
          <button type="button" onClick={() => setEditOpen(true)} className="btn btn-ghost h-7 px-2" title="Team settings">
            <Settings2 size={13} />
          </button>
          <button type="button" onClick={() => setDeleteOpen(true)} className="btn btn-ghost h-7 px-2 text-dim hover:text-danger" title="Delete team">
            <Trash2 size={13} />
          </button>
        </>
      }
      flush
    >
      <div className="flex h-full min-h-0 flex-col">
        {team.error && (
          <div className="shrink-0 border-b border-danger/20 bg-danger/[0.06] px-3 py-1.5 text-[11px] text-danger">
            {team.error}
          </div>
        )}
        <div className="flex shrink-0 items-center gap-2 border-b border-line-soft bg-ink-900 px-3 py-1.5">
          <div className="flex items-center gap-1">
            {TABS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={cn('tab gap-1.5 px-2 text-[11.5px]', tab === item.id && 'active')}
                >
                  <Icon size={11} />
                  {item.label}
                </button>
              );
            })}
          </div>
          <span className="ml-auto hidden items-center gap-2 text-[11px] text-dim sm:flex">
            <span className={cn('size-1.5 rounded-full', activeCount ? 'bg-accent' : 'bg-ink-700')} />
            {activeCount ? `${activeCount} active` : 'idle'}
            <span>· {team.members.length} members</span>
          </span>
        </div>

        <ChannelStrip
          channels={team.channels}
          archivedChannels={team.archivedChannels}
          activeChannelId={team.channelId}
          members={team.members}
          onSwitch={(id) => void openChannel(id)}
          onCreate={() => {
            setChannelDialogError('');
            setChannelDialog({ mode: 'create' });
          }}
          onRename={(channel) => {
            setChannelDialogError('');
            setChannelDialog({ mode: 'rename', channel });
          }}
          onSetLead={(channel, leadBotId) => {
            void runChannelAction(() => team.setChannelLead(channel.id, leadBotId));
          }}
          onArchive={archiveChannel}
          onRestore={restoreChannel}
        />
        {channelError && (
          <div
            role="alert"
            className="flex shrink-0 items-start gap-2 border-b border-danger/20 bg-danger/[0.06] px-3 py-1.5 text-[11px] text-danger"
          >
            <AlertTriangle size={11} className="mt-0.5 shrink-0" />
            <span className="flex-1">{channelError}</span>
            <button
              type="button"
              onClick={() => setChannelError('')}
              aria-label="Dismiss channel error"
              className="text-danger/70 transition hover:text-danger"
            >
              <X size={11} />
            </button>
          </div>
        )}

        {tab === 'chat' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-3 py-1.5 text-[11px] text-dim">
              <span>Route to</span>
              <select
                value={team.targetBotId ?? lead?.id ?? ''}
                onChange={(event) => team.setTargetBotId(event.target.value)}
                className="select h-7 w-[170px] text-[11.5px]"
                style={{ width: 170 }}
                aria-label="Team message target"
              >
                {team.members.map((bot) => (
                  <option key={bot.id} value={bot.id}>
                    {bot.name}{bot.id === lead?.id ? ' · lead' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void team.setQueuePaused(!team.queuePaused)}
                className="flex h-7 items-center gap-1 rounded border border-line-soft px-1.5 text-[11px] text-dim transition hover:border-line hover:text-fog"
                title={team.queuePaused ? 'Resume the queue for this agent' : 'Pause the queue for this agent'}
              >
                {team.queuePaused ? <Play size={10} /> : <Pause size={10} />}
                {team.queuePaused ? 'Resume' : 'Pause'}
              </button>
              {lead && <span className="ml-1 hidden sm:inline">Lead: {lead.name}</span>}
              <span className="ml-auto hidden lg:inline">@mention an agent to route a message</span>
            </div>
            {team.targetBot ? (
              <ChatPanel
                bot={team.targetBot}
                messages={team.messages}
                approvals={team.approvals}
                queue={team.queue}
                queuePaused={team.queuePaused}
                streaming={team.streaming}
                status={
                  targetActive?.status === 'waiting_approval'
                    ? 'waiting_approval'
                    : targetActive
                      ? 'running'
                      : 'idle'
                }
                activity={targetActive ? team.targetBot.activity : 'Ready for a task'}
                providerLabel={team.providerLabel || team.targetBot.provider}
                onSend={(text) => team.send(text)}
                onStop={() => void team.stop()}
                onResolve={team.resolveApproval}
                onRemoveQueued={team.removeQueued}
                onClearQueue={team.clearQueue}
                onClearChat={team.clearTranscript}
                transcriptScope="team"
              />
            ) : (
              <div className="flex flex-1 items-center justify-center text-[12px] text-dim">
                Add an agent to this team to start a channel.
              </div>
            )}
          </div>
        )}

        {tab === 'tasks' && (
          <div className="scroll-area min-h-0 flex-1">
            <TaskPanel tasks={team.tasks} onAdd={team.addTask} onStatus={team.setTaskStatus} />
          </div>
        )}

        {tab === 'files' && (
          <div className="flex min-h-0 flex-1 flex-col">
            {meeting.workspaceMode === 'per_agent' && team.members.length > 0 && (
              <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-3 py-1.5 text-[11px] text-dim">
                <span>Agent workspace</span>
                <select
                  value={fileBot?.id ?? ''}
                  onChange={(event) => setFileBotId(event.target.value)}
                  className="select h-7 w-[180px] text-[11.5px]"
                  style={{ width: 180 }}
                  aria-label="Agent workspace"
                >
                  {team.members.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
                </select>
                <span className="ml-auto">Switch to a shared team workspace in team settings.</span>
              </div>
            )}
            {fileBot ? (
              <FilePanel botId={fileBot.id} />
            ) : (
              <div className="flex flex-1 items-center justify-center text-[12px] text-dim">Add an agent to browse files.</div>
            )}
          </div>
        )}

        {tab === 'members' && (
          <div className="scroll-area min-h-0 flex-1 p-4">
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {team.members.map((bot) => (
                <div key={bot.id} className="panel flex items-center gap-3 p-3">
                  <BotAvatar seed={bot.avatarSeed} size={32} className="rounded-[9px]" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Link href={`/bots/${bot.id}`} className="truncate text-[12.5px] font-medium text-fog hover:underline">
                        {bot.name}
                      </Link>
                      {bot.id === meeting.leadBotId && <span className="chip chip-accent h-[18px] text-[11px]">lead</span>}
                      <span className="chip h-[18px] text-[11px]">{autonomyLabel(bot.autonomy)}</span>
                    </div>
                    <p className="truncate text-[11px] text-dim">{bot.role}</p>
                    <p className="mt-1 text-[11px] text-muted">{bot.activity}</p>
                  </div>
                  <span className={cn('status-dot status-' + bot.status)} />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'activity' && (
          <div className="scroll-area min-h-0 flex-1 p-4">
            <section className="mb-5">
              <div className="mb-2 flex items-center gap-2">
                <h2 className="text-[12.5px] font-medium text-fog">Runs</h2>
                <span className="text-[11px] text-dim">{runs.length}</span>
              </div>
              <div className="border-t border-line-soft">
                {runs.length === 0 ? (
                  <p className="py-3 text-[11.5px] text-dim">No team runs yet.</p>
                ) : runs.map((run: Run) => (
                  <div key={run.id} className="flex items-center gap-2 border-b border-line-soft py-2 text-[11px]">
                    <span className={cn('size-1.5 rounded-full', run.status === 'done' ? 'bg-ok' : run.status === 'failed' ? 'bg-danger' : run.status === 'waiting_approval' ? 'bg-warn' : 'bg-accent')} />
                    <span className="text-muted">{run.status.replace('_', ' ')}</span>
                    <span className="truncate text-dim">{run.summary || run.trigger}</span>
                    <span className="ml-auto shrink-0 text-dim">{formatRelative(run.startedAt)}</span>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <div className="mb-2 flex items-center gap-2">
                <h2 className="text-[12.5px] font-medium text-fog">Approvals</h2>
                <span className="text-[11px] text-dim">{team.approvals.length}</span>
              </div>
              <div className="border-t border-line-soft">
                {team.approvals.length === 0 ? (
                  <p className="py-3 text-[11.5px] text-dim">No pending approvals.</p>
                ) : team.approvals.map((approval) => (
                  <div key={approval.id} className="flex items-center gap-2 border-b border-line-soft py-2 text-[11px]">
                    <span className="chip chip-amber h-[18px] text-[11px]">{team.members.find((bot) => bot.id === approval.botId)?.name ?? 'Agent'}</span>
                    <span className="truncate text-muted">{approval.summary}</span>
                    <span className="ml-auto shrink-0 text-dim">{formatRelative(approval.createdAt)}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>

      <ChannelDialog
        open={Boolean(channelDialog)}
        mode={channelDialog?.mode ?? 'create'}
        initialName={channelDialog?.channel?.name ?? ''}
        busy={channelBusy}
        error={channelDialogError}
        onClose={() => {
          if (channelBusy) return;
          setChannelDialog(null);
          setChannelDialogError('');
        }}
        onSubmit={(name) => void submitChannel(name)}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this team?"
        message={`Team tasks, team messages and the team workspace link will be removed. Agents keep their personal workspaces and become unassigned. This cannot be undone.${deleteError ? ` ${deleteError}` : ''}`}
        confirmLabel="Delete team"
        busy={deleting}
        onClose={() => { setDeleteOpen(false); setDeleteError(''); }}
        onConfirm={() => void removeTeam()}
      />

      <TeamDialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        team={meeting}
        members={allBots}
        onSaved={() => {
          setEditOpen(false);
          void loadBots();
          void team.refresh();
          window.dispatchEvent(new Event('keizbot:teams-changed'));
        }}
      />
    </AppShell>
  );
}

export default function TeamPage() {
  return (
    <Suspense fallback={<div className="p-6 text-[12px] text-muted">Loading team…</div>}>
      <TeamPageContent />
    </Suspense>
  );
}
