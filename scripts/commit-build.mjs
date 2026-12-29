#!/usr/bin/env node
// Runs automatically after a successful `npm run build` (npm "postbuild" hook).
// Creates a Git commit snapshot of the project whenever the build succeeds and
// there are uncommitted changes. Never fails the build if Git is unavailable.
import { execFileSync } from 'node:child_process';

function git(args, options = {}) {
  return execFileSync('git', args, { stdio: options.inherit ? 'inherit' : 'pipe', encoding: 'utf8' });
}

function main() {
  try {
    git(['rev-parse', '--is-inside-work-tree']);
  } catch {
    console.log('[build-commit] Git not available or not a repository — skipping snapshot.');
    return;
  }

  git(['add', '-A']);
  const staged = git(['diff', '--cached', '--name-only']).trim();
  if (!staged) {
    console.log('[build-commit] No changes since last commit — nothing to snapshot.');
    return;
  }

  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  git(['commit', '-q', '-m', `build: successful build ${stamp}`], { inherit: false });
  const files = staged.split(/\r?\n/).length;
  const hash = git(['rev-parse', '--short', 'HEAD']).trim();
  console.log(`[build-commit] Committed ${files} changed file(s) as ${hash}`);
}

main();
