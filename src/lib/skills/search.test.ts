import { describe, expect, it } from 'vitest';
import { SKILLS } from './catalog';
import { EMPTY_FILTERS, filterSkills, groupSkills } from './search';

describe('skill search', () => {
  it('returns the full catalog with empty filters', () => {
    expect(filterSkills(SKILLS, EMPTY_FILTERS)).toHaveLength(SKILLS.length);
  });

  it('finds a skill by name and tags', () => {
    const results = filterSkills(SKILLS, { ...EMPTY_FILTERS, query: 'taste' });
    expect(results.some((skill) => skill.slug === 'taste-skill')).toBe(true);
  });

  it('filters by category and platform', () => {
    const results = filterSkills(SKILLS, {
      ...EMPTY_FILTERS,
      categories: ['Design & UI/UX'],
      platforms: ['claude-code'],
    });
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((skill) => skill.category === 'Design & UI/UX')).toBe(true);
    expect(results.every((skill) => skill.platforms.includes('claude-code'))).toBe(true);
  });

  it('limits results to selected skills', () => {
    const results = filterSkills(SKILLS, {
      ...EMPTY_FILTERS,
      installedOnly: true,
      installedSlugs: ['taste-skill'],
    });
    expect(results.map((skill) => skill.slug)).toEqual(['taste-skill']);
  });

  it('matches subskills and groups by category', () => {
    const results = filterSkills(SKILLS, { ...EMPTY_FILTERS, query: 'learn-taste' });
    expect(results.some((skill) => skill.matchedSubskill === 'learn-taste')).toBe(true);
    const groups = groupSkills(results, 'category');
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.every((group) => group.skills.length > 0)).toBe(true);
  });
});
