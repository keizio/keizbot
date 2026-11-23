'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  LayoutGrid,
  ListTodo,
  LogOut,
  Plus,
  Search,
  Settings,
  Sparkles,
  Users,
} from 'lucide-react';
import type { Bot, Channel, Organization, Team } from '@/lib/types';
import { api, isUnauthorized } from '@/lib/client/api';
import { BotAvatar } from '@/lib/avatar';
import { cn } from '@/lib/utils';
import { StatusDot } from '@/components/status-pill';
import { RunsIndicator } from '@/components/runs-indicator';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { copyText, useContextMenu } from '@/components/ui/context-menu';
import { agentContextItems } from '@/lib/context-menus';

export function KeizMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className="text-fog">
      <path
        d="M16 2.5 28 9v13.5L16 29 4 22.5V9L16 2.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        fill="currentColor" fillOpacity={0.04}
      />
      <circle cx="16" cy="15.5" r="6" stroke="#007cf7" strokeWidth="1.6" />
      <circle cx="16" cy="15.5" r="2.2" fill="#007cf7" />
    </svg>
  );
}

interface ShellProps {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  back?: string;
  flush?: boolean;
}

function SidebarGroup({
  label,
  bots,
  pathname,
  onMenu,
}: {
  label: string;
  bots: Bot[];
  pathname: string;
  onMenu: (event: React.MouseEvent, bot: Bot) => void;
}) {
  if (bots.length === 0) return null;
  return (
    <div className="mb-2">
      <div className="flex items-center justify-between px-2 py-1">
        <span className="text-[11px] font-medium text-dim">{label}</span>
        <span className="text-[11px] text-dim">{bots.length}</span>
      </div>
      {bots.map((bot) => (
        <Link
          key={bot.id}
          href={`/bots/${bot.id}`}
          onContextMenu={(event) => onMenu(event, bot)}
          className={cn(
            'group mb-0.5 flex items-center gap-2 rounded-md px-2 py-[5px] transition',
            pathname === `/bots/${bot.id}`
              ? 'bg-ink-750'
              : 'hover:bg-ink-800',
          )}
        >
          <BotAvatar seed={bot.avatarSeed} size={24} className="shrink-0 rounded-[6px]" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[12.5px] text-ink-soft">{bot.name}</span>
              <StatusDot status={bot.status} />
            </div>
            <p className="truncate text-[11px] text-dim">
              {bot.role.split('.')[0]}
            </p>
          </div>
          {pathname === `/bots/${bot.id}` && <ChevronRight size={11} className="text-dim" />}
        </Link>
      ))}
    </div>
  );
}

export function AppShell({ children, title, subtitle, actions, back, flush }: ShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [bots, setBots] = useState<Bot[]>([]);
  const [user, setUser] = useState<{ displayName: string; accountId: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Bot | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeOrg, setActiveOrg] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [expandedTeams, setExpandedTeams] = useState<Set<string>>(new Set());
  const [teamChannels, setTeamChannels] = useState<
    Record<string, { channels: Channel[]; loading: boolean; error: string }>
  >({});
  const [activeTeamChannel, setActiveTeamChannel] = useState<{
    teamId: string;
    channelId: string | null;
  } | null>(null);
  const contextMenu = useContextMenu();

  const load = useCallback(async () => {
    try {
      const [session, crew, orgs, teamResult] = await Promise.all([
        api<{ authenticated: boolean; user: { displayName: string; accountId: string } | null }>(
          '/api/auth/session',
        ),
        api<{ bots: Bot[] }>('/api/bots'),
        api<{ organizations: Organization[]; activeId: string }>('/api/organizations'),
        api<{ teams: Team[] }>('/api/teams'),
      ]);
      if (!session.authenticated) {
        router.replace('/login');
        return;
      }
      setUser(session.user);
      setBots(crew.bots);
      setOrganizations(orgs.organizations);
      setActiveOrg(orgs.activeId);
      setTeams(teamResult.teams);
      setReady(true);
    } catch (error) {
      if (isUnauthorized(error)) router.replace('/login');
      else setReady(true);
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load, pathname]);

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener('keizbot:teams-changed', refresh);
    return () => window.removeEventListener('keizbot:teams-changed', refresh);
  }, [load]);

  const loadTeamChannels = useCallback(async (teamId: string) => {
    setTeamChannels((prev) => ({
      ...prev,
      [teamId]: { channels: prev[teamId]?.channels ?? [], loading: true, error: '' },
    }));
    try {
      const result = await api<{ channels: Channel[] }>(`/api/teams/${teamId}/channels`);
      setTeamChannels((prev) => ({
        ...prev,
        [teamId]: { channels: result.channels, loading: false, error: '' },
      }));
    } catch (cause) {
      setTeamChannels((prev) => ({
        ...prev,
        [teamId]: {
          channels: prev[teamId]?.channels ?? [],
          loading: false,
          error: cause instanceof Error ? cause.message : 'Could not load channels',
        },
      }));
    }
  }, []);

  const toggleTeam = (teamId: string) => {
    const expands = !expandedTeams.has(teamId);
    setExpandedTeams((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
    if (expands) void loadTeamChannels(teamId);
  };

  // Keep a channel's dot current while its team is open, and pick up a new
  // channel created from the team page.
  useEffect(() => {
    if (expandedTeams.size === 0) return;
    const timer = setInterval(() => {
      for (const teamId of expandedTeams) void loadTeamChannels(teamId);
    }, 15_000);
    return () => clearInterval(timer);
  }, [expandedTeams, loadTeamChannels]);

  useEffect(() => {
    const syncFromUrl = () => {
      const match = /^\/teams\/([^/]+)/.exec(window.location.pathname);
      if (!match) {
        setActiveTeamChannel(null);
        return;
      }
      setActiveTeamChannel({
        teamId: match[1],
        channelId: new URLSearchParams(window.location.search).get('channel'),
      });
    };
    syncFromUrl();
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ teamId?: string; channelId?: string | null }>).detail;
      if (detail?.teamId) {
        setActiveTeamChannel({ teamId: detail.teamId, channelId: detail.channelId ?? null });
      }
    };
    window.addEventListener('keizbot:channel-changed', onChange);
    window.addEventListener('popstate', syncFromUrl);
    return () => {
      window.removeEventListener('keizbot:channel-changed', onChange);
      window.removeEventListener('popstate', syncFromUrl);
    };
  }, [pathname]);

  const switchOrganization = async (id: string) => {
    if (!id || id === activeOrg) return;
    await api('/api/organizations', { method: 'PATCH', body: JSON.stringify({ activeId: id }) });
    setActiveOrg(id);
    router.push('/');
    await load();
  };

  const signOut = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
  };

  const openBotMenu = (event: React.MouseEvent, bot: Bot) => {
    contextMenu.open(
      event,
      agentContextItems(bot, {
        onOpen: () => router.push(`/bots/${bot.id}`),
        onEdit: () => router.push(`/bots/new?edit=${bot.id}`),
        onDelete: () => { setDeleteError(''); setPendingDelete(bot); },
      }),
    );
  };

  const removeBot = async () => {
    const bot = pendingDelete;
    if (!bot) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/api/bots/${bot.id}`, { method: 'DELETE' });
      if (pathname === `/bots/${bot.id}`) router.push('/');
      setPendingDelete(null);
      await load();
      router.refresh();
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Could not delete this agent');
    } finally {
      setDeleting(false);
    }
  };

  const filtered = query.trim()
    ? bots.filter((bot) =>
        `${bot.name} ${bot.role}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : bots;
  const waiting = filtered.filter((bot) => bot.status === 'waiting_approval');
  const working = filtered.filter((bot) => bot.status === 'running');
  const rest = filtered.filter(
    (bot) => bot.status !== 'waiting_approval' && bot.status !== 'running',
  );

  const nav = [
    { href: '/', label: 'Agents', icon: LayoutGrid, match: (path: string) => path === '/' },
    { href: '/teams', label: 'Teams', icon: Users, match: (path: string) => path.startsWith('/teams') },
    { href: '/skills', label: 'Skills', icon: Sparkles, match: (path: string) => path.startsWith('/skills') },
    { href: '/tasks', label: 'Tasks', icon: ListTodo, match: (path: string) => path.startsWith('/tasks') },
    { href: '/settings', label: 'Settings', icon: Settings, match: (path: string) => path.startsWith('/settings') },
  ];

  return (
    <div className="relative z-10 flex h-screen overflow-hidden bg-ink-900">
      <aside className="hidden w-[280px] shrink-0 flex-col border-r border-line-soft bg-ink-900 xl:flex">
        <div className="flex h-[44px] items-center gap-2 px-3">
          <KeizMark />
          <span className="text-[13.5px] font-semibold tracking-[-0.02em] text-fog">keizbot</span>
          <span className="ml-auto font-mono text-[11px] text-dim">0.1</span>
        </div>

        <div className="px-2 pb-2">
          <div className="flex items-center gap-1">
            <select
              value={activeOrg}
              onChange={(event) => void switchOrganization(event.target.value)}
              className="select h-7 text-[11px] text-muted"
              aria-label="Organization"
            >
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>{org.name}</option>
              ))}
            </select>
            <Link
              href="/organizations"
              className="flex size-7 shrink-0 items-center justify-center rounded text-dim transition hover:bg-ink-800 hover:text-fog"
              title="Organizations"
            >
              <Building2 size={12} />
            </Link>
          </div>
        </div>

        <div className="px-2">
          {nav.map((item) => {
            const active = item.match(pathname);
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href} className={cn('nav-item', active && 'active')}>
                <Icon size={14} strokeWidth={1.8} />
                {item.label}
                {item.href === '/tasks' && (
                  <span className="ml-auto text-[11px] text-dim">board</span>
                )}
              </Link>
            );
          })}
        </div>

        <div className="mx-2 mt-2 border-t border-line-soft" />
        <div className="mt-2 px-2">
          <div className="mb-1 flex items-center justify-between px-1">
            <span className="text-[11px] font-medium text-dim">Teams</span>
            <Link
              href="/teams?new=1"
              onClick={() => window.dispatchEvent(new Event('keizbot:new-team'))}
              className="text-[11px] text-dim hover:text-fog"
              title="New team"
            >
              +
            </Link>
          </div>
          {teams.map((team) => {
            const expanded = expandedTeams.has(team.id);
            const entry = teamChannels[team.id];
            const channels = entry?.channels ?? [];
            const unread = channels.reduce((sum, channel) => sum + (channel.unread ?? 0), 0);
            const teamActive = pathname === `/teams/${team.id}`;
            return (
              <div key={team.id} className="mb-0.5">
                <div
                  className={cn(
                    'flex items-center rounded-md transition',
                    teamActive ? 'bg-ink-750' : 'hover:bg-ink-800',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => toggleTeam(team.id)}
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Collapse' : 'Expand'} channels for ${team.name}`}
                    title={expanded ? 'Hide channels' : 'Show channels'}
                    className="ml-0.5 flex size-5 shrink-0 items-center justify-center rounded text-dim transition hover:text-fog"
                  >
                    <ChevronRight
                      size={11}
                      className={cn('transition-transform', expanded && 'rotate-90')}
                    />
                  </button>
                  <Link
                    href={`/teams/${team.id}`}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1"
                  >
                    <BotAvatar seed={team.avatarSeed} size={20} className="shrink-0 rounded-[5px]" />
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-soft">{team.name}</span>
                    {unread > 0 && (
                      <>
                        <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
                        <span className="sr-only">{unread} unread</span>
                      </>
                    )}
                    <span className="text-[11px] text-dim">{team.memberCount ?? 0}</span>
                  </Link>
                </div>
                {expanded && (
                  <div className="mb-1 ml-[26px] border-l border-line-soft pl-1.5">
                    {!entry && (
                      <div className="my-1 h-5 w-28 rounded shimmer" aria-hidden />
                    )}
                    {entry?.error && (
                      <p className="px-1 py-1 text-[11px] text-danger">{entry.error}</p>
                    )}
                    {channels.map((channel) => {
                      const active =
                        activeTeamChannel?.teamId === team.id
                        && activeTeamChannel.channelId === channel.id;
                      const channelUnread = channel.unread ?? 0;
                      return (
                        <Link
                          key={channel.id}
                          href={`/teams/${team.id}?channel=${channel.id}`}
                          onClick={() =>
                            window.dispatchEvent(
                              new CustomEvent('keizbot:channel-changed', {
                                detail: { teamId: team.id, channelId: channel.id },
                              }),
                            )
                          }
                          aria-current={active ? 'page' : undefined}
                          aria-label={`#${channel.name}${channelUnread > 0 ? `, ${channelUnread} unread` : ''}`}
                          className={cn(
                            'flex items-center gap-1 rounded px-1.5 py-[3px] text-[11px] transition',
                            active
                              ? 'bg-ink-800 text-fog'
                              : 'text-muted hover:bg-ink-800 hover:text-fog',
                          )}
                        >
                          <span className="text-dim" aria-hidden>#</span>
                          <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                          {channelUnread > 0 && (
                            <>
                              <span className="size-1 shrink-0 rounded-full bg-accent" aria-hidden />
                              <span className="sr-only">unread</span>
                            </>
                          )}
                        </Link>
                      );
                    })}
                    {entry && !entry.loading && channels.length === 0 && (
                      <p className="px-1 py-1 text-[11px] text-dim">No active channels</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 px-2 pt-2">
          <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line-soft bg-ink-850 px-2 text-dim">
            <Search size={12} className="shrink-0" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search agents"
              className="min-w-0 flex-1 bg-transparent text-[11.5px] text-fog outline-none placeholder:text-dim"
            />
          </label>
          <Link
            href="/bots/new"
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-ink-800 hover:text-fog"
            title="Create an agent"
          >
            <Plus size={14} />
          </Link>
        </div>
        {query.trim().length >= 2 && (
          <Link
            href={`/search?q=${encodeURIComponent(query.trim())}`}
            className="mx-2 mt-1 flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-muted transition hover:bg-ink-800 hover:text-fog"
          >
            <Search size={10} />
            <span className="min-w-0 flex-1 truncate">
              Search messages for “{query.trim()}”
            </span>
          </Link>
        )}

        <div className="scroll-area mt-2 flex-1 px-2 pb-2">
          {!ready && (
            <div className="space-y-1 px-1">
              {[0, 1, 2, 3].map((index) => (
                <div key={index} className="h-[34px] rounded-md shimmer" />
              ))}
            </div>
          )}
          <SidebarGroup label="Waiting" bots={waiting} pathname={pathname} onMenu={openBotMenu} />
          <SidebarGroup label="Working" bots={working} pathname={pathname} onMenu={openBotMenu} />
          <SidebarGroup label="Agents" bots={rest} pathname={pathname} onMenu={openBotMenu} />
          {ready && bots.length === 0 && (
            <Link
              href="/bots/new"
              className="mx-1 mt-1 flex flex-col items-start gap-1 rounded-md border border-dashed border-line px-2.5 py-3 text-[12px] text-muted transition hover:border-line-strong hover:text-fog"
            >
              <span className="flex items-center gap-1.5 text-fog">
                <Plus size={12} /> Create an agent
              </span>
              <span className="text-[11px] leading-snug text-dim">
                Give it a role, skills and a workspace.
              </span>
            </Link>
          )}
        </div>

        <div className="border-t border-line-soft p-2">
          <div
            className="flex items-center gap-2 rounded-md px-1 py-1"
            onContextMenu={(event) =>
              contextMenu.open(event, [
                { type: 'item', label: 'Copy display name', onSelect: () => void copyText(user?.displayName ?? '') },
                { type: 'item', label: 'Copy account ID', onSelect: () => void copyText(user?.accountId ?? '') },
                { type: 'separator' },
                { type: 'item', label: 'Sign out', danger: true, onSelect: () => void signOut() },
              ])
            }
          >
            <div className="flex size-6 items-center justify-center rounded-full border border-line bg-ink-800 text-[11px] font-medium text-fog">
              {(user?.displayName ?? 'L').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11.5px] text-fog">{user?.displayName ?? 'Local operator'}</p>
              <p className="truncate font-mono text-[11px] text-dim">{user?.accountId ?? 'local'}</p>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="flex size-6 items-center justify-center rounded text-dim transition hover:bg-ink-800 hover:text-danger"
              title="Sign out"
            >
              <LogOut size={12} />
            </button>
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col bg-ink-900">
        <header className="flex h-[44px] shrink-0 items-center gap-2.5 border-b border-line-soft bg-ink-900 px-3">
          {back && (
            <Link
              href={back}
              className="flex size-7 items-center justify-center rounded-md border border-line-soft text-muted transition hover:border-line hover:bg-ink-800 hover:text-fog"
            >
              <ArrowLeft size={14} />
            </Link>
          )}
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            {title && (
              <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-fog">
                {title}
              </h1>
            )}
            {subtitle && <p className="hidden truncate text-[11.5px] text-dim sm:block">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="hidden items-center gap-1.5 whitespace-nowrap rounded border border-line-soft px-1.5 py-0.5 font-mono text-[11px] text-dim xl:flex">
              <span className="size-1.5 rounded-full bg-ok" />
              local
            </span>
            <RunsIndicator />
            {actions}
          </div>
        </header>

        <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line-soft px-2 py-1 xl:hidden">
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded px-2 py-1 text-[11.5px]',
                  item.match(pathname) ? 'bg-ink-800 text-fog' : 'text-muted',
                )}
              >
                <Icon size={12} />
                {item.label}
              </Link>
            );
          })}
          <Link
            href="/organizations"
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded px-2 py-1 text-[11.5px]',
              pathname.startsWith('/organizations') ? 'bg-ink-800 text-fog' : 'text-muted',
            )}
            title="Organizations"
          >
            <Building2 size={12} />
            <span className="hidden sm:inline">Orgs</span>
          </Link>
          <span className="mx-1 h-3.5 w-px shrink-0 bg-line" />
          {bots.slice(0, 5).map((bot) => (
            <Link
              key={bot.id}
              href={`/bots/${bot.id}`}
              onContextMenu={(event) => openBotMenu(event, bot)}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded px-1.5 py-1 text-[11.5px]',
                pathname === `/bots/${bot.id}` ? 'bg-ink-800 text-fog' : 'text-muted',
              )}
            >
              <BotAvatar seed={bot.avatarSeed} size={16} className="rounded-[4px]" />
              {bot.name}
            </Link>
          ))}
        </div>

        <div className={cn('min-h-0 flex-1', flush ? 'overflow-hidden' : 'scroll-area')}>
          {flush ? children : <div className="mx-auto w-full max-w-[1500px] px-4 py-4 lg:px-5">{children}</div>}
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this agent?"
        message={
          pendingDelete
            ? `${pendingDelete.name}, its personal workspace and direct chat, tasks and approvals will be removed. Shared team history stays. This cannot be undone.${deleteError ? ` ${deleteError}` : ''}`
            : ''
        }
        confirmLabel="Delete agent"
        busy={deleting}
        onClose={() => { setPendingDelete(null); setDeleteError(''); }}
        onConfirm={() => void removeBot()}
      />
    </div>
  );
}
