'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  Bot as BotIcon,
  Check,
  Cpu,
  FolderTree,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  TerminalSquare,
  Trash2,
  Wand2,
} from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { AutonomyControl, autonomyLabel } from '@/components/autonomy-control';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Modal } from '@/components/ui/modal';
import { SkillLibrary } from '@/components/skills/skill-library';
import { BotAvatar, newAvatarSeed } from '@/lib/avatar';
import { api } from '@/lib/client/api';
import { BOT_TOOLS } from '@/lib/types';
import type { Autonomy, Bot, ProviderKind, SkillMode, SkillSource } from '@/lib/types';
import { SKILLS, type CatalogSkill } from '@/lib/skills/catalog';
import type { Team } from '@/lib/types';
import { cn } from '@/lib/utils';

interface SkillDraft {
  key: string;
  name: string;
  description: string;
  instructions: string;
  tools: string[];
  sourceSlug?: string;
  mode?: SkillMode;
  source?: SkillSource;
}

const STEPS = [
  { id: 'identity', label: 'Identity', hint: 'name, role, face' },
  { id: 'brain', label: 'Brain', hint: 'provider and model' },
  { id: 'instructions', label: 'Instructions', hint: 'how it works' },
  { id: 'skills', label: 'Skills', hint: 'reusable playbooks' },
  { id: 'guardrails', label: 'Guardrails', hint: 'approval and tools' },
  { id: 'review', label: 'Review', hint: 'create the bot' },
];

const ROLE_PRESETS = [
  { name: 'Chief of staff', role: 'Triages requests, keeps the task board honest, and turns fuzzy asks into a plan.' },
  { name: 'Engineer', role: 'Reads code, makes small diffs, runs the checks, and reports what actually happened.' },
  { name: 'Researcher', role: 'Turns a question into findings with sources, confidence and a recommendation.' },
  { name: 'Ops', role: 'Watches recurring work, prepares the boring parts, and escalates only real blockers.' },
];

const PROVIDERS: Array<{ value: ProviderKind; label: string; hint: string }> = [
  { value: 'nearai', label: 'NEAR AI', hint: 'TEE-backed, OpenAI-compatible' },
  { value: 'openai', label: 'OpenAI', hint: 'or any OpenAI-compatible key' },
  { value: 'custom', label: 'Custom', hint: 'Ollama, vLLM, OpenRouter…' },
  { value: 'local', label: 'Offline', hint: 'demo without a key' },
];

const TOOL_GROUPS = [
  { label: 'Files', icon: FolderTree, tools: ['read_file', 'write_file', 'edit_file', 'list_dir', 'glob', 'grep'] },
  { label: 'Shell', icon: TerminalSquare, tools: ['run_command'] },
  { label: 'Tasks', icon: Check, tools: ['create_task', 'update_task', 'list_tasks'] },
  { label: 'Mail', icon: Mail, tools: ['send_mail', 'read_mail'] },
];

const SKILL_PRESETS: Array<Omit<SkillDraft, 'key'>> = [
  {
    name: 'Triage',
    description: 'Turn an incoming request into a short plan with owners and next actions.',
    instructions:
      'Read the request. Identify the outcome, constraints and missing information. Produce at most five tasks ordered by dependency. Flag decisions that need a human.',
    tools: ['create_task', 'update_task', 'list_tasks'],
  },
  {
    name: 'Code review',
    description: 'Review a diff for correctness, regressions and missing tests.',
    instructions:
      'List findings by severity. Cite file and line. Distinguish bugs from style. If there are no findings, say so and name the checks you ran.',
    tools: ['read_file', 'grep', 'glob'],
  },
  {
    name: 'Research note',
    description: 'Capture a claim, its source, and how confident we should be.',
    instructions:
      'For each claim record: claim, source, date, confidence (high/medium/low). Never invent a source. If a source is missing, say so.',
    tools: ['read_file', 'write_file'],
  },
];

let keyCounter = 0;
const nextKey = () => `skill-${++keyCounter}`;

export default function NewBotPage() {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  // Stable on the server; randomized after mount to avoid a hydration mismatch.
  const [seed, setSeed] = useState('bot-draft');
  const [provider, setProvider] = useState<ProviderKind>('nearai');
  const [model, setModel] = useState('nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017');
  const [baseUrl, setBaseUrl] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState('');
  const [instructions, setInstructions] = useState('');
  const [skills, setSkills] = useState<SkillDraft[]>([]);
  const [autonomy, setAutonomy] = useState<Autonomy>('approve');
  const [tools, setTools] = useState<string[]>([...BOT_TOOLS]);
  const [editingSkill, setEditingSkill] = useState<SkillDraft | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState('');
  const [description, setDescription] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftSource, setDraftSource] = useState<'model' | 'heuristic' | null>(null);

  useEffect(() => {
    void api<{ teams: Team[] }>('/api/teams')
      .then((result) => {
        setTeams(result.teams);
        setTeamId((current) => current || result.teams[0]?.id || '');
      })
      .catch(() => undefined);
    const editId = new URLSearchParams(window.location.search).get('edit');
    if (editId) {
      setEditingId(editId);
      void api<{ bot: Bot }>(`/api/bots/${editId}`)
        .then(({ bot }) => {
          setName(bot.name);
          setRole(bot.role);
          setSeed(bot.avatarSeed);
          setProvider(bot.provider);
          setModel(bot.model);
          setBaseUrl(bot.baseUrl);
          setTeamId(bot.teamId ?? '');
          setInstructions(bot.instructions);
          setAutonomy(bot.autonomy);
          setTools(bot.tools);
          setSkills(
            bot.skills.map((skill) => ({
              key: nextKey(),
              name: skill.name,
              description: skill.description,
              instructions: skill.instructions,
              tools: skill.tools,
              sourceSlug: skill.source?.slug,
              mode: skill.mode,
              source: skill.source,
            })),
          );
        })
        .catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load bot'));
      return;
    }
    setSeed((current) => (current === 'bot-draft' ? newAvatarSeed('bot') : current));
    void api<{ settings: { nearaiModel: string; openaiModel: string; openaiBaseUrl: string } }>('/api/settings')
      .then((result) => {
        setModel((current) =>
          current === 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017'
            ? (result.settings.nearaiModel ?? current)
            : current,
        );
        setBaseUrl(result.settings.openaiBaseUrl ?? '');
      })
      .catch(() => undefined);
  }, []);

  const switchProvider = (next: ProviderKind) => {
    setProvider(next);
    // Never carry a custom endpoint into a hosted provider: the stored URL would
    // otherwise linger on the bot and confuse which key goes where.
    if (next !== 'custom') setBaseUrl('');
    if (next === 'nearai') setModel('nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017');
    if (next === 'openai') setModel('gpt-4.1-mini');
    if (next === 'custom') setModel('qwen3:8b');
    if (next === 'local') setModel('keizbot-offline');
  };

  const canContinue = useMemo(() => {
    if (step === 0) return name.trim().length > 1 && role.trim().length > 3;
    if (step === 1) return provider === 'local' || model.trim().length > 0;
    return true;
  }, [step, name, role, provider, model]);

  const addPresetSkill = (preset: Omit<SkillDraft, 'key'>) => {
    setSkills((prev) => [...prev, { ...preset, key: nextKey() }]);
  };

  const addCatalogSkill = (skill: CatalogSkill) => {
    setSkills((prev) => {
      if (prev.some((item) => item.sourceSlug === skill.slug)) return prev;
      return [
        ...prev,
        {
          key: nextKey(),
          name: skill.name,
          description: skill.description,
          instructions: '',
          tools: [],
          sourceSlug: skill.slug,
          mode: 'on_demand' as const,
          source: {
            slug: skill.slug,
            author: skill.author.name,
            license: skill.license,
            category: skill.category,
            sourceUrl: skill.sourceUrl,
            installCommand: skill.installCommand,
          },
        },
      ];
    });
  };

  const removeCatalogSkill = (slug: string) => {
    setSkills((prev) => prev.filter((item) => item.sourceSlug !== slug));
  };

  const selectedCatalogSlugs = skills.flatMap((skill) =>
    skill.sourceSlug ? [skill.sourceSlug] : [],
  );

  const startCustomSkill = () => {
    const draft: SkillDraft = {
      key: nextKey(),
      name: '',
      description: '',
      instructions: '',
      tools: [],
    };
    setSkills((prev) => [...prev, draft]);
    setEditingSkill(draft);
  };

  const draftFromDescription = async () => {
    const text = description.trim();
    if (text.length < 8 || drafting) return;
    setDrafting(true);
    setError('');
    try {
      const result = await api<{
        draft: {
          name: string;
          role: string;
          instructions: string;
          autonomy: Autonomy;
          tools: string[];
          skills: Array<{
            name: string;
            description: string;
            instructions: string;
            tools: string[];
          }>;
        };
        source: 'model' | 'heuristic';
      }>('/api/agents/draft', {
        method: 'POST',
        body: JSON.stringify({ description: text }),
      });
      setName(result.draft.name);
      setRole(result.draft.role);
      setSeed(newAvatarSeed(result.draft.name));
      setInstructions(result.draft.instructions);
      setAutonomy(result.draft.autonomy);
      setTools(result.draft.tools.filter((tool) => (BOT_TOOLS as readonly string[]).includes(tool)));
      setSkills(
        result.draft.skills.map((skill) => ({
          key: nextKey(),
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
          tools: skill.tools.filter((tool) => (BOT_TOOLS as readonly string[]).includes(tool)),
        })),
      );
      setDraftSource(result.source);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not draft the agent');
    } finally {
      setDrafting(false);
    }
  };

  const remove = async () => {
    if (!editingId) return;
    setDeleting(true);
    setError('');
    try {
      await api(`/api/bots/${editingId}`, { method: 'DELETE' });
      router.push('/');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete bot');
    } finally {
      setDeleting(false);
    }
  };

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        role: role.trim(),
        avatarSeed: seed,
        instructions,
        provider,
        model,
        baseUrl,
        teamId: teamId || null,
        autonomy,
        tools,
        skills: skills.map((skill) =>
          skill.sourceSlug
            ? { sourceSlug: skill.sourceSlug, mode: skill.mode ?? 'on_demand' }
            : {
                name: skill.name,
                description: skill.description,
                instructions: skill.instructions,
                tools: skill.tools,
              },
        ),
      };
      if (editingId) {
        await api(`/api/bots/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        router.push(`/bots/${editingId}`);
      } else {
        const result = await api<{ bot: { id: string } }>('/api/bots', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        router.push(`/bots/${result.bot.id}`);
      }
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save bot');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      back="/"
      title={editingId ? 'Edit bot' : 'Design a bot'}
      subtitle={editingId ? 'Update identity, brain, skills and guardrails' : 'Identity, brain, skills and guardrails'}
      actions={
        <span className="chip text-[12px]">
          step {step + 1} / {STEPS.length}
        </span>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[210px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,820px)]">
        <aside className="hidden lg:block">
          <div className="sticky top-0 space-y-1">
            {STEPS.map((item, index) => {
              const active = index === step;
              const complete = index < step;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => (index <= step ? setStep(index) : undefined)}
                  className={cn(
                    'flex w-full items-start gap-2.5 rounded-md border border-transparent px-2.5 py-2 text-left transition',
                    active ? 'border-line-soft bg-ink-850' : index <= step ? 'hover:bg-ink-850' : 'opacity-45',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[12px] font-medium',
                      active
                        ? 'border-accent/40 bg-accent/10 text-accent'
                        : complete
                          ? 'border-ok/30 bg-ok/10 text-ok'
                          : 'border-line text-dim',
                    )}
                  >
                    {complete ? <Check size={10} /> : index + 1}
                  </span>
                  <span className="min-w-0">
                    <span className={cn('block text-[12.5px] font-medium', active ? 'text-fog' : 'text-muted')}>
                      {item.label}
                    </span>
                    <span className="block text-[12.5px] text-dim">{item.hint}</span>
                  </span>
                </button>
              );
            })}

            <div className="mt-5 rounded-md border border-line-soft bg-ink-950 p-3">
              <div className="flex items-center gap-2">
                <BotAvatar seed={seed} size={40} className="rounded-[12px]" />
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-semibold text-fog">{name || 'New bot'}</p>
                  <p className="truncate text-[12.5px] text-dim">{role || 'No role yet'}</p>
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1">
                <span className="chip text-[11.5px]">{provider}</span>
                <span className="chip text-[11.5px]">{autonomyLabel(autonomy)}</span>
                <span className="chip text-[11.5px]">
                  {skills.length} skill{skills.length === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          </div>
        </aside>

        <div className="panel min-w-0 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line-soft px-5 py-3">
            <span className="chip chip-lime text-[12px]">{STEPS[step].label}</span>
            <span className="text-[12px] text-dim">{STEPS[step].hint}</span>
            <span className="ml-auto flex gap-1 lg:hidden">
              {STEPS.map((item, index) => (
                <span
                  key={item.id}
                  className={cn('size-1.5 rounded-full', index === step ? 'bg-accent' : index < step ? 'bg-ok' : 'bg-line')}
                />
              ))}
            </span>
          </div>

          <div className="min-h-[460px] p-5 lg:p-6">
            {step === 0 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-[19px] font-semibold tracking-[-0.025em] text-fog">Who is this bot?</h2>
                  <p className="mt-1 text-[12.5px] text-muted">
                    A name, a short role, and a face. The avatar is generated from a seed — no uploads.
                  </p>
                </div>

                <div className="rounded-md border border-line bg-ink-950 p-3.5">
                  <div className="mb-2 flex items-center gap-2">
                    <Wand2 size={13} className="text-accent" />
                    <p className="text-[12.5px] font-medium text-fog">Describe the teammate</p>
                    {draftSource && (
                      <span className={cn('chip ml-auto', draftSource === 'model' ? 'chip-accent' : '')}>
                        {draftSource === 'model' ? 'model draft' : 'local draft'}
                      </span>
                    )}
                  </div>
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="A careful engineer who reviews pull requests, runs the tests, makes small diffs and never claims a test passed without output."
                    className="textarea min-h-[72px] text-[12.5px]"
                    maxLength={2000}
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void draftFromDescription()}
                      disabled={drafting || description.trim().length < 8}
                      className="btn btn-primary h-7 px-2.5 text-[11px]"
                    >
                      {drafting ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                      {drafting ? 'Drafting…' : 'Draft with AI'}
                    </button>
                    <span className="text-[11px] text-dim">
                      Fills the name, role, instructions, tools and skills. Review every section.
                    </span>
                  </div>
                  {error && <p className="mt-2 text-[11px] text-danger">{error}</p>}
                </div>

                <div className="flex items-center gap-2 text-[11px] text-dim">
                  <span className="hairline flex-1" />
                  or fill it in by hand
                  <span className="hairline flex-1" />
                </div>

                <div className="flex items-center gap-4 rounded-md border border-line-soft bg-ink-950 p-3.5">
                  <BotAvatar seed={seed} size={76} className="rounded-[20px]" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-medium text-fog">Avatar seed</p>
                    <p className="mt-0.5 truncate font-mono text-[12.5px] text-dim">{seed}</p>
                    <button
                      type="button"
                      onClick={() => setSeed(newAvatarSeed(name || 'bot'))}
                      className="btn btn-ghost mt-2 h-7 px-2.5 text-[12px]"
                    >
                      <RefreshCw size={11} /> Generate another
                    </button>
                  </div>
                </div>

                <div>
                  <label className="label">
                    Name
                  </label>
                  <input
                    autoFocus
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="e.g. Keiz, Patch, Scout"
                    className="input"
                    maxLength={60}
                  />
                </div>

                <div>
                  <label className="label">
                    Role
                  </label>
                  <textarea
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                    placeholder="One or two sentences. What is this bot responsible for?"
                    className="textarea"
                    rows={3}
                    maxLength={400}
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {ROLE_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setName((current) => current || preset.name);
                          setRole(preset.role);
                          setSeed(newAvatarSeed(preset.name));
                        }}
                        className="rounded-md border border-line px-2.5 py-1.5 text-[12.5px] text-muted transition hover:border-accent/30 hover:text-fog"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block">
                  <span className="label">Team</span>
                  <select value={teamId} onChange={(event) => setTeamId(event.target.value)} className="select">
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>{team.name}</option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-[11px] text-dim">
                    Team changes are available from the team page later.
                  </p>
                </label>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-[19px] font-semibold tracking-[-0.025em] text-fog">Which model does it use?</h2>
                  <p className="mt-1 text-[12.5px] text-muted">
                    Any OpenAI-compatible endpoint works. NEAR AI is the default and runs in an attested TEE.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {PROVIDERS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => switchProvider(option.value)}
                      className={cn(
                        'rounded-md border px-3 py-3 text-left transition',
                        provider === option.value
                          ? 'border-accent/35 bg-accent/[0.06]'
                          : 'border-line bg-ink-950 hover:border-line-strong',
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <Cpu size={13} className={provider === option.value ? 'text-accent' : 'text-dim'} />
                        <span className="text-[12.5px] font-semibold text-fog">{option.label}</span>
                        {provider === option.value && <Check size={11} className="ml-auto text-accent" />}
                      </span>
                      <span className="mt-1 block text-[12.5px] text-dim">{option.hint}</span>
                    </button>
                  ))}
                </div>

                <div>
                  <label className="label">
                    Model id
                  </label>
                  <input
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    className="input font-mono text-[12.5px]"
                    placeholder="nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017"
                  />
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-dim">
                    {provider === 'nearai'
                      ? 'Keep the nearai/ prefix. Prefer the deepseek-ai/… variant — it is served by NEAR AI’s TEE.'
                      : provider === 'custom'
                        ? 'Mastra treats the first path segment as the provider label. Example: ollama/qwen3:8b.'
                        : 'Provider keys are stored server-side only and never reach the browser bundle.'}
                  </p>
                </div>

                {(provider === 'custom' || provider === 'openai') && (
                  <div>
                    <label className="label">
                      Base URL {provider === 'openai' && <span className="normal-case text-dim">(optional)</span>}
                    </label>
                    <input
                      value={baseUrl}
                      onChange={(event) => setBaseUrl(event.target.value)}
                      className="input font-mono text-[12.5px]"
                      placeholder="http://127.0.0.1:11434/v1"
                    />
                  </div>
                )}

                <div className="rounded-md border border-line-soft bg-ink-950 px-3.5 py-3 text-[12px] leading-relaxed text-dim">
                  Keys live in Settings (AES-256-GCM at rest) or in <code className="font-mono">.env</code>. If a key
                  is missing, the bot falls back to the offline provider so you can still test the tools.
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-[19px] font-semibold tracking-[-0.025em] text-fog">How should it behave?</h2>
                  <p className="mt-1 text-[12.5px] text-muted">
                    These instructions are prepended to every run, after the workspace and guardrail rules.
                  </p>
                </div>
                <textarea
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  placeholder="e.g. Be concise. Inspect before editing. Write findings to notes/. Never claim a test passed without output."
                  className="textarea min-h-[220px] font-mono text-[12.5px]"
                  maxLength={20_000}
                />
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Be concise. Lead with the answer.',
                    'Inspect files before changing them.',
                    'Write long findings to notes/ in the workspace.',
                    'Ask before destructive actions.',
                    'Keep the task board current.',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setInstructions((current) => (current ? `${current}\n- ${preset}` : `- ${preset}`))
                      }
                      className="rounded-md border border-line px-2.5 py-1.5 text-[12.5px] text-muted transition hover:border-accent/30 hover:text-fog"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-fog">
                      Skills
                    </h2>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                      {skills.length} installed
                      {skills.some((skill) => skill.sourceSlug) ? ' · library skills load on demand' : ''}.
                      Browse the catalog or write a local playbook.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLibraryOpen(true)}
                    className="btn btn-primary h-8 px-3 text-[11.5px]"
                  >
                    <Sparkles size={12} /> Browse {SKILLS.length} skills
                  </button>
                  <button
                    type="button"
                    onClick={startCustomSkill}
                    className="btn btn-soft h-8 px-3 text-[11.5px]"
                  >
                    <Plus size={12} /> Custom skill
                  </button>
                </div>

                <div className="rounded-md border border-line-soft bg-ink-950 p-2.5">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="text-[11px] font-medium text-fog">Quick starts</span>
                    <span className="text-[11px] text-dim">local presets, editable</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {SKILL_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => addPresetSkill(preset)}
                        className="flex items-center gap-1.5 rounded border border-line px-2 py-1 text-left text-[11px] text-muted transition hover:border-accent/30 hover:text-fog"
                        title={preset.description}
                      >
                        <Wand2 size={10} className="text-violet" />
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  {skills.map((skill) => {
                    const imported = Boolean(skill.sourceSlug);
                    return (
                      <div key={skill.key} className="rounded-md border border-line bg-ink-850 p-3">
                        <div className="flex min-w-0 items-center gap-2">
                          {imported ? (
                            <Sparkles size={12} className="shrink-0 text-accent" />
                          ) : (
                            <Wand2 size={12} className="shrink-0 text-violet" />
                          )}
                          <p className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-fog">
                            {skill.name || 'Untitled skill'}
                          </p>
                          {imported ? (
                            <>
                              <span className="chip text-[11px]">on demand</span>
                              {skill.source?.license && (
                                <span className="chip text-[11px]">{skill.source.license}</span>
                              )}
                            </>
                          ) : (
                            <span className="chip text-[11px]">{skill.tools.length} tools</span>
                          )}
                          {!imported && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingSkill(editingSkill?.key === skill.key ? null : skill)
                              }
                              className="text-[11.5px] text-accent hover:underline"
                            >
                              {editingSkill?.key === skill.key ? 'Done' : 'Edit'}
                            </button>
                          )}
                          {imported && skill.source?.sourceUrl && (
                            <a
                              href={skill.source.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11.5px] text-dim hover:text-fog"
                            >
                              Source
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSkills((prev) => prev.filter((item) => item.key !== skill.key));
                              if (editingSkill?.key === skill.key) setEditingSkill(null);
                            }}
                            className="text-dim transition hover:text-danger"
                            aria-label={`Remove ${skill.name}`}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                          {skill.description || 'No description yet.'}
                        </p>
                        {imported && (
                          <p className="mt-1 text-[11px] text-dim">
                            {skill.source?.author ?? 'Catalog'} · {skill.source?.category ?? 'skill'} · loaded by the
                            agent with load_skill
                          </p>
                        )}

                        {!imported && editingSkill?.key === skill.key && (
                          <div className="mt-2.5 space-y-2 border-t border-line-soft pt-2.5">
                            <input
                              value={editingSkill.name}
                              onChange={(event) =>
                                setEditingSkill({ ...editingSkill, name: event.target.value })
                              }
                              className="input h-8 py-0 text-[12px]"
                              placeholder="Skill name"
                            />
                            <input
                              value={editingSkill.description}
                              onChange={(event) =>
                                setEditingSkill({ ...editingSkill, description: event.target.value })
                              }
                              className="input h-8 py-0 text-[12px]"
                              placeholder="One-line description"
                            />
                            <textarea
                              value={editingSkill.instructions}
                              onChange={(event) =>
                                setEditingSkill({ ...editingSkill, instructions: event.target.value })
                              }
                              className="textarea min-h-[80px] font-mono text-[12px]"
                              placeholder="Instructions injected into the system prompt"
                            />
                            <div className="flex flex-wrap gap-1">
                              {BOT_TOOLS.filter((tool) => tool !== 'load_skill').map((tool) => (
                                <button
                                  key={tool}
                                  type="button"
                                  onClick={() =>
                                    setEditingSkill({
                                      ...editingSkill,
                                      tools: editingSkill.tools.includes(tool)
                                        ? editingSkill.tools.filter((item) => item !== tool)
                                        : [...editingSkill.tools, tool],
                                    })
                                  }
                                  className={cn(
                                    'rounded-md border px-1.5 py-0.5 font-mono text-[11px]',
                                    editingSkill.tools.includes(tool)
                                      ? 'border-accent/30 bg-accent/[0.08] text-accent'
                                      : 'border-line text-dim',
                                  )}
                                >
                                  {tool}
                                </button>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setSkills((prev) =>
                                  prev.map((item) =>
                                    item.key === editingSkill.key ? editingSkill : item,
                                  ),
                                );
                                setEditingSkill(null);
                              }}
                              className="btn btn-primary h-7 px-2.5 text-[11px]"
                            >
                              Save skill
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {skills.length === 0 && (
                    <div className="rounded-md border border-dashed border-line px-4 py-7 text-center">
                      <p className="text-[12px] text-muted">No skills installed.</p>
                      <p className="mt-1 text-[11px] text-dim">
                        Browse the {SKILLS.length}-skill library or start with a quick preset.
                      </p>
                      <button
                        type="button"
                        onClick={() => setLibraryOpen(true)}
                        className="btn btn-soft mt-3 h-7 px-2.5 text-[11px]"
                      >
                        <Sparkles size={11} /> Browse skills
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-[19px] font-semibold tracking-[-0.025em] text-fog">How should it act?</h2>
                  <p className="mt-1 text-[12.5px] text-muted">
                    Approval is enforced server-side before file writes and shell commands. Reads and task-board updates stay free.
                  </p>
                </div>

                <AutonomyControl value={autonomy} onChange={setAutonomy} />

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <label className="text-[12px] font-medium text-dim">
                      Tools
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setTools((current) => (current.length === BOT_TOOLS.length ? ['read_file', 'list_dir'] : [...BOT_TOOLS]))
                      }
                      className="text-[12.5px] text-accent hover:underline"
                    >
                      {tools.length === BOT_TOOLS.length ? 'Minimal set' : 'Select all'}
                    </button>
                  </div>
                  <div className="space-y-2">
                    {TOOL_GROUPS.map((group) => {
                      const Icon = group.icon;
                      return (
                        <div key={group.label} className="rounded-md border border-line bg-ink-950 p-3">
                          <div className="mb-2 flex items-center gap-2">
                            <Icon size={12} className="text-sky" />
                            <span className="text-[12px] font-medium text-fog">{group.label}</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {group.tools.map((tool) => {
                              const active = tools.includes(tool);
                              return (
                                <button
                                  key={tool}
                                  type="button"
                                  onClick={() =>
                                    setTools((current) =>
                                      active ? current.filter((item) => item !== tool) : [...current, tool],
                                    )
                                  }
                                  className={cn(
                                    'rounded-md border px-2 py-1 font-mono text-[12px] transition',
                                    active
                                      ? 'border-accent/30 bg-accent/[0.08] text-accent'
                                      : 'border-line text-dim hover:text-muted',
                                  )}
                                >
                                  {tool}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-start gap-2 rounded-md border border-line-soft bg-ink-950 px-3.5 py-3 text-[12px] leading-relaxed text-dim">
                  <Shield size={12} className="mt-0.5 shrink-0 text-ok" />
                  A workspace directory is created automatically. All paths are resolved inside it, symlinks are checked,
                  and bash runs with a scrubbed environment and a timeout.
                </div>
              </div>
            )}

            {step === 5 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-[19px] font-semibold tracking-[-0.025em] text-fog">
                    {editingId ? 'Review the changes.' : 'Review the bot.'}
                  </h2>
                  <p className="mt-1 text-[12.5px] text-muted">
                    Review the card. You can change any of this later from the workspace.
                  </p>
                </div>

                <div className="rounded-md border border-line bg-ink-850 p-4">
                  <div className="flex items-start gap-3">
                    <BotAvatar seed={seed} size={58} className="rounded-[16px]" />
                    <div className="min-w-0">
                      <p className="text-[16px] font-semibold text-fog">{name || 'Unnamed bot'}</p>
                      <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{role || 'No role'}</p>
                    </div>
                    <span className="chip chip-lime ml-auto hidden sm:flex">{autonomyLabel(autonomy)}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line-soft pt-3 text-[12px]">
                    <div>
                      <p className="text-dim">Provider</p>
                      <p className="truncate font-mono text-fog">{provider}</p>
                    </div>
                    <div>
                      <p className="text-dim">Model</p>
                      <p className="truncate font-mono text-fog">{model.replace(/^nearai\//, '')}</p>
                    </div>
                    <div>
                      <p className="text-dim">Tools</p>
                      <p className="text-fog">{tools.length} enabled</p>
                    </div>
                    <div>
                      <p className="text-dim">Skills</p>
                      <p className="text-fog">{skills.length} installed</p>
                    </div>
                  </div>
                  {instructions && (
                    <p className="mt-3 line-clamp-3 border-t border-line-soft pt-3 text-[12px] leading-relaxed text-muted">
                      {instructions}
                    </p>
                  )}
                </div>

                <div className="flex items-start gap-2 rounded-md border border-accent/20 bg-accent/[0.04] px-3.5 py-3 text-[12px] leading-relaxed text-muted">
                  <BotIcon size={12} className="mt-0.5 shrink-0 text-accent" />
                  Creating the bot writes its workspace README and seeds the task board. The first run starts when you
                  send a message.
                </div>

                {error && (
                  <div className="rounded-md border border-danger/30 bg-danger/[0.08] px-3.5 py-3 text-[12px] text-danger">
                    {error}
                  </div>
                )}

                {editingId && (
                  <div className="rounded-md border border-danger/20 bg-danger/[0.035] p-3.5">
                    <p className="text-[12px] font-medium text-danger/80">
                      Danger zone
                    </p>
                    <p className="mt-1 text-[12px] leading-relaxed text-dim">
                      Deleting the bot removes its tasks, messages, approvals and workspace directory.
                    </p>
                    <button
                      type="button"
                      onClick={() => setDeleteOpen(true)}
                      disabled={busy || deleting}
                      className="btn btn-danger mt-2.5 h-8 text-[12px]"
                    >
                      <Trash2 size={12} /> Delete this bot
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-line-soft px-5 py-3">
            <button
              type="button"
              onClick={() => setStep((value) => Math.max(0, value - 1))}
              disabled={step === 0}
              className="btn btn-ghost"
            >
              <ArrowLeft size={13} /> Back
            </button>
            <span className="ml-auto hidden text-[12.5px] text-dim sm:block">
              {canContinue ? 'Looks good' : 'Name and role are required'}
            </span>
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((value) => value + 1)}
                disabled={!canContinue}
                className="btn btn-primary"
              >
                Continue <ArrowRight size={13} />
              </button>
            ) : (
              <button type="button" onClick={() => void create()} disabled={busy} className="btn btn-primary">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                {editingId ? 'Save changes' : 'Create bot'}
              </button>
            )}
          </div>
        </div>
      </div>

      <Modal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        title="Skill library"
        description={`${SKILLS.length} curated skills · ${selectedCatalogSlugs.length} selected`}
        size="xl"
        padded={false}
        bodyClassName="h-[min(720px,calc(100dvh-170px))] p-0"
        footer={
          <div className="flex w-full items-center gap-2">
            <span className="text-[11px] text-dim">
              {selectedCatalogSlugs.length} selected for this bot
            </span>
            <button
              type="button"
              onClick={() => setLibraryOpen(false)}
              className="btn btn-primary ml-auto h-7 px-3 text-[11.5px]"
            >
              Done
            </button>
          </div>
        }
      >
        <SkillLibrary
          mode="pick"
          selected={selectedCatalogSlugs}
          onAdd={addCatalogSkill}
          onRemove={removeCatalogSkill}
        />
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this bot?"
        message={
          editingId
            ? `${name || 'This bot'} and its workspace, tasks, messages and approvals will be removed. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete bot"
        busy={deleting}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => void remove()}
      />
    </AppShell>
  );
}
