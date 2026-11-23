import { describe, expect, it } from 'vitest';
import type { BotSkill } from '@/lib/types';
import { loadSkillDocument, resolveSkillInputs } from './skills';

const bot = (skill: BotSkill) => ({ skills: [skill] });

describe('skill resolution', () => {
  it('resolves a catalog slug into an on-demand skill', () => {
    const [skill] = resolveSkillInputs([{ sourceSlug: 'taste-skill' }]);
    expect(skill.name).toBe('Taste Skill');
    expect(skill.mode).toBe('on_demand');
    expect(skill.source?.slug).toBe('taste-skill');
    expect(skill.instructions).toBe('');
  });

  it('rejects unknown and source-only skills', () => {
    expect(() => resolveSkillInputs([{ sourceSlug: 'not-a-skill' }])).toThrow(/Unknown skill/);
    expect(() => resolveSkillInputs([{ sourceSlug: 'modern-python' }])).toThrow(/source-only/);
  });

  it('loads a bundled subskill by name', () => {
    const [resolved] = resolveSkillInputs([{ sourceSlug: 'claude-seo' }]);
    const installed: BotSkill = {
      id: 'skill-test',
      name: resolved.name,
      description: resolved.description,
      instructions: resolved.instructions,
      tools: resolved.tools,
      mode: resolved.mode,
      source: resolved.source,
    };
    const doc = loadSkillDocument(bot(installed), 'Claude SEO');
    expect(doc.markdown.length).toBeGreaterThan(100);
    const sub = loadSkillDocument(bot(installed), 'Claude SEO / seo');
    expect(sub.name).toBe('Claude SEO / seo');
    expect(sub.markdown.length).toBeGreaterThan(100);
  });

  it('loads inline custom skills and rejects uninstalled names', () => {
    const custom: BotSkill = {
      id: 'skill-custom',
      name: 'Custom',
      description: 'A local skill.',
      instructions: 'Do the local thing.',
      tools: [],
      mode: 'inline',
    };
    expect(loadSkillDocument(bot(custom), 'Custom').markdown).toBe('Do the local thing.');
    expect(() => loadSkillDocument(bot(custom), 'Missing')).toThrow(/No installed skill/);
  });
});
