import type { CatalogSkill } from './catalog';

export type SkillSort = 'curated' | 'az' | 'newest';
export type SkillGroup = 'category' | 'none';

export interface SkillFilters {
  query: string;
  categories: string[];
  platforms: string[];
  quality: string[];
  officialOnly: boolean;
  featuredOnly: boolean;
  importableOnly: boolean;
  installedOnly: boolean;
  installedSlugs: string[];
  sort: SkillSort;
  group: SkillGroup;
}

export interface FilteredSkill extends CatalogSkill {
  matchedSubskill?: string;
}

export const EMPTY_FILTERS: SkillFilters = {
  query: '',
  categories: [],
  platforms: [],
  quality: [],
  officialOnly: false,
  featuredOnly: false,
  importableOnly: false,
  installedOnly: false,
  installedSlugs: [],
  sort: 'curated',
  group: 'category',
};

function tokens(value: string): string[] {
  return value.toLowerCase().split(/\s+/).filter(Boolean);
}

function scoreSkill(skill: CatalogSkill, query: string): { score: number; subskill?: string } | null {
  if (!query) return { score: 0 };
  const terms = tokens(query);
  const name = skill.name.toLowerCase();
  const description = skill.description.toLowerCase();
  const long = skill.longDescription.toLowerCase();
  const author = `${skill.author.name} ${skill.author.username}`.toLowerCase();
  const tags = skill.tags.join(' ').toLowerCase();
  const category = skill.category.toLowerCase();
  let score = 0;
  for (const term of terms) {
    let found = false;
    if (name === term) score += 100;
    else if (name.startsWith(term)) score += 60;
    else if (name.includes(term)) score += 40;
    if (tags.includes(term)) { score += 20; found = true; }
    if (author.includes(term)) { score += 16; found = true; }
    if (category.includes(term)) { score += 12; found = true; }
    if (description.includes(term)) { score += 8; found = true; }
    if (long.includes(term)) { score += 3; found = true; }
    if (!found) {
      const sub = skill.subskills.find((item) => item.name.toLowerCase().includes(term));
      if (sub) {
        score += 25;
        return { score, subskill: sub.name };
      }
      return null;
    }
  }
  return { score };
}

export function filterSkills(skills: CatalogSkill[], filters: SkillFilters): FilteredSkill[] {
  const installed = new Set(filters.installedSlugs);
  const filtered: FilteredSkill[] = [];
  for (const skill of skills) {
    if (filters.categories.length && !filters.categories.includes(skill.category)) continue;
    if (filters.platforms.length && !filters.platforms.some((platform) => skill.platforms.includes(platform))) continue;
    if (filters.quality.length && !filters.quality.includes(skill.quality)) continue;
    if (filters.officialOnly && !skill.official) continue;
    if (filters.featuredOnly && !skill.featured) continue;
    if (filters.importableOnly && skill.content.status !== 'available') continue;
    if (filters.installedOnly && !installed.has(skill.slug)) continue;
    const match = scoreSkill(skill, filters.query.trim());
    if (!match) continue;
    filtered.push(match.subskill ? { ...skill, matchedSubskill: match.subskill } : skill);
  }
  if (filters.sort === 'az') filtered.sort((a, b) => a.name.localeCompare(b.name));
  else if (filters.sort === 'newest') {
    filtered.sort((a, b) => (b.lastUpdated || b.addedAt).localeCompare(a.lastUpdated || a.addedAt));
  }
  return filtered;
}

export function categoryCounts(skills: CatalogSkill[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const skill of skills) counts.set(skill.category, (counts.get(skill.category) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function platformCounts(skills: CatalogSkill[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const skill of skills) {
    for (const platform of skill.platforms) counts.set(platform, (counts.get(platform) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function groupSkills(skills: FilteredSkill[], group: SkillGroup): Array<{ title: string; skills: FilteredSkill[] }> {
  if (group === 'none') return [{ title: '', skills }];
  const groups = new Map<string, FilteredSkill[]>();
  for (const skill of skills) {
    const list = groups.get(skill.category) ?? [];
    list.push(skill);
    groups.set(skill.category, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([title, list]) => ({ title, skills: list }));
}
