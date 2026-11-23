import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const standalone = path.join(root, '.next', 'standalone');
const staticDir = path.join(root, '.next', 'static');
const publicDir = path.join(root, 'public');
const out = path.join(root, 'src-tauri', 'resources', 'server');

if (!fs.existsSync(standalone)) {
  console.error('Missing .next/standalone — run `pnpm build` first.');
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(standalone, out, { recursive: true });

// Next copies env files and anything the tracer saw in the project root into
// standalone. Never ship developer secrets or the local database.
for (const name of [
  '.env',
  '.env.local',
  '.env.development',
  '.keizbot',
  'src',
  'scripts',
  'src-tauri',
  'skills',
]) {
  fs.rmSync(path.join(out, name), { recursive: true, force: true });
}

if (fs.existsSync(staticDir)) {
  fs.cpSync(staticDir, path.join(out, '.next', 'static'), { recursive: true });
}
if (fs.existsSync(publicDir)) {
  fs.cpSync(publicDir, path.join(out, 'public'), { recursive: true });
}

// Full offline skill seed. The metadata is compiled into the client bundle;
// these instruction files stay server-only and are read by load_skill.
const skillSeed = path.join(root, 'skills', 'seed');
if (fs.existsSync(skillSeed)) {
  fs.cpSync(skillSeed, path.join(out, 'skills', 'seed'), { recursive: true });
}
const attribution = path.join(root, 'skills', 'ATTRIBUTION.md');
if (fs.existsSync(attribution)) {
  fs.cpSync(attribution, path.join(out, 'skills', 'ATTRIBUTION.md'));
}

// pnpm's symlinked store sometimes defeats Next's file tracer for transitive
// runtime deps (notably @swc/helpers required by next/dist CJS files). Copy any
// that are missing at the top level so the standalone server can boot.
function ensureModule(name) {
  const target = path.join(out, 'node_modules', name);
  if (fs.existsSync(target)) return;
  const candidates = [path.join(root, 'node_modules', name)];
  // pnpm keeps a package's transitive deps as siblings of its real path under
  // .pnpm, not at the project root. Resolve through next to find them.
  try {
    const nextReal = fs.realpathSync(path.join(root, 'node_modules', 'next'));
    candidates.push(path.join(path.dirname(nextReal), name));
  } catch {
    // next is not installed; nothing to copy.
  }
  const source = candidates.find((candidate) => fs.existsSync(candidate));
  if (!source) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(fs.realpathSync(source), target, { recursive: true });
  console.log(`added missing module: ${name}`);
}

for (const name of ['@swc/helpers', '@next/env']) ensureModule(name);

// Tauri's resource copier dereferences symlinks. pnpm's store relies on those
// links to keep each package's dependency versions scoped. Rewrite every
// absolute link into a portable relative link, then patch the app resources
// after bundling (scripts/patch-app-resources.mjs) so Node sees the real pnpm
// graph instead of a broken dereferenced copy.
function portabilizeSymlinks(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      const link = fs.readlinkSync(target);
      if (!path.isAbsolute(link)) continue;
      let mapped = null;
      if (link === standalone || link.startsWith(`${standalone}${path.sep}`)) {
        mapped = path.join(out, path.relative(standalone, link));
      } else if (link === root || link.startsWith(`${root}${path.sep}`)) {
        const candidate = path.join(out, path.relative(root, link));
        if (fs.existsSync(candidate)) mapped = candidate;
      }
      if (!mapped) continue;
      fs.unlinkSync(target);
      fs.symlinkSync(path.relative(path.dirname(target), mapped), target);
    } else if (entry.isDirectory()) {
      portabilizeSymlinks(target);
    }
  }
}

portabilizeSymlinks(out);

// The bundled Node runtime must match the native ABI of any dependency Next
// traced into standalone. node:sqlite is built in, so there is no rebuild step.
const node = path.join(out, 'node');
fs.copyFileSync(process.execPath, node);
fs.chmodSync(node, 0o755);

const size = (dir) => {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) total += size(target);
    else total += fs.statSync(target).size;
  }
  return total;
};

console.log(`packaged server -> ${path.relative(root, out)} (${(size(out) / 1024 / 1024).toFixed(1)} MB)`);
