'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  Loader2,
  RotateCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '@/lib/client/api';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

interface Entry {
  name: string;
  type: 'file' | 'dir' | 'link';
}

export function FilePanel({ botId, workspace }: { botId: string; workspace?: string }) {
  const [path, setPath] = useState('.');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [file, setFile] = useState<{ path: string; content: string } | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const contextMenu = useContextMenu();

  const load = useCallback(
    async (target: string) => {
      setLoading(true);
      setError('');
      try {
        const result = await api<{ path: string; entries: Entry[] }>(
          `/api/bots/${botId}/files?path=${encodeURIComponent(target)}`,
        );
        setEntries(result.entries);
        setPath(target);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not list files');
      } finally {
        setLoading(false);
      }
    },
    [botId],
  );

  useEffect(() => {
    void load('.');
  }, [load]);

  const open = async (target: string) => {
    setError('');
    try {
      const result = await api<{ path: string; content: string }>(
        `/api/bots/${botId}/files/content?path=${encodeURIComponent(target)}`,
      );
      setFile(result);
      setDraft(result.content);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read file');
    }
  };

  const save = async () => {
    if (!file) return;
    setSaving(true);
    setError('');
    try {
      await api(`/api/bots/${botId}/files/content`, {
        method: 'PUT',
        body: JSON.stringify({ path: file.path, content: draft }),
      });
      setFile({ ...file, content: draft });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    if (!newName.trim()) return;
    setError('');
    try {
      await api(`/api/bots/${botId}/files`, {
        method: 'POST',
        body: JSON.stringify({ path, name: newName.trim() }),
      });
      setNewName('');
      setCreating(false);
      await load(path);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create file');
    }
  };

  const remove = async () => {
    const target = pendingDelete;
    if (!target) return;
    setDeleting(true);
    try {
      await api(`/api/bots/${botId}/files?path=${encodeURIComponent(target)}`, { method: 'DELETE' });
      if (file?.path === target) setFile(null);
      setPendingDelete(null);
      await load(path);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete');
    } finally {
      setDeleting(false);
    }
  };

  const absolutePath = (target: string) =>
    workspace ? `${workspace.replace(/\/$/, '')}/${target}` : target;

  const copyContents = async (target: string) => {
    try {
      const result = await api<{ content: string }>(
        `/api/bots/${botId}/files/content?path=${encodeURIComponent(target)}`,
      );
      await copyText(result.content);
    } catch {
      // Keep the menu action silent; the file panel already reports read errors.
    }
  };

  const entryMenu = (event: React.MouseEvent, target: string, entry: Entry) => {
    contextMenu.open(event, [
      {
        type: 'item',
        label: entry.type === 'dir' ? 'Open folder' : 'Open file',
        onSelect: () => (entry.type === 'dir' ? void load(target) : void open(target)),
      },
      { type: 'separator' },
      { type: 'item', label: 'Copy relative path', onSelect: () => void copyText(target) },
      { type: 'item', label: 'Copy absolute path', onSelect: () => void copyText(absolutePath(target)) },
      ...(entry.type === 'file'
        ? [{ type: 'item' as const, label: 'Copy contents', onSelect: () => void copyContents(target) }]
        : [{ type: 'item' as const, label: 'New file here', onSelect: async () => { await load(target); setCreating(true); } }]),
      { type: 'separator' },
      { type: 'item', label: 'Delete…', danger: true, onSelect: () => setPendingDelete(target) },
    ]);
  };

  const crumbs = path === '.' ? [] : path.split('/');

  if (file) {
    const dirty = draft !== file.content;
    return (
      <div className="flex h-full flex-col">
        <div
          className="flex items-center gap-1.5 border-b border-line-soft px-2.5 py-2"
          onContextMenu={(event) =>
            contextMenu.open(event, [
              { type: 'item', label: 'Save', shortcut: '⌘S', disabled: !dirty || saving, onSelect: () => void save() },
              { type: 'item', label: 'Close file', onSelect: () => setFile(null) },
              { type: 'separator' },
              { type: 'item', label: 'Copy path', onSelect: () => void copyText(file.path) },
              { type: 'item', label: 'Copy contents', onSelect: () => void copyText(draft) },
            ])
          }
        >
          <button type="button" onClick={() => setFile(null)} className="btn btn-ghost h-7 px-2 text-[11px]">
            <X size={11} /> Close
          </button>
          <span className="ml-1 min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted">
            {file.path}
          </span>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!dirty || saving}
            className="btn btn-primary h-7 px-2.5 text-[11px]"
          >
            {saving ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />} Save
          </button>
        </div>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          className="scroll-area min-h-0 flex-1 resize-none bg-ink-950 p-3.5 font-mono text-[12px] leading-relaxed text-ink-soft outline-none"
        />
        <div className="flex items-center justify-between border-t border-line-soft px-3 py-1.5 text-[11.5px] text-dim">
          <span>{dirty ? 'Unsaved changes' : 'Saved'}</span>
          <span>{draft.length} bytes</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-0.5 border-b border-line-soft px-2 py-2">
        <button
          type="button"
          onClick={() => void load('.')}
          className="rounded px-1.5 py-0.5 text-[11px] text-dim transition hover:bg-ink-850 hover:text-fog"
        >
          workspace
        </button>
        {crumbs.map((crumb, index) => (
          <span key={`${crumb}-${index}`} className="flex min-w-0 items-center">
            <ChevronRight size={10} className="text-dim" />
            <button
              type="button"
              onClick={() => void load(crumbs.slice(0, index + 1).join('/'))}
              className="max-w-[110px] truncate rounded px-1 py-0.5 text-[11px] text-muted transition hover:bg-ink-850 hover:text-fog"
            >
              {crumb}
            </button>
          </span>
        ))}
        <span className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setCreating((value) => !value)}
            className="flex size-6 items-center justify-center rounded text-dim transition hover:bg-ink-850 hover:text-accent"
            title="New file"
          >
            <FilePlus2 size={12} />
          </button>
          <button
            type="button"
            onClick={() => void load(path)}
            className="flex size-6 items-center justify-center rounded text-dim transition hover:bg-ink-850 hover:text-fog"
            title="Refresh"
          >
            <RotateCw size={11} className={loading ? 'animate-spin' : ''} />
          </button>
        </span>
      </div>

      {creating && (
        <div className="flex gap-1.5 border-b border-line-soft p-2">
          <input
            autoFocus
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void create();
              if (event.key === 'Escape') setCreating(false);
            }}
            placeholder="notes.md"
            className="input h-8 text-[11.5px]"
          />
          <button type="button" onClick={() => void create()} className="btn btn-primary h-8 px-2 text-[11px]">
            Add
          </button>
        </div>
      )}

      {error && (
        <p className="border-b border-danger/20 bg-danger/[0.05] px-3 py-2 text-[11px] text-danger">
          {error}
        </p>
      )}

      <div
        className="scroll-area min-h-0 flex-1 p-1.5"
        onContextMenu={(event) =>
          contextMenu.open(event, [
            { type: 'item', label: 'New file', onSelect: () => setCreating(true) },
            { type: 'item', label: 'Refresh', onSelect: () => void load(path) },
            { type: 'separator' },
            { type: 'item', label: 'Copy workspace path', onSelect: () => void copyText(workspace ?? absolutePath('.')) },
          ])
        }
      >
        {entries.length === 0 && !loading && (
          <p className="px-3 py-8 text-center text-[12px] text-dim">This directory is empty.</p>
        )}
        {entries.map((entry) => {
          const target = path === '.' ? entry.name : `${path}/${entry.name}`;
          return (
            <div
              key={entry.name}
              className="group flex items-center gap-2 rounded px-2 py-1.5 transition hover:bg-ink-850"
              onContextMenu={(event) => entryMenu(event, target, entry)}
            >
              <button
                type="button"
                onClick={() => (entry.type === 'dir' ? void load(target) : void open(target))}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                {entry.type === 'dir' ? (
                  <Folder size={12} className="shrink-0 text-sky/80" />
                ) : (
                  <FileText size={12} className="shrink-0 text-muted" />
                )}
                <span className="truncate font-mono text-[11.5px] text-muted group-hover:text-fog">
                  {entry.name}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setPendingDelete(target)}
                className="hidden size-5 items-center justify-center rounded text-dim hover:text-danger group-hover:flex"
                title="Delete"
              >
                <Trash2 size={10} />
              </button>
            </div>
          );
        })}
      </div>
      <p className="border-t border-line-soft px-3 py-2 text-[11.5px] leading-snug text-dim">
        Jailed to this bot&apos;s workspace. Symlinks are not followed.
      </p>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete file?"
        message={
          pendingDelete
            ? `${pendingDelete} will be removed from this bot's workspace. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete file"
        busy={deleting}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
