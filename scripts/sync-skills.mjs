import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const SITEMAP = 'https://agenticskills.io/sitemap.xml';
const CATALOG_PATH = path.join(ROOT, 'src', 'lib', 'skills', 'catalog.json');
const SEED_DIR = path.join(ROOT, 'skills', 'seed');
const ATTRIBUTION_PATH = path.join(ROOT, 'skills', 'ATTRIBUTION.md');
const BASE = 'https://agenticskills.io';
const CONCURRENCY = 6;
const MAX_CONTENT_BYTES = 2 * 1024 * 1024;

const REDISTRIBUTABLE = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Unlicense',
  'CC0-1.0',
  'CC-BY-4.0',
  'CC-BY-3.0',
  'MPL-2.0',
]);

function unescapeRsc(value) {
  return JSON.parse(`"${value.replaceAll('\n', '\\n').replaceAll('\r', '\\r')}"`);
}

function jsonValue(scope, key, fallback) {
  const re = new RegExp(`\\\\"${key}\\\\":([^,}\\]\\\\]+|\\[(?:[^\\]\\\\]|\\\\.)*\\]|\\{(?:[^}\\\\]|\\\\.)*\\})`, 's');
  const match = scope.match(re);
  if (!match) return fallback;
  try {
    return JSON.parse(unescapeRsc(match[1]));
  } catch {
    return fallback;
  }
}

function jsonString(scope, key) {
  const re = new RegExp(`\\\\"${key}\\\\":\\\\"((?:[^"\\\\]|\\\\.)*?)\\\\"`, 's');
  const match = scope.match(re);
  if (!match) return undefined;
  try {
    return unescapeRsc(match[1]);
  } catch {
    return undefined;
  }
}

function currentSkillObject(html, slug) {
  const marker = '\\"skill\\":{';
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) throw new Error('skill payload not found');
  const start = markerIndex + marker.length - 1;
  const markers = ['\\"related\\":[', '\\"skillContent\\"', '\\"skillBundle\\"']
    .map((needle) => html.indexOf(needle, start))
    .filter((index) => index > 0);
  const endMarker = markers.length ? Math.min(...markers) : html.length;
  const end = html.lastIndexOf('}', endMarker) + 1;
  if (end <= start) throw new Error('skill object end not found');
  const raw = html.slice(start, end);
  return JSON.parse(unescapeRsc(raw));
}

function bundleObject(html, startIndex) {
  const marker = '\\"skillBundle\\":{';
  const at = html.indexOf(marker, startIndex);
  if (at < 0) return undefined;
  const start = at + marker.length - 1;
  const endMarker = html.indexOf('}],\\"$L', start);
  if (endMarker < 0) return undefined;
  const raw = html.slice(start, endMarker);
  try {
    return JSON.parse(unescapeRsc(raw));
  } catch {
    return undefined;
  }
}

function normalizeLicense(value) {
  return (value ?? '').trim();
}

function canShip(license) {
  return REDISTRIBUTABLE.has(normalizeLicense(license));
}

async function fetchText(url, timeout = 30_000) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(timeout),
        headers: { 'User-Agent': 'keizbot-skill-sync/1.0' },
      });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
}

function rawUrl(url) {
  if (!url) return null;
  if (url.startsWith('https://raw.githubusercontent.com/')) return url;
  const match = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^/]+)\/(.+)$/);
  if (!match) return null;
  return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}/${match[4]}`;
}

function safeSegment(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'skill';
}

async function parseSkill(slug) {
  const sourceUrl = `${BASE}/skills/${slug}`;
  const html = await fetchText(sourceUrl);
  const skill = currentSkillObject(html, slug);
  const bundle = bundleObject(html, html.indexOf('\\"skill\\":{'));
  const license = normalizeLicense(skill.license);
  const distributable = canShip(license);
  const contentUrl = rawUrl(skill.skillMdUrl);
  const content = {
    status: 'missing',
    bytes: 0,
    files: [],
    subskills: [],
  };

  if (distributable && contentUrl) {
    try {
      const markdown = await fetchText(contentUrl);
      if (Buffer.byteLength(markdown, 'utf8') <= MAX_CONTENT_BYTES) {
        content.status = 'available';
        content.bytes = Buffer.byteLength(markdown, 'utf8');
        content.files.push({ path: 'SKILL.md', bytes: content.bytes });
        content.markdown = markdown;
      } else {
        content.status = 'too-large';
      }
    } catch {
      content.status = 'fetch-failed';
    }
  } else if (!distributable) {
    content.status = 'license';
  }

  const subskills = [];
  if (bundle?.subSkills?.length) {
    for (const child of bundle.subSkills) {
      const childLicense = normalizeLicense(skill.license);
      const childUrl = rawUrl(child.githubUrl);
      const childContent = {
        name: child.name,
        description: child.description ?? '',
        path: child.path ?? '',
        sourceUrl: child.githubUrl ?? '',
        license: childLicense,
        status: 'missing',
        bytes: 0,
      };
      if (distributable && childUrl) {
        try {
          const markdown = await fetchText(childUrl);
          if (Buffer.byteLength(markdown, 'utf8') <= MAX_CONTENT_BYTES) {
            childContent.status = 'available';
            childContent.bytes = Buffer.byteLength(markdown, 'utf8');
            childContent.markdown = markdown;
          } else {
            childContent.status = 'too-large';
          }
        } catch {
          childContent.status = 'fetch-failed';
        }
      } else if (!distributable) {
        childContent.status = 'license';
      }
      subskills.push(childContent);
    }
  }

  return {
    slug,
    name: skill.name,
    description: skill.description ?? '',
    longDescription: skill.longDescription ?? skill.description ?? '',
    author: {
      name: skill.author?.name ?? 'Unknown',
      username: skill.author?.username ?? '',
      url: skill.author?.url ?? '',
    },
    category: skill.category ?? 'Other',
    tags: Array.isArray(skill.tags) ? skill.tags : [],
    platforms: Array.isArray(skill.platforms) ? skill.platforms : [],
    quality: skill.quality ?? '',
    official: Boolean(skill.isOfficial),
    featured: Boolean(skill.isFeatured),
    license,
    licenseUrl: skill.licenseUrl ?? '',
    githubUrl: skill.githubUrl ?? '',
    sourceUrl,
    installCommand: skill.installCommand ?? '',
    marketplaceCommand: skill.marketplaceCommand ?? '',
    addedAt: skill.addedAt ?? '',
    lastUpdated: skill.lastUpdated ?? '',
    price: skill.price ?? '',
    content,
    subskills,
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function writeContent(entry) {
  const dir = path.join(SEED_DIR, safeSegment(entry.slug));
  if (entry.content.status === 'available' && entry.content.markdown) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), entry.content.markdown);
  }
  for (const child of entry.subskills) {
    if (child.status !== 'available' || !child.markdown) continue;
    const childDir = path.join(dir, 'subskills', safeSegment(child.name));
    fs.mkdirSync(childDir, { recursive: true });
    fs.writeFileSync(path.join(childDir, 'SKILL.md'), child.markdown);
  }
  const { markdown: _rootMarkdown, ...rootContent } = entry.content;
  entry.content = rootContent;
  entry.subskills = entry.subskills.map((child) => {
    const { markdown: _childMarkdown, ...rest } = child;
    return rest;
  });
}

function writeAttribution(entries) {
  const lines = [
    '# Skill catalog attribution',
    '',
    'Catalog metadata and redistributable instruction files are derived from the',
    `AgenticSkills directory (${BASE}). Skills remain the property of their authors.`,
    'Content is bundled only for licenses that permit redistribution. Entries with',
    'other or missing licenses remain source-only and are not copied into this build.',
    '',
    '## Included content',
    '',
  ];
  for (const entry of entries) {
    if (entry.content.status !== 'available') continue;
    lines.push(
      `- **${entry.name}** by ${entry.author.name} — ${entry.license} — ${entry.sourceUrl}`,
    );
    for (const child of entry.subskills) {
      if (child.status === 'available') {
        lines.push(`  - ${child.name} — ${entry.license} — ${child.sourceUrl}`);
      }
    }
  }
  fs.writeFileSync(ATTRIBUTION_PATH, `${lines.join('\n')}\n`);
}


function installSpec(command) {
  const match = command.match(/^npx skills add\s+(.+)$/);
  if (!match) return null;
  const spec = match[1].trim().split(/\s+/)[0];
  const at = spec.lastIndexOf('@');
  const slash = spec.lastIndexOf('/');
  if (at > slash) return { source: spec.slice(0, at), skill: spec.slice(at + 1) };
  return { source: spec, skill: null };
}

function readSkillFolder(folder) {
  const skillFile = path.join(folder, 'SKILL.md');
  if (!fs.existsSync(skillFile)) return null;
  const markdown = fs.readFileSync(skillFile, 'utf8');
  const files = [];
  const walk = (dir, prefix = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (!entry.isSymbolicLink()) files.push({ path: rel, bytes: fs.statSync(full).size });
    }
  };
  walk(folder);
  return { markdown, files, bytes: Buffer.byteLength(markdown, 'utf8') };
}

function copySkillFolder(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, dereference: true });
}

function setSingleContent(entry, folder) {
  const read = readSkillFolder(folder);
  if (!read) return false;
  const target = path.join(SEED_DIR, safeSegment(entry.slug));
  fs.rmSync(target, { recursive: true, force: true });
  copySkillFolder(folder, target);
  entry.content.status = 'available';
  entry.content.bytes = read.bytes;
  entry.content.files = read.files;
  entry.content.markdown = read.markdown;
  return true;
}

function setBundleContent(entry, folders) {
  const target = path.join(SEED_DIR, safeSegment(entry.slug));
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  const subskills = [];
  for (const folder of folders) {
    const read = readSkillFolder(folder);
    if (!read) continue;
    const name = path.basename(folder);
    const subTarget = path.join(target, 'subskills', safeSegment(name));
    copySkillFolder(folder, subTarget);
    subskills.push({
      name,
      description: '',
      path: `subskills/${safeSegment(name)}`,
      sourceUrl: entry.githubUrl,
      license: entry.license,
      status: 'available',
      bytes: read.bytes,
    });
  }
  if (!subskills.length) return false;
  const index = [
    `# ${entry.name}`,
    '',
    entry.longDescription || entry.description,
    '',
    '## Subskills',
    '',
    ...subskills.map((skill) => `- ${skill.name}`),
    '',
    `Load a subskill with load_skill("${entry.name} / <subskill>").`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(target, 'SKILL.md'), index);
  entry.content.status = 'available';
  entry.content.bytes = Buffer.byteLength(index, 'utf8');
  entry.content.files = [{ path: 'SKILL.md', bytes: entry.content.bytes }];
  entry.content.markdown = index;
  entry.subskills = subskills;
  return true;
}

function runCli(folder, source, skill) {
  const args = ['-y', 'skills@1.7.4', 'add', source];
  if (skill) args.push('--skill', skill);
  else args.push('--skill', '*');
  args.push('-a', 'opencode', '--copy', '-y');
  execFileSync('npx', args, {
    cwd: folder,
    env: { ...process.env, DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1' },
    stdio: 'pipe',
    timeout: 180_000,
  });
  const skillsDir = path.join(folder, '.agents', 'skills');
  if (!fs.existsSync(skillsDir)) return [];
  return fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(skillsDir, entry.name))
    .filter((entry) => fs.existsSync(path.join(entry, 'SKILL.md')));
}

async function materializeWithCli(entry) {
  if (!canShip(entry.license)) return false;
  const spec = installSpec(entry.installCommand);
  if (!spec) return false;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'keiz-skills-'));
  try {
    const folders = runCli(temp, spec.source, spec.skill);
    if (folders.length === 1) return setSingleContent(entry, folders[0]);
    if (folders.length > 1) return setBundleContent(entry, folders);
  } catch (error) {
    console.warn(`  cli failed for ${entry.slug}: ${String(error.message).slice(0, 160)}`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return false;
}

function githubParts(value) {
  if (!value) return null;
  const tree = value.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:tree|blob)\/([^/]+)\/?(.*)$/);
  if (tree) return { owner: tree[1], repo: tree[2], ref: tree[3], prefix: tree[4].replace(/\/$/, '') };
  const root = value.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/?$/);
  if (root) return { owner: root[1], repo: root[2], ref: 'main', prefix: '' };
  return null;
}

async function githubSkillFiles(entry) {
  if (!canShip(entry.license)) return [];
  const parts = githubParts(entry.githubUrl);
  if (!parts) return [];
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const headers = token ? { Authorization: `Bearer ${token}`, 'User-Agent': 'keizbot-skill-sync' } : { 'User-Agent': 'keizbot-skill-sync' };
  try {
    let data = null;
    for (const ref of [parts.ref, 'main', 'master']) {
      try {
        const response = await fetch(
          `https://api.github.com/repos/${parts.owner}/${parts.repo}/git/trees/${ref}?recursive=1`,
          { headers, signal: AbortSignal.timeout(30_000) },
        );
        if (!response.ok) continue;
        const payload = await response.json();
        if (payload?.tree) {
          data = payload;
          parts.ref = ref;
          break;
        }
      } catch {
        // Try the next common branch name.
      }
    }
    if (!data) return [];
    const files = (data.tree ?? []).filter(
      (item) =>
        item.type === 'blob' &&
        /(^|\/)SKILL\.md$/.test(item.path) &&
        (!parts.prefix || item.path.startsWith(`${parts.prefix}/`)),
    );
    const result = [];
    for (const file of files) {
      try {
        const raw = await fetchText(
          `https://raw.githubusercontent.com/${parts.owner}/${parts.repo}/${parts.ref}/${file.path}`,
        );
        if (Buffer.byteLength(raw, 'utf8') <= MAX_CONTENT_BYTES) {
          result.push({ path: file.path, markdown: raw });
        }
      } catch {
        // Ignore one unreadable file and keep the rest of the bundle.
      }
    }
    return result;
  } catch {
    return [];
  }
}


function gitRepoParts(value) {
  if (!value) return null;
  const tree = value.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:tree|blob)\/([^/]+)\/?(.*)$/);
  if (tree) return { owner: tree[1], repo: tree[2], ref: tree[3], prefix: tree[4].replace(/\/$/, '') };
  const root = value.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/?$/);
  if (root) return { owner: root[1], repo: root[2], ref: 'main', prefix: '' };
  return null;
}

function findSkillFolders(root, prefix = '') {
  const folders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'SKILL.md') folders.push(path.dirname(full));
    }
  };
  walk(root);
  return folders.filter((folder) => {
    if (!prefix) return true;
    const rel = path.relative(root, folder).split(path.sep).join('/');
    return rel === prefix || rel.startsWith(`${prefix}/`);
  });
}

async function materializeWithGit(entry) {
  if (!canShip(entry.license)) return false;
  const parts = gitRepoParts(entry.githubUrl);
  if (!parts) return false;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'keiz-git-skills-'));
  try {
    const repo = `https://github.com/${parts.owner}/${parts.repo}.git`;
    let cloned = false;
    for (const args of [
      ['clone', '--depth', '1', '--branch', parts.ref, repo, temp],
      ['clone', '--depth', '1', repo, temp],
    ]) {
      if (cloned) break;
      try {
        execFileSync('git', args, { stdio: 'pipe', timeout: 180_000 });
        cloned = true;
      } catch {
        fs.rmSync(temp, { recursive: true, force: true });
        fs.mkdirSync(temp, { recursive: true });
      }
    }
    if (!cloned) return false;
    const folders = findSkillFolders(temp, parts.prefix);
    if (folders.length === 1) return setSingleContent(entry, folders[0]);
    if (folders.length > 1) return setBundleContent(entry, folders);
  } catch (error) {
    console.warn(`  git failed for ${entry.slug}: ${String(error.message).slice(0, 160)}`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return false;
}

function recoverContent(entries) {
  for (const entry of entries) {
    if (entry.content.status === 'available' || !canShip(entry.license)) continue;
    const root = path.join(SEED_DIR, safeSegment(entry.slug));
    const file = path.join(root, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const markdown = fs.readFileSync(file, 'utf8');
    entry.content.status = 'available';
    entry.content.bytes = Buffer.byteLength(markdown, 'utf8');
    entry.content.files = [{ path: 'SKILL.md', bytes: entry.content.bytes }];
    const subsDir = path.join(root, 'subskills');
    if (fs.existsSync(subsDir)) {
      entry.subskills = fs
        .readdirSync(subsDir, { withFileTypes: true })
        .filter((item) => item.isDirectory() && fs.existsSync(path.join(subsDir, item.name, 'SKILL.md')))
        .map((item) => {
          const child = path.join(subsDir, item.name, 'SKILL.md');
          return {
            name: item.name,
            description: '',
            path: `subskills/${item.name}`,
            sourceUrl: entry.githubUrl,
            license: entry.license,
            status: 'available',
            bytes: fs.statSync(child).size,
          };
        });
    }
  }
}

async function materializeMissing(entry) {
  if (entry.content.status === 'available') return entry;
  if (!canShip(entry.license)) return entry;
  if (await materializeWithCli(entry)) return entry;
  if (await materializeWithGit(entry)) return entry;
  const files = await githubSkillFiles(entry);
  if (!files.length) return entry;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'keiz-gh-skills-'));
  try {
    const folders = [];
    for (const file of files) {
      const folder = path.join(temp, path.dirname(file.path));
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'SKILL.md'), file.markdown);
      folders.push(folder);
    }
    if (folders.length === 1) setSingleContent(entry, folders[0]);
    else setBundleContent(entry, folders);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return entry;
}

async function main() {
  console.log('fetching AgenticSkills sitemap...');
  const sitemap = await fetchText(SITEMAP);
  const slugs = [...sitemap.matchAll(/<loc>https:\/\/agenticskills\.io\/skills\/([^<]+)<\/loc>/g)].map(
    (match) => decodeURIComponent(match[1]),
  );
  console.log(`skills found: ${slugs.length}`);

  const entries = await mapLimit(slugs, CONCURRENCY, async (slug, index) => {
    try {
      const entry = await parseSkill(slug);
      console.log(
        `${index + 1}/${slugs.length} ${slug} · ${entry.content.status} · ${entry.license || 'no license'}`,
      );
      return entry;
    } catch (error) {
      console.warn(`${index + 1}/${slugs.length} ${slug} failed: ${error.message}`);
      return {
        slug,
        name: slug,
        description: '',
        longDescription: '',
        author: { name: 'Unknown', username: '', url: '' },
        category: 'Other',
        tags: [],
        platforms: [],
        quality: '',
        official: false,
        featured: false,
        license: '',
        licenseUrl: '',
        githubUrl: '',
        sourceUrl: `${BASE}/skills/${slug}`,
        installCommand: '',
        marketplaceCommand: '',
        addedAt: '',
        lastUpdated: '',
        price: '',
        content: { status: 'fetch-failed', bytes: 0, files: [], subskills: [] },
        subskills: [],
      };
    }
  });

  recoverContent(entries);
  console.log('materializing missing skill content...');
  await mapLimit(
    entries.filter((entry) => entry.content.status !== 'available'),
    2,
    async (entry) => {
      await materializeMissing(entry);
      console.log(`  ${entry.slug} · ${entry.content.status}`);
    },
  );
  recoverContent(entries);

  entries.sort((a, b) => a.name.localeCompare(b.name));
  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  fs.mkdirSync(SEED_DIR, { recursive: true });
  for (const entry of entries) writeContent(entry);
  writeAttribution(entries);

  const snapshot = {
    source: BASE,
    sourceVersion: 'v1.7.0',
    syncedAt: new Date().toISOString(),
    count: entries.length,
    skills: entries,
  };
  fs.writeFileSync(CATALOG_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`wrote ${entries.length} skills to ${path.relative(ROOT, CATALOG_PATH)}`);
  console.log(
    `content available: ${entries.filter((entry) => entry.content.status === 'available').length}`,
  );
  console.log(
    `source-only: ${entries.filter((entry) => entry.content.status !== 'available').length}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
