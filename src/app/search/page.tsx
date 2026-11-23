'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Loader2, Search } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import type { Message } from '@/lib/types';

interface Hit {
  message: Message;
  botName: string;
  snippet: string;
}

export default function SearchPage() {
  // useSearchParams needs a Suspense boundary or the static build bails out.
  return (
    <Suspense fallback={null}>
      <SearchInner />
    </Suspense>
  );
}

function SearchInner() {
  const params = useSearchParams();
  const initial = params.get('q') ?? '';
  const [query, setQuery] = useState(initial);
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ranFor, setRanFor] = useState('');

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setHits([]);
      setError('');
      setRanFor('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      setError('');
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { credentials: 'same-origin' })
        .then(async (response) => {
          const payload = (await response.json().catch(() => null)) as
            | { hits?: Hit[]; error?: string }
            | null;
          if (!response.ok) throw new Error(payload?.error ?? `Search failed (${response.status})`);
          if (cancelled) return;
          setHits(payload?.hits ?? []);
          setRanFor(term);
        })
        .catch((cause: unknown) => {
          if (!cancelled) setError(cause instanceof Error ? cause.message : 'Search failed.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <AppShell back="/" title="Search" subtitle="Message history across every agent">
      <div className="mx-auto w-full max-w-[760px] p-4">
        <label className="flex h-9 items-center gap-2 rounded-md border border-line bg-ink-850 px-3 text-dim focus-within:border-accent">
          <Search size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoFocus
            placeholder="Search messages, at least two characters"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-fog outline-none placeholder:text-dim"
          />
          {loading && <Loader2 size={12} className="animate-spin" />}
        </label>

        {error && <p className="mt-3 text-[12px] text-danger">{error}</p>}

        {!error && ranFor && !loading && hits.length === 0 && (
          <p className="mt-4 text-[12px] text-dim">No messages match “{ranFor}”.</p>
        )}

        {hits.length > 0 && (
          <p className="mt-3 text-[11px] text-dim">
            {hits.length} {hits.length === 1 ? 'message' : 'messages'} for “{ranFor}”
          </p>
        )}

        <div className="mt-2 divide-y divide-line-soft">
          {hits.map((hit) => (
            <Link
              key={hit.message.id}
              href={`/bots/${hit.message.botId}`}
              className="block px-1 py-2.5 transition hover:bg-ink-850/60"
            >
              <div className="flex items-center gap-2 text-[11px] text-dim">
                <span className="font-medium text-fog">{hit.botName}</span>
                <span>·</span>
                <span>{hit.message.role}</span>
                <span className="ml-auto">{new Date(hit.message.createdAt).toLocaleString()}</span>
              </div>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-soft">{hit.snippet}</p>
            </Link>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
