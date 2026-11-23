'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Filter,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import {
  SKILLS,
  platformLabel,
  skillIsImportable,
  type CatalogSkill,
} from '@/lib/skills/catalog';
import {
  EMPTY_FILTERS,
  categoryCounts,
  filterSkills,
  groupSkills,
  platformCounts,
  type SkillFilters,
  type SkillSort,
} from '@/lib/skills/search';
import { cn } from '@/lib/utils';
import { copyText, useContextMenu } from '@/components/ui/context-menu';

export function SkillLibrary({
  mode,
  selected = [],
  onAdd,
  onRemove,
  className,
}: {
  mode: 'browse' | 'pick';
  selected?: string[];
  onAdd?: (skill: CatalogSkill) => void;
  onRemove?: (slug: string) => void;
  className?: string;
}) {
  const [filters, setFilters] = useState<SkillFilters>(EMPTY_FILTERS);
  const contextMenu = useContextMenu();
  const [detailSlug, setDetailSlug] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [preview, setPreview] = useState<{ slug: string; markdown: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [copied, setCopied] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const deferredQuery = useDeferredValue(filters.query);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activeFilters = useMemo(() => ({ ...filters, query: deferredQuery }), [filters, deferredQuery]);
  const results = useMemo(
    () => filterSkills(SKILLS, { ...activeFilters, installedSlugs: selected }),
    [activeFilters, selected],
  );
  const groups = useMemo(() => groupSkills(results, filters.group), [results, filters.group]);
  const categories = useMemo(() => categoryCounts(SKILLS), []);
  const platforms = useMemo(() => platformCounts(SKILLS), []);
  const detail = detailSlug ? SKILLS.find((skill) => skill.slug === detailSlug) ?? null : null;
  const selectedSkills = selected.map((slug) => SKILLS.find((skill) => skill.slug === slug)).filter(Boolean) as CatalogSkill[];

  useEffect(() => {
    if (!detail) {
      setPreview(null);
      return;
    }
    let active = true;
    setPreviewLoading(true);
    setPreview(null);
    fetch(`/api/skills/${encodeURIComponent(detail.slug)}`, { credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { preview?: string } | null) => {
        if (active) setPreview({ slug: detail.slug, markdown: data?.preview ?? '' });
      })
      .catch(() => {
        if (active) setPreview({ slug: detail.slug, markdown: '' });
      })
      .finally(() => {
        if (active) setPreviewLoading(false);
      });
    return () => {
      active = false;
    };
  }, [detail]);

  const patch = (next: Partial<SkillFilters>) => setFilters((prev) => ({ ...prev, ...next }));
  const toggleArray = (key: 'categories' | 'platforms' | 'quality', value: string) => {
    setFilters((prev) => {
      const values = prev[key];
      return {
        ...prev,
        [key]: values.includes(value) ? values.filter((item) => item !== value) : [...values, value],
      };
    });
  };
  const reset = () => setFilters({ ...EMPTY_FILTERS, installedSlugs: selected });
  const copy = async (value: string) => {
    if (!value) return;
    await copyText(value);
    setCopied(value);
    window.setTimeout(() => setCopied(''), 1200);
  };

  const sidebar = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <span className="text-[12px] font-medium text-fog">Filters</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={reset} className="text-[11px] text-dim hover:text-fog">
            Reset
          </button>
          <button
            type="button"
            onClick={() => setFiltersOpen(false)}
            className="flex size-6 items-center justify-center rounded text-dim hover:bg-ink-800 hover:text-fog lg:hidden"
            aria-label="Close filters"
          >
            <X size={12} />
          </button>
        </div>
      </div>
      <div className="scroll-area min-h-0 flex-1 px-2 pb-3">
        <FilterSection title="Category">
          <button
            type="button"
            onClick={() => patch({ categories: [] })}
            className={cn(
              'flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11.5px]',
              filters.categories.length === 0 ? 'bg-ink-750 text-fog' : 'text-muted hover:bg-ink-800 hover:text-fog',
            )}
          >
            <span>All skills</span>
            <span className="text-dim">{SKILLS.length}</span>
          </button>
          {categories.map((category) => (
            <button
              type="button"
              key={category.name}
              onClick={() => toggleArray('categories', category.name)}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11.5px]',
                filters.categories.includes(category.name)
                  ? 'bg-ink-750 text-fog'
                  : 'text-muted hover:bg-ink-800 hover:text-fog',
              )}
            >
              <span className="min-w-0 truncate">{category.name}</span>
              <span className="shrink-0 text-dim">{category.count}</span>
            </button>
          ))}
        </FilterSection>

        <FilterSection title="Platform">
          {platforms.map((platform) => (
            <label key={platform.name} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[11.5px] text-muted hover:bg-ink-800 hover:text-fog">
              <input
                type="checkbox"
                checked={filters.platforms.includes(platform.name)}
                onChange={() => toggleArray('platforms', platform.name)}
                className="size-3 accent-accent"
              />
              <span className="min-w-0 flex-1 truncate">{platformLabel(platform.name)}</span>
              <span className="text-dim">{platform.count}</span>
            </label>
          ))}
        </FilterSection>

        <FilterSection title="Quality">
          {['S', 'A', 'B'].map((quality) => (
            <label key={quality} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[11.5px] text-muted hover:bg-ink-800 hover:text-fog">
              <input
                type="checkbox"
                checked={filters.quality.includes(quality)}
                onChange={() => toggleArray('quality', quality)}
                className="size-3 accent-accent"
              />
              <span className="flex-1">{quality}-rank</span>
            </label>
          ))}
        </FilterSection>

        <FilterSection title="Show">
          {[
            { key: 'officialOnly' as const, label: 'Official partners' },
            { key: 'featuredOnly' as const, label: 'Featured' },
            { key: 'importableOnly' as const, label: 'Offline ready' },
            ...(mode === 'pick' ? [{ key: 'installedOnly' as const, label: 'Selected' }] : []),
          ].map((item) => (
            <label key={item.key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[11.5px] text-muted hover:bg-ink-800 hover:text-fog">
              <input
                type="checkbox"
                checked={filters[item.key]}
                onChange={(event) => patch({ [item.key]: event.target.checked } as Partial<SkillFilters>)}
                className="size-3 accent-accent"
              />
              {item.label}
            </label>
          ))}
        </FilterSection>
      </div>
    </div>
  );

  return (
    <div className={cn('relative flex h-full min-h-0 overflow-hidden bg-ink-900', className)}>
      <aside className="hidden w-[212px] shrink-0 border-r border-line-soft lg:flex">{sidebar}</aside>

      {filtersOpen && (
        <div className="absolute inset-0 z-20 flex lg:hidden">
          <div className="w-[270px] max-w-[86%] border-r border-line-soft bg-ink-900">{sidebar}</div>
          <button type="button" className="flex-1 bg-black/40" aria-label="Close filters" onClick={() => setFiltersOpen(false)} />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-line-soft px-3 py-2.5">
          <div className="flex items-center gap-2">
            <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-ink-800 px-2.5">
              <Search size={13} className="shrink-0 text-dim" />
              <input
                ref={searchRef}
                value={filters.query}
                onChange={(event) => patch({ query: event.target.value })}
                placeholder="Search skills, authors, tags, subskills"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-fog outline-none placeholder:text-dim"
              />
              <kbd className="hidden shrink-0 rounded border border-line px-1 font-mono text-[11px] text-dim sm:block">⌘K</kbd>
              {filters.query && (
                <button type="button" onClick={() => patch({ query: '' })} aria-label="Clear search" className="text-dim hover:text-fog">
                  <X size={11} />
                </button>
              )}
            </label>
            <button
              type="button"
              onClick={() => setFiltersOpen(true)}
              className="flex h-8 shrink-0 items-center justify-center rounded px-2 text-muted transition hover:bg-ink-800 hover:text-fog lg:hidden"
              title="Filters"
            >
              <Filter size={13} />
            </button>
            <select
              value={filters.sort}
              onChange={(event) => patch({ sort: event.target.value as SkillSort })}
              className="select hidden h-8 shrink-0 text-[11.5px] sm:block"
              style={{ width: 105 }}
              aria-label="Sort skills"
            >
              <option value="curated">Curated</option>
              <option value="az">A–Z</option>
              <option value="newest">Newest</option>
            </select>
            <button
              type="button"
              onClick={() => patch({ group: filters.group === 'category' ? 'none' : 'category' })}
              className="hidden h-8 shrink-0 items-center rounded px-2 text-[11.5px] text-muted transition hover:bg-ink-800 hover:text-fog sm:inline-flex"
              title="Toggle grouping"
            >
              {filters.group === 'category' ? 'Grouped' : 'Flat'}
            </button>
          </div>
          <div className="mt-1.5 flex items-center gap-2 px-0.5 text-[11px] text-dim" aria-live="polite">
            <span>
              {results.length} of {SKILLS.length} skills
            </span>
            {filters.query && <span>· “{filters.query}”</span>}
            {selected.length > 0 && mode === 'pick' && <span className="ml-auto text-accent">{selected.length} selected</span>}
          </div>
        </div>

        <div className="flex min-h-0 flex-1">
          <div className={cn('scroll-area min-h-0 flex-1 p-3', detail && 'hidden xl:block')}>
            {results.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[12px] text-dim">
                <Search size={20} className="opacity-40" />
                <p>No skills match those filters.</p>
                <button type="button" onClick={reset} className="text-accent hover:underline">
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="space-y-5">
                {groups.map((group) => (
                  <section key={group.title || 'all'}>
                    {group.title && (
                      <div className="mb-2 flex items-baseline gap-2 px-0.5">
                        <h2 className="text-[12px] font-medium text-fog">{group.title}</h2>
                        <span className="text-[11px] text-dim">{group.skills.length}</span>
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-2 min-[700px]:grid-cols-2">
                      {group.skills.map((skill) => {
                        const installed = selectedSet.has(skill.slug);
                        return (
                          <div
                            key={skill.slug}
                            className={cn(
                              'group flex min-w-0 cursor-pointer flex-col rounded-md border p-2.5 transition',
                              installed
                                ? 'border-accent/30 bg-accent/[0.045]'
                                : 'border-line-soft bg-ink-850 hover:border-line hover:bg-ink-800',
                            )}
                            onClick={() => setDetailSlug(skill.slug)}
                            onContextMenu={(event) =>
                              contextMenu.open(event, [
                                { type: 'item', label: 'Open detail', onSelect: () => setDetailSlug(skill.slug) },
                                ...(mode === 'pick'
                                  ? [{
                                      type: 'item' as const,
                                      label: installed ? 'Remove from bot' : 'Add to bot',
                                      disabled: !installed && !skillIsImportable(skill),
                                      onSelect: () => (installed ? onRemove?.(skill.slug) : onAdd?.(skill)),
                                    }]
                                  : []),
                                { type: 'separator' },
                                { type: 'item', label: 'Copy name', onSelect: () => void copyText(skill.name) },
                                { type: 'item', label: 'Copy source URL', onSelect: () => void copyText(skill.sourceUrl) },
                                ...(skill.installCommand
                                  ? [{ type: 'item' as const, label: 'Copy install command', onSelect: () => void copyText(skill.installCommand) }]
                                  : []),
                                { type: 'separator' },
                                { type: 'item', label: 'Filter by category', onSelect: () => patch({ categories: [skill.category] }) },
                              ])
                            }
                          >
                            <div className="flex min-w-0 items-start gap-1.5">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <h3 className="truncate text-[12.5px] font-medium text-fog">{skill.name}</h3>
                                  {skill.featured && <Star size={10} className="shrink-0 fill-warn text-warn" />}
                                  {installed && <Check size={11} className="shrink-0 text-accent" />}
                                </div>
                                <p className="truncate text-[11px] text-dim">
                                  {skill.author.name}
                                  {skill.official ? ' · official' : ''}
                                </p>
                              </div>
                              {mode === 'pick' && (
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    if (installed) onRemove?.(skill.slug);
                                    else onAdd?.(skill);
                                  }}
                                  disabled={!installed && !skillIsImportable(skill)}
                                  className={cn(
                                    'flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] transition',
                                    installed
                                      ? 'bg-accent/15 text-accent hover:bg-accent/25'
                                      : skillIsImportable(skill)
                                        ? 'bg-ink-750 text-muted hover:bg-ink-700 hover:text-fog'
                                        : 'cursor-not-allowed text-dim opacity-50',
                                  )}
                                  title={installed ? 'Remove' : skillIsImportable(skill) ? 'Add' : 'Source only'}
                                >
                                  {installed ? <Check size={10} /> : <Plus size={10} />}
                                  {installed ? 'Added' : 'Add'}
                                </button>
                              )}
                            </div>
                            <p className="mt-1.5 line-clamp-2 min-h-[30px] text-[11px] leading-snug text-muted">
                              {skill.description}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-1">
                              <span className="chip h-[18px] text-[11px]">{skill.category}</span>
                              {skill.platforms.slice(0, 2).map((platform) => (
                                <span key={platform} className="chip h-[18px] text-[11px]">
                                  {platformLabel(platform)}
                                </span>
                              ))}
                              {skill.quality && <span className="chip h-[18px] text-[11px]">{skill.quality}-rank</span>}
                              <span className="ml-auto text-[11px] text-dim">
                                {skill.content.status === 'available' ? `${Math.round(skill.content.bytes / 1024)} KB` : 'source only'}
                              </span>
                            </div>
                            {skill.matchedSubskill && (
                              <p className="mt-1 truncate text-[11px] text-accent">Subskill: {skill.matchedSubskill}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>

          {detail && (
            <aside className="absolute inset-0 z-10 flex min-w-0 flex-col border-l border-line-soft bg-ink-900 xl:static xl:z-auto xl:w-[340px] xl:shrink-0">
              <DetailPanel
                skill={detail}
                mode={mode}
                installed={selectedSet.has(detail.slug)}
                preview={preview?.slug === detail.slug ? preview.markdown : ''}
                previewLoading={previewLoading}
                onBack={() => setDetailSlug(null)}
                onAdd={onAdd}
                onRemove={onRemove}
                onCopy={copy}
                copied={copied}
              />
            </aside>
          )}
        </div>

        {mode === 'pick' && selectedSkills.length > 0 && (
          <div className="shrink-0 border-t border-line-soft bg-ink-850 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-dim">{selectedSkills.length} selected</span>
              {selectedSkills.map((skill) => (
                <span
                  key={skill.slug}
                  className="chip h-6 max-w-[190px] gap-1 text-[11px]"
                  onContextMenu={(event) =>
                    contextMenu.open(event, [
                      { type: 'item', label: 'Copy name', onSelect: () => void copyText(skill.name) },
                      { type: 'item', label: 'Remove from bot', danger: true, onSelect: () => onRemove?.(skill.slug) },
                    ])
                  }
                >
                  <span className="truncate">{skill.name}</span>
                  <button
                    type="button"
                    onClick={() => onRemove?.(skill.slug)}
                    aria-label={`Remove ${skill.name}`}
                    className="text-dim hover:text-danger"
                  >
                    <X size={9} />
                  </button>
                </span>
              ))}
              <span className="ml-auto text-[11px] text-dim">
                {Math.round(selectedSkills.reduce((total, skill) => total + skill.content.bytes, 0) / 1024)} KB of instructions available
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function FilterSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <p className="mb-1 px-2 text-[11px] font-medium text-dim">{title}</p>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function DetailPanel({
  skill,
  mode,
  installed,
  preview,
  previewLoading,
  onBack,
  onAdd,
  onRemove,
  onCopy,
  copied,
}: {
  skill: CatalogSkill;
  mode: 'browse' | 'pick';
  installed: boolean;
  preview: string;
  previewLoading: boolean;
  onBack: () => void;
  onAdd?: (skill: CatalogSkill) => void;
  onRemove?: (slug: string) => void;
  onCopy: (value: string) => void;
  copied: string;
}) {
  const contextMenu = useContextMenu();
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onContextMenu={(event) =>
        contextMenu.open(event, [
          ...(mode === 'pick'
            ? [{
                type: 'item' as const,
                label: installed ? 'Remove from bot' : 'Add to bot',
                disabled: !installed && !skillIsImportable(skill),
                onSelect: () => (installed ? onRemove?.(skill.slug) : onAdd?.(skill)),
              }]
            : []),
          { type: 'separator' },
          { type: 'item', label: 'Copy name', onSelect: () => void copyText(skill.name) },
          { type: 'item', label: 'Copy source URL', onSelect: () => void copyText(skill.sourceUrl) },
          ...(skill.installCommand
            ? [{ type: 'item' as const, label: 'Copy install command', onSelect: () => void copyText(skill.installCommand) }]
            : []),
          { type: 'item', label: 'Open source', onSelect: () => { window.open(skill.sourceUrl, '_blank', 'noopener,noreferrer'); } },
        ])
      }
    >
      <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2">
        <button type="button" onClick={onBack} className="flex size-6 items-center justify-center rounded text-dim hover:bg-ink-800 hover:text-fog xl:hidden" aria-label="Back to skills">
          <ArrowLeft size={12} />
        </button>
        <span className="text-[11px] text-dim">Skill detail</span>
        {mode === 'pick' && (
          <button
            type="button"
            onClick={() => (installed ? onRemove?.(skill.slug) : onAdd?.(skill))}
            disabled={!installed && !skillIsImportable(skill)}
            className={cn('ml-auto flex h-6 items-center gap-1 rounded px-1.5 text-[11px]', installed ? 'bg-accent/15 text-accent' : 'bg-ink-750 text-muted hover:text-fog disabled:opacity-40')}
          >
            {installed ? <Check size={10} /> : <Plus size={10} />}
            {installed ? 'Added' : skillIsImportable(skill) ? 'Add' : 'Source only'}
          </button>
        )}
      </div>
      <div className="scroll-area min-h-0 flex-1 p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold leading-tight text-fog">{skill.name}</h2>
            <p className="mt-0.5 text-[11px] text-dim">
              by {skill.author.name}
              {skill.official ? ' · official partner' : ''}
            </p>
          </div>
          {skill.featured && <Star size={12} className="mt-1 shrink-0 fill-warn text-warn" />}
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">{skill.longDescription}</p>

        <div className="mt-3 flex flex-wrap gap-1">
          <span className="chip">{skill.category}</span>
          {skill.platforms.map((platform) => (
            <span key={platform} className="chip">{platformLabel(platform)}</span>
          ))}
          {skill.quality && <span className="chip">{skill.quality}-rank</span>}
          <span className={cn('chip', skill.content.status === 'available' ? 'chip-mint' : 'chip-amber')}>
            {skill.content.status === 'available' ? 'offline ready' : 'source only'}
          </span>
        </div>

        <dl className="mt-3 divide-y divide-line-soft border-y border-line-soft text-[11px]">
          <div className="flex items-center justify-between gap-2 py-1.5">
            <dt className="text-dim">License</dt>
            <dd className="text-muted">{skill.license || 'not declared'}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5">
            <dt className="text-dim">Content</dt>
            <dd className="text-muted">
              {skill.content.status === 'available' ? `${Math.round(skill.content.bytes / 1024)} KB · ${skill.content.files.length} files` : 'not bundled'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5">
            <dt className="text-dim">Updated</dt>
            <dd className="text-muted">{skill.lastUpdated || 'unknown'}</dd>
          </div>
        </dl>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <a href={skill.sourceUrl} target="_blank" rel="noreferrer" className="btn btn-soft h-7 px-2 text-[11px]">
            <ExternalLink size={10} /> Source
          </a>
          {skill.installCommand && (
            <button type="button" onClick={() => void onCopy(skill.installCommand)} className="btn btn-ghost h-7 px-2 text-[11px]">
              {copied === skill.installCommand ? <Check size={10} /> : <Copy size={10} />}
              {copied === skill.installCommand ? 'Copied' : 'Copy install'}
            </button>
          )}
        </div>

        {skill.subskills.length > 0 && (
          <div className="mt-4">
            <p className="mb-1 text-[11px] font-medium text-fog">Bundle contents · {skill.subskills.length}</p>
            <div className="scroll-area max-h-[180px] rounded-md border border-line-soft">
              {skill.subskills.map((subskill) => (
                <div
                  key={subskill.name}
                  className="flex items-center gap-2 border-b border-line-soft px-2 py-1.5 last:border-b-0"
                  onContextMenu={(event) =>
                    contextMenu.open(event, [
                      { type: 'item', label: 'Copy name', onSelect: () => void copyText(subskill.name) },
                      {
                        type: 'item',
                        label: 'Copy load_skill command',
                        onSelect: () => void copyText(`load_skill("${skill.name} / ${subskill.name}")`),
                      },
                      { type: 'item', label: 'Copy source URL', onSelect: () => void copyText(subskill.sourceUrl) },
                    ])
                  }
                >
                  <ShieldCheck size={10} className={subskill.status === 'available' ? 'text-ok' : 'text-dim'} />
                  <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{subskill.name}</span>
                  <span className="text-[11px] text-dim">{Math.round(subskill.bytes / 1024)} KB</span>
                </div>
              ))}
            </div>
            <p className="mt-1 text-[11px] leading-snug text-dim">
              Add the bundle, then load a subskill with <code className="font-mono">load_skill(&quot;{skill.name} / name&quot;)</code>.
            </p>
          </div>
        )}

        <div className="mt-4">
          <div className="mb-1.5 flex items-center gap-2">
            <p className="text-[11px] font-medium text-fog">SKILL.md preview</p>
            {previewLoading && <Loader2 size={10} className="animate-spin text-dim" />}
            {skill.content.status !== 'available' && <span className="text-[11px] text-warn">source only</span>}
          </div>
          {previewLoading ? (
            <div className="h-24 rounded-md border border-line-soft shimmer opacity-30" />
          ) : preview ? (
            <div className="max-h-[260px] overflow-y-auto rounded-md border border-line-soft bg-ink-950 p-2.5 text-[11px] leading-relaxed text-muted">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview}</ReactMarkdown>
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-line px-2.5 py-3 text-[11px] text-dim">
              {skill.content.status === 'available'
                ? 'Preview could not be loaded.'
                : 'This skill is metadata-only. Review its source before using it.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
