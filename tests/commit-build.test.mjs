import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(PROJECT_ROOT, 'scripts', 'commit-build.mjs');

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zitona-commit-build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  git(dir, ['init']);
  git(dir, ['config', 'user.email', 'test@example.invalid']);
  git(dir, ['config', 'user.name', 'Test']);
  writeFileSync(join(dir, 'initial.txt'), 'initial\n', 'utf8');
  git(dir, ['add', 'initial.txt']);
  git(dir, ['commit', '-q', '-m', 'initial']);
  cpSync(SCRIPT, join(dir, 'commit-build.mjs'));
  return dir;
}

function headFiles(dir) {
  return git(dir, ['show', '--name-only', '--format=', 'HEAD'])
    .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function runScript(dir) {
  return spawnSync(process.execPath, [join(dir, 'commit-build.mjs')], { cwd: dir, encoding: 'utf8' });
}

describe('commit-build staging safety (Fix 1)', () => {
  it('commits only explicitly staged safe files and never sweeps untracked Backup/.env', (t) => {
    const dir = makeRepo(t);
    writeFileSync(join(dir, 'Backup'), 'fake-bytes-not-a-real-database', 'utf8');
    writeFileSync(join(dir, '.env'), 'EXAMPLE_ONLY=not-a-real-secret\n', 'utf8');
    writeFileSync(join(dir, 'safe.txt'), 'safe change\n', 'utf8');
    git(dir, ['add', 'safe.txt']);

    const result = runScript(dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(headFiles(dir), ['safe.txt']);
    const status = git(dir, ['status', '--porcelain']);
    assert.match(status, /\?\? Backup/);
    assert.match(status, /\?\? \.env/);
  });

  it('refuses to commit when a blocked path is staged', (t) => {
    const dir = makeRepo(t);
    writeFileSync(join(dir, 'Backup'), 'fake-bytes-not-a-real-database', 'utf8');
    writeFileSync(join(dir, 'safe.txt'), 'safe change\n', 'utf8');
    git(dir, ['add', 'Backup', 'safe.txt']);
    const before = git(dir, ['rev-parse', 'HEAD']);

    const result = runScript(dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(git(dir, ['rev-parse', 'HEAD']), before);
    assert.match(`${result.stdout}\n${result.stderr}`, /Backup/);
  });
});
