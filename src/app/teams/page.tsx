'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowUpRight, Plus, Users } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { TeamDialog } from '@/components/teams/team-dialog';
import { BotAvatar } from '@/lib/avatar';
import { api } from '@/lib/client/api';
import type { Bot, Organization, Team } from '@/lib/types';
import { cn } from '@/lib/utils';

function TeamsPageContent() {
  const searchParams = useSearchParams();
  const [teams, setTeams] = useState<Team[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Team | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [teamResult, botResult, orgResult] = await Promise.all([
        api<{ teams: Team[] }>('/api/teams'),
        api<{ bots: Bot[] }>('/api/bots'),
        api<{ organizations: Organization[]; activeId: string }>('/api/organizations'),
      ]);
      setTeams(teamResult.teams);
      setBots(botResult.bots);
      setOrganization(orgResult.organizations.find((org) => org.id === orgResult.activeId) ?? null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setOpen(true);
      // Clear the trigger without a client navigation, which would remount the
      // page and lose the open dialog state.
      window.history.replaceState(null, '', '/teams');
    }
  }, [searchParams]);

  useEffect(() => {
    const openNew = () => setOpen(true);
    window.addEventListener('keizbot:new-team', openNew);
    return () => window.removeEventListener('keizbot:new-team', openNew);
  }, []);

  useEffect(() => {
    void load();
  }, []);

  const onSaved = (team: Team) => {
    setTeams((prev) => {
      const exists = prev.some((item) => item.id === team.id);
      return exists ? prev.map((item) => (item.id === team.id ? team : item)) : [...prev, team];
    });
    void load();
    window.dispatchEvent(new Event('keizbot:teams-changed'));
  };

  return (
    <AppShell
      title="Teams"
      subtitle={organization ? `${organization.name} · group agents around a shared job` : 'Group agents around a shared job'}
      actions={
        <button type="button" onClick={() => { setEditing(null); setOpen(true); }} className="btn btn-primary h-7">
          <Plus size={12} /> New team
        </button>
      }
    >
      {loading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => <div key={index} className="panel h-[150px] shimmer opacity-50" />)}
        </div>
      ) : teams.length === 0 ? (
        <div className="panel flex items-center gap-4 p-5">
          <BotAvatar seed="team-empty" size={42} className="rounded-[12px]" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-fog">No teams in this organization.</p>
            <p className="text-[11.5px] text-dim">Create a team, then put agents on it.</p>
          </div>
          <button type="button" onClick={() => { setEditing(null); setOpen(true); }} className="btn btn-primary h-8">
            <Plus size={12} /> Create team
          </button>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {teams.map((team) => {
            const members = bots.filter((bot) => bot.teamId === team.id);
            const lead = members.find((bot) => bot.id === team.leadBotId);
            const working = members.filter((bot) => bot.status === 'running' || bot.status === 'waiting_approval').length;
            return (
              <Link
                key={team.id}
                href={`/teams/${team.id}`}
                className="panel group flex min-h-[150px] flex-col p-4 transition hover:border-line"
              >
                <div className="flex items-start gap-3">
                  <BotAvatar seed={team.avatarSeed} size={36} className="rounded-[10px]" />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[13px] font-medium text-fog">{team.name}</h2>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-dim">
                      {team.description || 'No description yet.'}
                    </p>
                  </div>
                  <ArrowUpRight size={13} className="text-dim transition group-hover:text-fog" />
                </div>
                <div className="mt-auto flex items-center gap-2 pt-4 text-[11px] text-dim">
                  <Users size={11} />
                  <span>{members.length} member{members.length === 1 ? '' : 's'}</span>
                  {lead && <span className="truncate">· lead {lead.name}</span>}
                  <span className="ml-auto flex items-center gap-1">
                    <span className={cn('size-1.5 rounded-full', working ? 'bg-accent' : 'bg-ink-700')} />
                    {working ? `${working} active` : 'idle'}
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  <span className="chip h-[18px] text-[11px]">{team.workspaceMode === 'shared' ? 'shared files' : 'agent files'}</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <TeamDialog
        open={open}
        onClose={() => setOpen(false)}
        team={editing}
        members={bots}
        onSaved={onSaved}
      />
    </AppShell>
  );
}

export default function TeamsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-[12px] text-dim">Loading teams…</div>}>
      <TeamsPageContent />
    </Suspense>
  );
}
