'use client';

import { Archive, Hash, MoreHorizontal, Pencil, Plus, RotateCcw, UserCog } from 'lucide-react';
import type { Bot, Channel } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useContextMenu, type ContextMenuItem } from '@/components/ui/context-menu';

export function ChannelStrip({
  channels,
  archivedChannels,
  activeChannelId,
  members,
  onSwitch,
  onCreate,
  onRename,
  onSetLead,
  onArchive,
  onRestore,
}: {
  channels: Channel[];
  archivedChannels: Channel[];
  activeChannelId: string | null;
  members: Bot[];
  onSwitch: (id: string) => void;
  onCreate: () => void;
  onRename: (channel: Channel) => void;
  onSetLead: (channel: Channel, leadBotId: string | null) => void;
  onArchive: (channel: Channel) => void;
  onRestore: (channel: Channel) => void;
}) {
  const contextMenu = useContextMenu();
  const unreadTotal = channels.reduce((sum, channel) => sum + (channel.unread ?? 0), 0);

  const openMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
    items: ContextMenuItem[],
    target: HTMLElement,
  ) => {
    // A keyboard activation reports 0,0; anchor the menu to the button instead.
    if (event.clientX === 0 && event.clientY === 0) {
      const rect = target.getBoundingClientRect();
      contextMenu.openAt(rect.left, rect.bottom + 4, items, target);
      return;
    }
    contextMenu.open(event, items, target);
  };

  const channelItems = (channel: Channel): ContextMenuItem[] => {
    const effectiveLead = members.some((bot) => bot.id === channel.leadBotId)
      ? channel.leadBotId
      : null;
    return [
      { type: 'item', label: 'Rename channel', icon: <Pencil size={11} />, onSelect: () => onRename(channel) },
      {
        type: 'submenu',
        label: 'Lead override',
        icon: <UserCog size={11} />,
        items: [
          {
            type: 'item',
            label: 'Team default',
            checked: !effectiveLead,
            onSelect: () => onSetLead(channel, null),
          },
          ...members.map((bot) => ({
            type: 'item' as const,
            label: bot.name,
            checked: effectiveLead === bot.id,
            onSelect: () => onSetLead(channel, bot.id),
          })),
        ],
      },
      { type: 'separator' },
      {
        type: 'item',
        label: 'Archive channel',
        icon: <Archive size={11} />,
        danger: true,
        disabled: channels.length <= 1,
        onSelect: () => onArchive(channel),
      },
    ];
  };

  const archivedItems = (): ContextMenuItem[] =>
    archivedChannels.length === 0
      ? [{ type: 'label', label: 'Archived channels' }, { type: 'item', label: 'No archived channels', disabled: true, onSelect: () => undefined }]
      : [
          { type: 'label', label: 'Archived channels' },
          ...archivedChannels.map((channel) => ({
            type: 'item' as const,
            label: `Restore #${channel.name}`,
            icon: <RotateCcw size={11} />,
            onSelect: () => onRestore(channel),
          })),
        ];

  return (
    <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line-soft bg-ink-900 px-3 py-1.5">
      <div className="flex min-w-0 items-center gap-0.5" role="group" aria-label="Team channels">
        {channels.map((channel) => {
          const active = channel.id === activeChannelId;
          const unread = channel.unread ?? 0;
          return (
            <div key={channel.id} className="group/channel flex shrink-0 items-center">
              <button
                type="button"
                onClick={() => onSwitch(channel.id)}
                onContextMenu={(event) => openMenu(event, channelItems(channel), event.currentTarget)}
                aria-current={active ? 'page' : undefined}
                aria-label={`#${channel.name}${unread > 0 ? `, ${unread} unread` : ''}`}
                className={cn(
                  'flex h-7 items-center gap-1 rounded px-1.5 text-[11.5px] transition',
                  active ? 'bg-ink-750 font-medium text-fog' : 'text-muted hover:bg-ink-800 hover:text-fog',
                )}
              >
                <Hash size={10} className="shrink-0 text-dim" aria-hidden />
                <span className="max-w-[140px] truncate">{channel.name}</span>
                {unread > 0 && (
                  <>
                    <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
                    <span className="sr-only">unread</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={(event) => openMenu(event, channelItems(channel), event.currentTarget)}
                aria-label={`Options for #${channel.name}`}
                aria-haspopup="menu"
                title={`Options for #${channel.name}`}
                className="ml-0.5 flex size-5 items-center justify-center rounded text-dim opacity-0 transition hover:bg-ink-750 hover:text-fog focus-visible:opacity-100 group-hover/channel:opacity-100"
              >
                <MoreHorizontal size={11} />
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onCreate}
        aria-label="Create channel"
        title="Create channel"
        className="flex size-7 shrink-0 items-center justify-center rounded text-muted transition hover:bg-ink-800 hover:text-fog"
      >
        <Plus size={12} />
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-1 pl-1">
        {unreadTotal > 0 && (
          <span className="hidden items-center gap-1 text-[11px] text-muted sm:flex">
            <span className="size-1.5 rounded-full bg-accent" aria-hidden />
            {unreadTotal} unread
          </span>
        )}
        <button
          type="button"
          onClick={(event) => openMenu(event, archivedItems(), event.currentTarget)}
          aria-label={`Archived channels${archivedChannels.length ? `, ${archivedChannels.length}` : ''}`}
          aria-haspopup="menu"
          title="Archived channels"
          className={cn(
            'flex h-7 items-center gap-1 rounded border border-line-soft px-1.5 text-[11px] transition hover:border-line hover:text-fog',
            archivedChannels.length ? 'text-muted' : 'text-dim',
          )}
        >
          <Archive size={10} />
          Archived
          {archivedChannels.length > 0 && (
            <span className="font-mono text-[11px] text-muted">{archivedChannels.length}</span>
          )}
        </button>
      </div>
    </div>
  );
}
