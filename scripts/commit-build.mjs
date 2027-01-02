#!/usr/bin/env node
// Runs automatically after a successful `npm run build` (npm "postbuild" hook).
// Safety (Fix 1): this script NEVER stages files itself. It only snapshots
// files a developer has explicitly staged with `git add <paths>`, and it
// refuses to commit if any blocked path (database files, env files, DPAPI
// secret stores, backup folders) is staged. Untracked files are never swept
// into a commit. Never fails the build if Git is unavailable.
import { execFileSync } from 'node:child_process';

function git(args, options = {}) {
  return execFileSync('git', args, { stdio: options.inherit ? 'inherit' : 'pipe', encoding: 'utf8' });
}

const BLOCKED_PATTERNS = [
  /(^|\/)Backup$/,
  /(^|\/)backups\//i,
  /\.sqlite($|-)/i,
  /\.db$/i,
  /\.bak$/i,
  /\.dpapi$/i,
  /(^|\/)auth-secrets/i,
  /(^|\/)\.env($|\.)/i,
  /(^|\/)node_modules\//,
  /(^|\/)dist\//,
  /(^|\/)src-tauri\/target\//,
];

function isBlockedPath(filePath) {
  const normalized = String(filePath).replace(/\\/g, '/');
  if (/(^|\/)\.env\.example$/i.test(normalized)) return false;
  return BLOCKED_PATTERNS.some((pattern) => pattern.test(normalized));
}

function main() {
  try {
    git(['rev-parse', '--is-inside-work-tree']);
  } catch {
    console.log('[build-commit] Git not available or not a repository — skipping snapshot.');
    return;
  }

  // Deliberately no `git add`: only an explicit, human-made staging area is
  // snapshotted, so untracked backups/secrets can never be swept in.
  const staged = git(['diff', '--cached', '--name-only']).trim();
  if (!staged) {
    console.log('[build-commit] No staged changes — skipping snapshot. Stage files explicitly with git add <paths>.');
    return;
  }

  const files = staged.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const blocked = files.filter(isBlockedPath);
  if (blocked.length > 0) {
    console.log(
      `[build-commit] Refusing to snapshot: blocked file(s) staged: ${blocked.join(', ')}. `
      + 'Unstage them with: git restore --staged <path>',
    );
    return;
  }

  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  git(['commit', '-q', '-m', `build: successful build ${stamp}`], { inherit: false });
  const hash = git(['rev-parse', '--short', 'HEAD']).trim();
  console.log(`[build-commit] Committed ${files.length} changed file(s) as ${hash}`);
}

main();
