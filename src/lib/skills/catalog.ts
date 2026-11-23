import raw from './catalog.json';

export interface CatalogSubskill {
  name: string;
  description: string;
  path: string;
  sourceUrl: string;
  license: string;
  status: 'available' | 'missing' | 'license' | 'too-large' | 'fetch-failed';
  bytes: number;
}

export interface CatalogSkill {
  slug: string;
  name: string;
  description: string;
  longDescription: string;
  author: { name: string; username: string; url: string };
  category: string;
  tags: string[];
  platforms: string[];
  quality: string;
  official: boolean;
  featured: boolean;
  license: string;
  licenseUrl: string;
  githubUrl: string;
  sourceUrl: string;
  installCommand: string;
  marketplaceCommand: string;
  addedAt: string;
  lastUpdated: string;
  price: string;
  content: {
    status: 'available' | 'missing' | 'license' | 'too-large' | 'fetch-failed';
    bytes: number;
    files: Array<{ path: string; bytes: number }>;
  };
  subskills: CatalogSubskill[];
}

export interface SkillCatalog {
  source: string;
  sourceVersion: string;
  syncedAt: string;
  count: number;
  skills: CatalogSkill[];
}

export const SKILL_CATALOG = raw as SkillCatalog;
export const SKILLS = SKILL_CATALOG.skills;
export const SKILL_BY_SLUG = new Map(SKILLS.map((skill) => [skill.slug, skill]));
export const SKILL_CATEGORIES = [...new Set(SKILLS.map((skill) => skill.category))].sort();
export const SKILL_PLATFORMS = [
  ...new Set(SKILLS.flatMap((skill) => skill.platforms)),
].sort();

export function skillIsImportable(skill: CatalogSkill): boolean {
  return skill.content.status === 'available';
}

export function platformLabel(value: string): string {
  const labels: Record<string, string> = {
    'claude-code': 'Claude Code',
    'claude-ai': 'Claude.ai',
    codex: 'Codex',
    cursor: 'Cursor',
    'gemini-cli': 'Gemini CLI',
    'multi-platform': 'Multi',
    'github copilot': 'GitHub Copilot',
    windsurf: 'Windsurf',
    opencode: 'OpenCode',
  };
  return labels[value] ?? value.replace(/-/g, ' ');
}
