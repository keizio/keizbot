import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const source = path.join(root, 'src-tauri', 'resources', 'server');
const app = path.join(
  root,
  'src-tauri',
  'target',
  'release',
  'bundle',
  'macos',
  'keizbot.app',
);
const target = path.join(app, 'Contents', 'Resources', 'resources', 'server');

if (!fs.existsSync(source)) {
  console.error('Missing src-tauri/resources/server — run `pnpm package:server` first.');
  process.exit(1);
}
if (!fs.existsSync(target)) {
  console.log('No macOS app bundle to patch.');
  process.exit(0);
}

// Tauri dereferences resource symlinks while bundling. Restore the pnpm graph
// with rsync so Node can resolve each package inside its real .pnpm context.
execFileSync('rsync', ['-a', '--delete', `${source}/`, `${target}/`], { stdio: 'inherit' });

// Replacing resources invalidates the ad-hoc signature. Signing is best-effort;
// a local launch still works, but a fresh signature avoids Gatekeeper warnings.
try {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  console.log('patched app resources and signed the bundle');
} catch {
  console.warn('patched app resources; ad-hoc signing failed');
}
