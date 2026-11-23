import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const catalogPath = path.join(root, 'src', 'lib', 'skills', 'catalog.json');
const seed = path.join(root, 'skills', 'seed');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const errors = [];
const slugs = new Set();
const statuses = new Set(['available', 'missing', 'license', 'too-large', 'fetch-failed']);
for (const skill of catalog.skills) {
  if (slugs.has(skill.slug)) errors.push(`duplicate slug: ${skill.slug}`);
  slugs.add(skill.slug);
  if (!skill.name) errors.push(`${skill.slug}: missing name`);
  if (!statuses.has(skill.content.status)) errors.push(`${skill.slug}: bad content status`);
  if (skill.content.status === 'available') {
    const file = path.join(seed, skill.slug, 'SKILL.md');
    if (!fs.existsSync(file)) errors.push(`${skill.slug}: content marked available but SKILL.md is missing`);
  }
  for (const child of skill.subskills) {
    if (child.status !== 'available') continue;
    const file = path.join(seed, skill.slug, 'subskills', child.name, 'SKILL.md');
    if (!fs.existsSync(file)) errors.push(`${skill.slug}/${child.name}: subskill file missing`);
  }
  if (!skill.license) errors.push(`${skill.slug}: missing license`);
}
const available = catalog.skills.filter((skill) => skill.content.status === 'available').length;
console.log(`catalog ${catalog.skills.length} skills · ${available} offline · ${catalog.skills.length - available} source-only`);
if (errors.length) {
  console.error(errors.slice(0, 30).join('\n'));
  process.exit(1);
}
console.log('skill catalog looks valid');
