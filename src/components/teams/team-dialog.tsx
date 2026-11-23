'use client';

import { useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { BotAvatar, newAvatarSeed } from '@/lib/avatar';
import { api } from '@/lib/client/api';
import type { Bot, Team, TeamWorkspaceMode } from '@/lib/types';
import { cn } from '@/lib/utils';

export function TeamDialog({
  open,
  onClose,
  team,
  members,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  team?: Team | null;
  members: Bot[];
  onSaved: (team: Team) => void;
}) {
  const [name, setName] = useState(team?.name ?? '');
  const [description, setDescription] = useState(team?.description ?? '');
  const [avatarSeed, setAvatarSeed] = useState(team?.avatarSeed ?? newAvatarSeed('team'));
  const [leadBotId, setLeadBotId] = useState(team?.leadBotId ?? '');
  const [workspaceMode, setWorkspaceMode] = useState<TeamWorkspaceMode>(team?.workspaceMode ?? 'per_agent');
  const [memberIds, setMemberIds] = useState<string[]>(team ? members.filter((bot) => bot.teamId === team.id).map((bot) => bot.id) : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(team?.name ?? '');
    setDescription(team?.description ?? '');
    setAvatarSeed(team?.avatarSeed ?? newAvatarSeed('team'));
    setLeadBotId(team?.leadBotId ?? '');
    setWorkspaceMode(team?.workspaceMode ?? 'per_agent');
    setMemberIds(team ? members.filter((bot) => bot.teamId === team.id).map((bot) => bot.id) : []);
    setError('');
  }, [
    open,
    team?.id,
    team?.name,
    team?.description,
    team?.avatarSeed,
    team?.leadBotId,
    team?.workspaceMode,
    members,
  ]);

  const toggleMember = (id: string) => {
    const next = memberIds.includes(id)
      ? memberIds.filter((item) => item !== id)
      : [...memberIds, id];
    setMemberIds(next);
    if (leadBotId && !next.includes(leadBotId)) setLeadBotId(next[0] ?? '');
  };

  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        avatarSeed,
        leadBotId: memberIds.includes(leadBotId) ? leadBotId : memberIds[0] ?? null,
        workspaceMode,
        memberIds,
      };
      const result = team
        ? await api<{ team: Team }>(`/api/teams/${team.id}`, { method: 'PATCH', body: JSON.stringify(payload) })
        : await api<{ team: Team }>('/api/teams', { method: 'POST', body: JSON.stringify(payload) });
      onSaved(result.team);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the team');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={team ? 'Edit team' : 'New team'}
      description="Group agents, choose a lead and decide whether files are shared."
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-ghost h-8" disabled={busy}>
            Cancel
          </button>
          <button type="button" onClick={() => void save()} disabled={busy || !name.trim()} className="btn btn-primary h-8">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Users size={12} />}
            {team ? 'Save team' : 'Create team'}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-3 rounded-md border border-line-soft bg-ink-950 p-3">
          <BotAvatar seed={avatarSeed} size={52} className="rounded-[14px]" />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-medium text-fog">Team avatar</p>
            <p className="mt-0.5 truncate font-mono text-[11px] text-dim">{avatarSeed}</p>
            <button
              type="button"
              onClick={() => setAvatarSeed(newAvatarSeed(name || 'team'))}
              className="btn btn-ghost mt-1.5 h-7 px-2 text-[11px]"
            >
              Generate another
            </button>
          </div>
        </div>
        <label className="block">
          <span className="label">Name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} className="input" placeholder="Product crew" />
        </label>
        <label className="block">
          <span className="label">Description</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="textarea min-h-[64px]"
            placeholder="What this team owns."
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Lead</span>
            <select value={leadBotId} onChange={(event) => setLeadBotId(event.target.value)} className="select">
              <option value="">No lead</option>
              {members.filter((bot) => memberIds.includes(bot.id)).map((bot) => (
                <option key={bot.id} value={bot.id}>{bot.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Workspace</span>
            <select
              value={workspaceMode}
              onChange={(event) => setWorkspaceMode(event.target.value as TeamWorkspaceMode)}
              className="select"
            >
              <option value="per_agent">Per agent</option>
              <option value="shared">Shared team workspace</option>
            </select>
          </label>
        </div>
        <div>
          <p className="label">Members</p>
          <div className="max-h-[220px] space-y-1 overflow-y-auto rounded-md border border-line-soft p-1.5">
            {members.map((bot) => (
              <label key={bot.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1.5 hover:bg-ink-800">
                <input
                  type="checkbox"
                  checked={memberIds.includes(bot.id)}
                  onChange={() => toggleMember(bot.id)}
                  className="size-3 accent-accent"
                />
                <BotAvatar seed={bot.avatarSeed} size={20} className="rounded-[5px]" />
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{bot.name}</span>
                <span className="truncate text-[11px] text-dim">{bot.role.split('.')[0]}</span>
              </label>
            ))}
          </div>
        </div>
        {workspaceMode === 'shared' && (
          <p className="rounded-md border border-warn/20 bg-warn/[0.05] px-2.5 py-2 text-[11px] leading-relaxed text-warn">
            The team gets a separate shared workspace. Existing per-agent files stay where they are.
          </p>
        )}
        {error && <p className="text-[11px] text-danger">{error}</p>}
      </div>
    </Modal>
  );
}
