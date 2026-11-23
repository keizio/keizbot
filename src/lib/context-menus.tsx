import { ArrowUpRight, Copy, FolderOpen, PencilLine, Trash2 } from 'lucide-react';
import { copyText, type ContextMenuItem } from '@/components/ui/context-menu';
import type { Bot } from '@/lib/types';
import { api } from '@/lib/client/api';

export async function copyWorkspacePath(botId: string): Promise<void> {
  try {
    const result = await api<{ workspace: string }>(`/api/bots/${botId}`);
    await copyText(result.workspace);
  } catch {
    // The menu has already closed; the next action will surface API errors.
  }
}

export function agentContextItems(
  bot: Bot,
  {
    onOpen,
    onEdit,
    onDelete,
  }: {
    onOpen: () => void;
    onEdit: () => void;
    onDelete: () => void;
  },
): ContextMenuItem[] {
  return [
    { type: 'item', label: 'Open agent', icon: <ArrowUpRight size={12} />, onSelect: onOpen },
    { type: 'item', label: 'Edit agent', icon: <PencilLine size={12} />, onSelect: onEdit },
    ...(bot.teamId
      ? [{ type: 'item' as const, label: 'Open team', onSelect: () => { window.location.href = `/teams/${bot.teamId}`; } }]
      : []),
    { type: 'separator' },
    { type: 'item', label: 'Copy name', icon: <Copy size={12} />, onSelect: () => void copyText(bot.name) },
    { type: 'item', label: 'Copy agent ID', icon: <Copy size={12} />, onSelect: () => void copyText(bot.id) },
    { type: 'item', label: 'Copy model', icon: <Copy size={12} />, onSelect: () => void copyText(bot.model) },
    {
      type: 'item',
      label: 'Copy workspace path',
      icon: <FolderOpen size={12} />,
      onSelect: () => void copyWorkspacePath(bot.id),
    },
    { type: 'separator' },
    { type: 'item', label: 'Delete agent…', icon: <Trash2 size={12} />, danger: true, onSelect: onDelete },
  ];
}
