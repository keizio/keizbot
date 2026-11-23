'use client';

import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';

type Mode = 'system' | 'light' | 'dark';

const OPTIONS: Array<{ mode: Mode; label: string; icon: typeof Sun }> = [
  { mode: 'system', label: 'System', icon: Monitor },
  { mode: 'light', label: 'Light', icon: Sun },
  { mode: 'dark', label: 'Dark', icon: Moon },
];

function applyTheme(mode: Mode) {
  const dark =
    mode === 'dark' ||
    (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  try {
    localStorage.setItem('keiz-theme', mode);
  } catch {
    // Local storage can be unavailable in a locked-down webview.
  }
}

export function ThemeSwitcher() {
  const [mode, setMode] = useState<Mode>('dark');

  useEffect(() => {
    const saved = localStorage.getItem('keiz-theme');
    const next: Mode =
      saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'dark';
    setMode(next);
    applyTheme(next);
  }, []);

  useEffect(() => {
    if (mode !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => applyTheme('system');
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, [mode]);

  const choose = (next: Mode) => {
    setMode(next);
    applyTheme(next);
  };

  return (
    <div className="inline-flex items-center gap-0.5 rounded-md border border-line bg-ink-900 p-0.5">
      {OPTIONS.map((option) => {
        const Icon = option.icon;
        const active = mode === option.mode;
        return (
          <button
            key={option.mode}
            type="button"
            onClick={() => choose(option.mode)}
            aria-pressed={active}
            className={cn(
              'flex h-6 items-center gap-1.5 rounded px-2 text-[11px] transition',
              active
                ? 'bg-ink-750 text-fog'
                : 'text-muted hover:bg-ink-800 hover:text-fog',
            )}
          >
            <Icon size={11} />
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
