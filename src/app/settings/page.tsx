'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Archive,
  Check,
  Copy,
  Cpu,
  Database,
  Fingerprint,
  Globe2,
  KeyRound,
  Loader2,
  Lock,
  Palette,
  Save,
  Server,
  ShieldCheck,
  LogOut,
  Wallet,
} from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { ThemeSwitcher } from '@/components/theme-switcher';
import { api } from '@/lib/client/api';
import { copyText } from '@/components/ui/context-menu';
import type { BackupResult, PublicSettings } from '@/lib/types';

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="label">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-[12.5px] leading-relaxed text-dim">{hint}</p>}
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function SettingsPage() {
  const router = useRouter();
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [nearaiKey, setNearaiKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState('');
  const [openaiModel, setOpenaiModel] = useState('');
  const [nearaiModel, setNearaiModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [backup, setBackup] = useState<BackupResult | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState('');
  const [backupCopied, setBackupCopied] = useState(false);

  const load = async () => {
    const result = await api<{ settings: PublicSettings }>('/api/settings');
    setSettings(result.settings);
    setOpenaiBaseUrl(result.settings.openaiBaseUrl ?? '');
    setOpenaiModel(result.settings.openaiModel ?? '');
    setNearaiModel(result.settings.nearaiModel ?? '');
  };

  useEffect(() => {
    void load().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load settings'));
  }, []);

  const save = async () => {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const payload: Record<string, string> = {
        openaiBaseUrl,
        openaiModel,
        nearaiModel,
      };
      if (nearaiKey) payload.nearaiApiKey = nearaiKey;
      if (openaiKey) payload.openaiApiKey = openaiKey;
      if (customKey) payload.customApiKey = customKey;
      const result = await api<{ settings: PublicSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setSettings(result.settings);
      setNearaiKey('');
      setOpenaiKey('');
      setCustomKey('');
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  const clearKey = async (name: 'nearaiApiKey' | 'openaiApiKey' | 'customApiKey') => {
    setBusy(true);
    try {
      const result = await api<{ settings: PublicSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ [name]: '' }),
      });
      setSettings(result.settings);
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
  };

  const createBackup = async () => {
    setBackupBusy(true);
    setBackupError('');
    setBackupCopied(false);
    try {
      const result = await api<BackupResult>('/api/backup', { method: 'POST' });
      setBackup(result);
    } catch (cause) {
      setBackupError(cause instanceof Error ? cause.message : 'Could not create the backup');
    } finally {
      setBackupBusy(false);
    }
  };

  const copyBackupPath = async () => {
    if (!backup) return;
    await copyText(backup.path);
    setBackupCopied(true);
    setTimeout(() => setBackupCopied(false), 1400);
  };

  return (
    <AppShell
      title="Settings"
      subtitle="Providers, identity and local runtime"
      actions={
        <button type="button" onClick={() => void save()} disabled={busy} className="btn btn-primary h-8">
          {busy ? <Loader2 size={13} className="animate-spin" /> : saved ? <Check size={13} /> : <Save size={13} />}
          {saved ? 'Saved' : 'Save changes'}
        </button>
      }
    >
      {error && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/[0.08] px-3.5 py-3 text-[12.5px] text-danger">
          {error}
        </div>
      )}

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
        <section className="border-t border-line-soft pt-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-accent/10 text-accent">
              <Cpu size={14} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-fog">NEAR AI</h2>
              <p className="text-[12.5px] text-dim">Verifiable private inference · OpenAI-compatible</p>
            </div>
            <span className={`chip ml-auto text-[12px] ${settings?.nearaiKeySet ? 'chip-mint' : ''}`}>
              {settings?.nearaiKeySet ? 'key set' : 'no key'}
            </span>
          </div>

          <div className="space-y-3">
            <Field
              label="API key"
              hint="Stored AES-256-GCM in local SQLite. Never returned to the browser, logs or tool output."
            >
              <input
                type="password"
                value={nearaiKey}
                onChange={(event) => setNearaiKey(event.target.value)}
                placeholder={settings?.nearaiKeySet ? '•••••••••••• (set — type to replace)' : 'nearai_…'}
                className="input font-mono text-[12.5px]"
                autoComplete="off"
              />
            </Field>
            <Field label="Default model" hint="Keep the nearai/ prefix. The deepseek-ai/… variant is TEE-served.">
              <input
                value={nearaiModel}
                onChange={(event) => setNearaiModel(event.target.value)}
                className="input font-mono text-[12.5px]"
              />
            </Field>
            <div className="flex items-center justify-between text-[12.5px] text-dim">
              <span>Base URL: https://cloud-api.near.ai/v1</span>
              {settings?.nearaiKeySet && (
                <button type="button" onClick={() => void clearKey('nearaiApiKey')} className="text-danger hover:underline">
                  clear key
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="border-t border-line-soft pt-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-sky/10 text-sky">
              <Server size={14} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-fog">OpenAI-compatible</h2>
              <p className="text-[12.5px] text-dim">OpenAI, OpenRouter, Ollama, vLLM, LiteLLM</p>
            </div>
            <span className={`chip ml-auto text-[12px] ${settings?.openaiKeySet ? 'chip-mint' : ''}`}>
              {settings?.openaiKeySet ? 'key set' : 'no key'}
            </span>
          </div>

          <div className="space-y-3">
            <Field label="API key">
              <input
                type="password"
                value={openaiKey}
                onChange={(event) => setOpenaiKey(event.target.value)}
                placeholder={settings?.openaiKeySet ? '•••••••••••• (set — type to replace)' : 'sk-…'}
                className="input font-mono text-[12.5px]"
                autoComplete="off"
              />
            </Field>
            <Field label="Base URL" hint="For local models use http://127.0.0.1:11434/v1 (Ollama).">
              <input
                value={openaiBaseUrl}
                onChange={(event) => setOpenaiBaseUrl(event.target.value)}
                className="input font-mono text-[12.5px]"
              />
            </Field>
            <Field label="Default model">
              <input
                value={openaiModel}
                onChange={(event) => setOpenaiModel(event.target.value)}
                className="input font-mono text-[12.5px]"
              />
            </Field>
            <div className="flex items-center justify-between text-[12.5px] text-dim">
              <span>Custom provider key</span>
              {settings?.openaiKeySet && (
                <button type="button" onClick={() => void clearKey('openaiApiKey')} className="text-danger hover:underline">
                  clear key
                </button>
              )}
            </div>
            <input
              type="password"
              value={customKey}
              onChange={(event) => setCustomKey(event.target.value)}
              placeholder="optional key for a per-bot custom endpoint"
              className="input font-mono text-[12.5px]"
              autoComplete="off"
            />
          </div>
        </section>

        <section className="border-t border-line-soft pt-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-violet/10 text-violet">
              <Fingerprint size={14} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-fog">Identity</h2>
              <p className="text-[12.5px] text-dim">Passkeys and NEAR wallet sign-in</p>
            </div>
          </div>

          <div className="space-y-2 text-[12px]">
            <div className="flex items-center justify-between rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
              <span className="flex items-center gap-2 text-muted">
                <Lock size={11} className="text-ok" /> WebAuthn RP ID
              </span>
              <span className="font-mono text-[12.5px] text-fog">localhost</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
              <span className="flex items-center gap-2 text-muted">
                <Globe2 size={11} className="text-sky" /> Origin
              </span>
              <span className="font-mono text-[12.5px] text-fog">http://localhost:43117</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
              <span className="flex items-center gap-2 text-muted">
                <Wallet size={11} className="text-accent" /> NEAR network
              </span>
              <span className="font-mono text-[12.5px] text-fog">{settings?.network ?? 'testnet'}</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
              <span className="flex items-center gap-2 text-muted">
                <KeyRound size={11} className="text-warn" /> Local dev login
              </span>
              <span className={`chip text-[12px] ${settings?.devLogin ? 'chip-amber' : ''}`}>
                {settings?.devLogin ? 'enabled' : 'disabled'}
              </span>
            </div>
          </div>

          <div className="mt-3 flex items-start gap-2 rounded-md border border-line-soft bg-ink-950 px-3 py-2.5 text-[12.5px] leading-relaxed text-dim">
            <ShieldCheck size={11} className="mt-0.5 shrink-0 text-ok" />
            The PRF output never leaves the browser. The server stores only an AES-GCM wrap of the 32-byte ed25519 seed,
            bound to the credential id.
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-dim transition hover:text-fog"
          >
            Sign out <LogOut size={11} />
          </button>
        </section>

        <section className="border-t border-line-soft pt-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-ok/10 text-ok">
              <Database size={14} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-fog">Local runtime</h2>
              <p className="text-[12.5px] text-dim">Everything lives on this machine</p>
            </div>
          </div>

          <div className="space-y-2 text-[12px]">
            <div className="rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
              <p className="text-[12px] text-dim">data directory</p>
              <p className="mt-1 break-all font-mono text-[12.5px] text-muted">{settings?.dataDir ?? '—'}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
                <p className="text-[12px] text-dim">database</p>
                <p className="mt-1 font-mono text-[12.5px] text-muted">SQLite · WAL</p>
              </div>
              <div className="rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
                <p className="text-[12px] text-dim">agent runtime</p>
                <p className="mt-1 font-mono text-[12.5px] text-muted">Mastra 1.81</p>
              </div>
              <div className="rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
                <p className="text-[12px] text-dim">shell</p>
                <p className="mt-1 font-mono text-[12.5px] text-muted">Tauri 2</p>
              </div>
              <div className="rounded-lg border border-line-soft bg-ink-950 px-3 py-2">
                <p className="text-[12px] text-dim">version</p>
                <p className="mt-1 font-mono text-[12.5px] text-muted">keizbot 0.1.0</p>
              </div>
            </div>
          </div>

          <p className="mt-3 text-[12.5px] leading-relaxed text-dim">
            Each bot has its own <code className="font-mono">workspaces/&lt;botId&gt;</code> directory. Deleting a bot
            removes its workspace.
          </p>
        </section>

        <section className="border-t border-line-soft pt-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-sky/10 text-sky">
              <Archive size={14} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-fog">Backup</h2>
              <p className="text-[12.5px] text-dim">One folder with the database and workspaces</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void createBackup()}
            disabled={backupBusy}
            className="btn btn-soft h-8"
          >
            {backupBusy ? <Loader2 size={13} className="animate-spin" /> : <Archive size={13} />}
            {backupBusy ? 'Creating backup…' : 'Create backup'}
          </button>

          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            Writes a new folder under the data directory. Nothing is deleted, nothing is uploaded, and each
            backup gets its own folder. Restore is manual; see <code className="font-mono">docs/backup.md</code>.
          </p>

          {backup && (
            <div className="mt-3 rounded-lg border border-line-soft bg-ink-950 px-3 py-2.5">
              <p className="text-[12px] text-muted">
                Last backup · {new Date(backup.createdAt).toLocaleString()}
              </p>
              <button
                type="button"
                onClick={() => void copyBackupPath()}
                title="Copy backup path"
                aria-label="Copy backup path"
                className="mt-1.5 flex w-full items-start gap-2 rounded border border-line-soft bg-ink-900 px-2 py-1.5 text-left transition hover:border-line"
              >
                <code className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-muted">
                  {backup.path}
                </code>
                {backupCopied ? (
                  <Check size={11} className="mt-0.5 shrink-0 text-ok" />
                ) : (
                  <Copy size={11} className="mt-0.5 shrink-0 text-dim" />
                )}
              </button>
              <p className="mt-1.5 text-[11px] text-muted">
                {formatBytes(backup.databaseBytes)} database · {formatBytes(backup.workspaceBytes)} workspaces
              </p>
              <span className="sr-only" role="status">
                {backupCopied ? 'Backup path copied' : ''}
              </span>
            </div>
          )}

          {backupError && (
            <p role="alert" className="mt-2 text-[11.5px] text-danger">
              {backupError}
            </p>
          )}
        </section>

        <section className="border-t border-line-soft pt-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-violet/10 text-violet">
              <Palette size={14} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-fog">Appearance</h2>
              <p className="text-[12.5px] text-dim">Theme applies immediately</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-soft bg-ink-950 px-3 py-2.5">
            <div>
              <p className="text-[12px] text-fog">Theme</p>
              <p className="mt-0.5 text-[11.5px] text-dim">
                System follows the operating system. Light and dark stay on this machine.
              </p>
            </div>
            <ThemeSwitcher />
          </div>
        </section>
      </div>
    </AppShell>
  );
}
