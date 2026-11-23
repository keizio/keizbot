'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Cpu, Loader2 } from 'lucide-react';
import type { Bot, ProviderKind } from '@/lib/types';
import { api } from '@/lib/client/api';
import { PROVIDER_OPTIONS, isModelDirty, nextModelFor, providerLabel as providerName, shortModel } from '@/lib/models';
import { cn } from '@/lib/utils';

/**
 * Provider and model switcher for the conversation header.
 *
 * The run manager resolves the model on every start, so a save here changes the
 * next run without touching the workspace, the workspace rail state or the
 * transcript. Switching is disabled while a run streams: a mid-run change would
 * be read by the operator as applying to the run they are watching.
 */
export function ModelSwitcher({
  bot,
  streaming,
  providerLabel,
  onBotChange,
}: {
  bot: Bot;
  streaming: boolean;
  providerLabel?: string;
  onBotChange: (bot: Bot) => void;
}) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<ProviderKind>(bot.provider);
  const [model, setModel] = useState(bot.model);
  const [baseUrl, setBaseUrl] = useState(bot.baseUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  /** One close path, so focus and the error state never depend on how it closed. */
  const close = useCallback(() => {
    setOpen(false);
    setError('');
    trigger.current?.focus();
  }, []);

  // Re-sync when the bot changes underneath us (another tab, wizard edit).
  useEffect(() => {
    if (open) return;
    setProvider(bot.provider);
    setModel(bot.model);
    setBaseUrl(bot.baseUrl ?? '');
  }, [bot.provider, bot.model, bot.baseUrl, open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    // Tabbing out of the popover must close it, not leave it floating.
    const onFocusOut = (event: FocusEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) close();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    root.current?.addEventListener('focusout', onFocusOut);
    const node = root.current;
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
      node?.removeEventListener('focusout', onFocusOut);
    };
  }, [open, close]);

  const switchProvider = (next: ProviderKind) => {
    setProvider(next);
    // A hand-typed model id is never overwritten; only a known default or an
    // empty field follows the provider.
    const replacement = nextModelFor(model, next);
    if (replacement) setModel(replacement);
  };

  const dirty = isModelDirty(bot, { provider, model, baseUrl });

  const canSave = dirty && !saving && !streaming && (provider === 'local' || model.trim().length > 0);

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError('');
    try {
      const payload: Record<string, unknown> = { provider, model: model.trim() };
      // Always send baseUrl: switching away from a custom endpoint must clear
      // the old one instead of leaving it attached to the new provider.
      payload.baseUrl =
        provider === 'custom' || provider === 'openai' ? baseUrl.trim() : '';
      const result = await api<{ bot: Bot }>(`/api/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onBotChange(result.bot);
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not switch the model.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        disabled={streaming}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          streaming ? 'Model switching is locked while this run is streaming' : 'Change provider or model'
        }
        onClick={() => setOpen((value) => !value)}
        title={
          streaming
            ? 'Stop the run before switching models'
            : `${providerName(bot.provider)} · ${bot.model}`
        }
        className={cn(
          'chip gap-1',
          providerLabel === 'offline' && 'text-muted',
          streaming && 'cursor-default opacity-60',
        )}
      >
        <Cpu size={10} />
        <span className="max-w-[150px] truncate">{shortModel(bot)}</span>
        <ChevronDown size={10} className="opacity-60" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Provider and model"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-[320px] rounded-lg border border-line bg-ink-850 p-3 shadow-xl"
        >
          <p className="text-[11.5px] font-medium text-fog" id="model-switcher-provider">
            Provider
          </p>
          <div className="mt-2 grid grid-cols-2 gap-1.5" aria-labelledby="model-switcher-provider">
            {PROVIDER_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={provider === option.value}
                onClick={() => switchProvider(option.value)}
                className={cn(
                  'rounded-md border px-2 py-1.5 text-left transition',
                  provider === option.value
                    ? 'border-accent/35 bg-accent/[0.06]'
                    : 'border-line bg-ink-950 hover:border-line-strong',
                )}
              >
                <span className="flex items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-fog">{option.label}</span>
                  {provider === option.value && <Check size={10} className="ml-auto text-accent" />}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-muted">{option.hint}</span>
              </button>
            ))}
          </div>

          <label htmlFor="model-switcher-model" className="mt-3 block text-[11.5px] font-medium text-fog">
            Model id
          </label>
          <input
            id="model-switcher-model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void save();
            }}
            disabled={provider === 'local'}
            placeholder={PROVIDER_OPTIONS.find((option) => option.value === provider)?.model}
            className="input mt-1 h-8 font-mono text-[11.5px]"
          />

          {(provider === 'custom' || provider === 'openai') && (
            <>
              <label htmlFor="model-switcher-base" className="mt-2 block text-[11.5px] font-medium text-fog">
                Base URL {provider === 'openai' && <span className="font-normal text-dim">(optional)</span>}
              </label>
              <input
                id="model-switcher-base"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="http://127.0.0.1:11434/v1"
                className="input mt-1 h-8 font-mono text-[11.5px]"
              />
            </>
          )}

          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Applies to the next run. Keys live in Settings; with none configured the bot falls back to
            the offline provider.
          </p>

          {error && (
            <p role="alert" className="mt-2 text-[11px] text-danger">
              {error}
            </p>
          )}

          <div className="mt-3 flex items-center justify-end gap-1.5">
            <button type="button" onClick={close} className="btn btn-ghost h-7 px-2 text-[11.5px]">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={!canSave}
              className="btn btn-primary h-7 px-2.5 text-[11.5px]"
            >
              {saving && <Loader2 size={11} className="animate-spin" />}
              {saving ? 'Saving…' : 'Use model'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
