import fs from 'node:fs';
import path from 'node:path';
import { SKILL_BY_SLUG, type CatalogSkill } from '@/lib/skills/catalog';
import type { BotSkill, SkillMode, SkillSource } from '@/lib/types';

const MAX_LOADED_CHARS = 100_000;

export interface ResolvedSkillInput {
  name: string;
  description: string;
  instructions: string;
  tools: string[];
  mode: SkillMode;
  source?: SkillSource;
}

function seedRoot(): string {
  const candidates = [
    process.env.KEIZBOT_SKILLS_DIR,
    path.join(process.cwd(), 'skills', 'seed'),
    path.join(process.cwd(), 'src', 'server', 'skills', 'seed'),
    path.join(process.cwd(), 'skills', 'seed'),
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[candidates.length - 1];
}

function inside(root: string, value: string): string | null {
  const resolved = path.resolve(root, value);
  const prefix = `${path.resolve(root)}${path.sep}`;
  return resolved === path.resolve(root) || resolved.startsWith(prefix) ? resolved : null;
}

function readMarkdown(slug: string, subskill?: string): string | null {
  const root = seedRoot();
  const relative = subskill
    ? path.join(slug, 'subskills', subskill, 'SKILL.md')
    : path.join(slug, 'SKILL.md');
  const target = inside(root, relative);
  if (!target || !fs.existsSync(target)) return null;
  return fs.readFileSync(target, 'utf8');
}

export function catalogSkill(slug: string): CatalogSkill | null {
  return SKILL_BY_SLUG.get(slug) ?? null;
}

export function resolveSkillInputs(inputs: Array<{
  name?: string;
  description?: string;
  instructions?: string;
  tools?: string[];
  sourceSlug?: string;
  mode?: SkillMode;
}>): ResolvedSkillInput[] {
  const seen = new Set<string>();
  return inputs.map((input) => {
    if (input.sourceSlug) {
      if (seen.has(input.sourceSlug)) throw new Error('That skill is already installed on this bot');
      seen.add(input.sourceSlug);
      const entry = catalogSkill(input.sourceSlug);
      if (!entry) throw new Error(`Unknown skill: ${input.sourceSlug}`);
      if (entry.content.status !== 'available') {
        throw new Error(`${entry.name} is source-only and cannot be installed`);
      }
      return {
        name: entry.name,
        description: entry.description,
        instructions: '',
        tools: [],
        mode: input.mode ?? 'on_demand',
        source: {
          slug: entry.slug,
          author: entry.author.name,
          license: entry.license,
          category: entry.category,
          sourceUrl: entry.sourceUrl,
          installCommand: entry.installCommand,
        },
      };
    }
    return {
      name: input.name ?? 'Skill',
      description: input.description ?? '',
      instructions: input.instructions ?? '',
      tools: input.tools ?? [],
      mode: 'inline' as const,
    };
  });
}

export function loadSkillDocument(bot: { skills: BotSkill[] }, requested: string): {
  name: string;
  description: string;
  markdown: string;
  source?: SkillSource;
  truncated: boolean;
  subskills?: string[];
} {
  const requestedName = requested.trim();
  const [parentName, subName] = requestedName.split(/\s+\/\s+/, 2);
  const skill = bot.skills.find(
    (item) => item.name.toLowerCase() === parentName.toLowerCase(),
  );
  if (!skill) throw new Error(`No installed skill named "${parentName}"`);
  const source = skill.source;
  let markdown = skill.instructions;
  let subskills: string[] | undefined;
  if (source) {
    const entry = catalogSkill(source.slug);
    const subskill = subName
      ? entry?.subskills.find((item) => item.name.toLowerCase() === subName.toLowerCase())?.name
      : undefined;
    const file = readMarkdown(source.slug, subskill);
    if (file) markdown = file;
    if (entry) subskills = entry.subskills.filter((item) => item.status === 'available').map((item) => item.name);
    if (subName && !subskill) throw new Error(`No subskill "${subName}" in ${skill.name}`);
  }
  if (!markdown) throw new Error(`Skill "${skill.name}" has no readable instructions`);
  const truncated = markdown.length > MAX_LOADED_CHARS;
  return {
    name: subName ? `${skill.name} / ${subName}` : skill.name,
    description: skill.description,
    markdown: truncated ? `${markdown.slice(0, MAX_LOADED_CHARS)}\n\n[Skill instructions truncated]` : markdown,
    source,
    truncated,
    subskills,
  };
}

export function skillPreview(slug: string): { entry: CatalogSkill; preview: string } | null {
  const entry = catalogSkill(slug);
  if (!entry) return null;
  const markdown = readMarkdown(slug);
  return { entry, preview: markdown ? markdown.slice(0, 12_000) : '' };
}

export function skillSeedRoot(): string {
  return seedRoot();
}
