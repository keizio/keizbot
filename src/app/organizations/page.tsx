'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Building2, Plus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { api } from '@/lib/client/api';
import type { Organization, Team } from '@/lib/types';
import { cn } from '@/lib/utils';

export default function OrganizationsPage() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeId, setActiveId] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    const [orgResult, teamResult] = await Promise.all([
      api<{ organizations: Organization[]; activeId: string }>('/api/organizations'),
      api<{ teams: Team[] }>('/api/teams'),
    ]);
    setOrganizations(orgResult.organizations);
    setActiveId(orgResult.activeId);
    setTeams(teamResult.teams);
  };

  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/organizations', { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
      setName('');
      window.location.href = '/';
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create organization');
    } finally {
      setBusy(false);
    }
  };

  const switchTo = async (id: string) => {
    if (id === activeId) return;
    await api('/api/organizations', { method: 'PATCH', body: JSON.stringify({ activeId: id }) });
    setActiveId(id);
    window.location.href = '/';
  };

  return (
    <AppShell title="Organizations" subtitle="Separate local workspaces for teams and agents">
      <div className="mx-auto w-full max-w-[880px] space-y-5">
        <div className="panel p-4">
          <div className="mb-2 flex items-center gap-2">
            <Building2 size={14} className="text-accent" />
            <h2 className="text-[13px] font-medium text-fog">New organization</h2>
          </div>
          <div className="flex gap-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') void create(); }}
              className="input"
              placeholder="Studio, research lab, client workspace…"
            />
            <button type="button" onClick={() => void create()} disabled={busy || !name.trim()} className="btn btn-primary h-8 shrink-0">
              <Plus size={12} /> Create
            </button>
          </div>
          {error && <p className="mt-2 text-[11px] text-danger">{error}</p>}
        </div>

        <div className="space-y-2">
          {organizations.map((org) => {
            const active = org.id === activeId;
            return (
              <div
                key={org.id}
                className={cn(
                  'flex items-center gap-3 rounded-md border p-3 transition',
                  active ? 'border-accent/30 bg-accent/[0.045]' : 'border-line-soft bg-ink-850',
                )}
              >
                <div className="flex size-9 items-center justify-center rounded-md border border-line bg-ink-950">
                  <Building2 size={15} className={active ? 'text-accent' : 'text-muted'} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-[13px] font-medium text-fog">{org.name}</p>
                    {active && <span className="chip chip-accent h-[18px] text-[11px]">active</span>}
                  </div>
                  <p className="text-[11px] text-dim">
                    {active ? `${teams.length} team${teams.length === 1 ? '' : 's'} · local workspace` : 'Select to open its teams and agents'}
                  </p>
                </div>
                {active ? (
                  <Link href="/teams" className="btn btn-ghost h-7 px-2 text-[11px]">
                    Teams <ArrowUpRight size={11} />
                  </Link>
                ) : (
                  <button type="button" onClick={() => void switchTo(org.id)} className="btn btn-soft h-7 px-2 text-[11px]">
                    Open
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <p className="text-[11px] leading-relaxed text-dim">
          Organizations are local data partitions, not separate user accounts. Each has its own teams, agents, tasks and workspace roots.
        </p>
      </div>
    </AppShell>
  );
}
