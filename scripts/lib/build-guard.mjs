#!/usr/bin/env node
// Build guard for the Windows Tauri build.
//
// Background: two `tauri build` runs targeting the same project collide on the
// files under `src-tauri/target/release` and the second one fails with
// `The process cannot access the file because it is being used by another
// process. (os error 32)`. A previous run that is still alive (or was left
// orphaned in a background terminal) also keeps locks on the built exe and the
// NSIS staging folder, so every following build fails.
//
// This guard runs before a build starts and guarantees a clean slate:
//   1. If the lock file records a previous build whose process is still alive,
//      terminate that process tree and wait for it to exit.
//   2. Terminate any stray `makensis`/`tauri` process still targeting this
//      project's build output (e.g. started manually in another terminal).
//   3. Close any running app instance launched from `src-tauri/target`
//      (a running dev/release exe locks `al-zaytouna-accounting.exe`, which
//      makes cargo fail with "Access is denied (os error 5)" and the bundler
//      fail with `os error 32`).
//   4. Remove partial NSIS/WiX staging folders left behind by a killed build.
//   5. Write a lock file for this run (released on exit), and export
//      `AZ_BUILD_GUARD_ACTIVE=1` so nested wrapper calls (build-pc -> tauri)
//      do not run the guard a second time.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const isWindows = process.platform === 'win32';
const GUARD_ENV = 'AZ_BUILD_GUARD_ACTIVE';

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function runPowerShell(command) {
  if (!isWindows) return '';
  try {
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  } catch {
    return '';
  }
}

function parseJsonList(text) {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed;
    return parsed ? [parsed] : [];
  } catch {
    return [];
  }
}

function getProcessInfo(pid) {
  if (!pid || pid === process.pid) return null;
  if (!isWindows) {
    try {
      process.kill(pid, 0);
      return { ProcessId: pid, Name: '', CommandLine: '' };
    } catch {
      return null;
    }
  }
  const out = runPowerShell(
    `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}"; ` +
      `if ($p) { [pscustomobject]@{ ProcessId = $p.ProcessId; ParentProcessId = $p.ParentProcessId; Name = $p.Name; CommandLine = $p.CommandLine } | ConvertTo-Json -Compress }`,
  );
  return parseJsonList(out)[0] || null;
}

// Safety check before killing a PID from the lock file: make sure it is really
// a build process and not an unrelated program that happened to reuse the PID.
function looksLikeBuildProcess(info) {
  if (!info) return false;
  const name = String(info.Name || '').toLowerCase();
  const cmd = String(info.CommandLine || '').toLowerCase();
  if (!cmd) return false;
  if (name === 'makensis.exe') return cmd.includes('installer.nsi');
  if (name === 'node.exe' || name === 'cmd.exe') {
    return (
      cmd.includes('tauri') ||
      cmd.includes('build-pc') ||
      cmd.includes('npm-cli.js') && cmd.includes('build')
    );
  }
  return false;
}

function killTree(pid) {
  try {
    if (isWindows) {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // Process already gone — nothing to do.
  }
}

function waitForExit(pid, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!getProcessInfo(pid)) return true;
    sleep(200);
  }
  return !getProcessInfo(pid);
}

// Find stray build processes that target this project's output even if they
// were not started through our wrappers (no lock file). Matches:
//  - makensis compiling this project's installer.nsi (command line contains
//    `<project>\src-tauri\target\release\nsis` or `wix`), and
//  - node running this project's own tauri CLI (`node_modules\@tauri-apps\cli`).
function findStrayBuildProcesses(projectRoot) {
  if (!isWindows) return [];
  const targetRelease = path.join(projectRoot, 'src-tauri', 'target', 'release');
  const nsisDir = path.join(targetRelease, 'nsis');
  const tauriCliDir = path.join(projectRoot, 'node_modules', '@tauri-apps', 'cli');
  const esc = (value) => value.replace(/'/g, "''");
  const ps =
    `$nsis = '${esc(nsisDir)}'; $cli = '${esc(tauriCliDir)}'; $self = ${process.pid}; ` +
    `Get-CimInstance Win32_Process | Where-Object { ` +
    `$_.ProcessId -ne $self -and $_.CommandLine -and (` +
    `($_.Name -eq 'makensis.exe' -and $_.CommandLine -like ('*' + $nsis + '*')) -or ` +
    `($_.Name -eq 'node.exe' -and $_.CommandLine -like ('*' + $cli + '*'))` +
    `) } | ForEach-Object { [pscustomobject]@{ ProcessId = $_.ProcessId; Name = $_.Name; CommandLine = $_.CommandLine } } | ConvertTo-Json -Compress`;
  return parseJsonList(runPowerShell(ps));
}

// App instances started directly from the project's target folder (e.g. the
// user double-clicked target/release/<app>.exe to test the build). Those hold
// the built exe open and must be closed before cargo/bundling can replace it.
export function findRunningTargetApps(projectRoot) {
  if (!isWindows) return [];
  const targetDir = path.join(projectRoot, 'src-tauri', 'target');
  const esc = (value) => value.replace(/'/g, "''");
  const ps =
    `$target = '${esc(targetDir)}'; $self = ${process.pid}; ` +
    `Get-CimInstance Win32_Process | Where-Object { ` +
    `$_.ProcessId -ne $self -and $_.ExecutablePath -and ` +
    `$_.ExecutablePath.StartsWith($target, [System.StringComparison]::OrdinalIgnoreCase)` +
    ` } | ForEach-Object { [pscustomobject]@{ ProcessId = $_.ProcessId; Name = $_.Name; ExecutablePath = $_.ExecutablePath } } | ConvertTo-Json -Compress`;
  return parseJsonList(runPowerShell(ps));
}

function closeProcess(pid) {
  // Try a graceful close first (WM_CLOSE for GUI apps), then kill the tree.
  try {
    if (isWindows) {
      execFileSync('taskkill.exe', ['/PID', String(pid)], { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {
    // Possibly already gone.
  }
  if (waitForExit(pid, 3000)) return;
  killTree(pid);
  waitForExit(pid, 5000);
}

function lockFilePath(projectRoot) {
  return path.join(projectRoot, 'src-tauri', 'target', '.build-guard.json');
}

/**
 * Prepare a clean build environment. Returns a `release()` function.
 * Nested calls (env flag already set) are no-ops.
 */
export function prepareBuild(projectRoot, { force = false } = {}) {
  if (!force && process.env[GUARD_ENV] === '1') {
    return () => {};
  }

  const targetDir = path.join(projectRoot, 'src-tauri', 'target');
  mkdirSync(targetDir, { recursive: true });
  const lockPath = lockFilePath(projectRoot);

  // 1. Previous build still running (or stale lock left by a killed process).
  if (existsSync(lockPath)) {
    let lock = null;
    try {
      lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    } catch {
      lock = null;
    }
    if (lock && lock.pid) {
      const info = getProcessInfo(lock.pid);
      if (info && looksLikeBuildProcess(info)) {
        console.log(
          `[build-guard] A previous build is still running (pid ${lock.pid}); stopping it to avoid file lock conflicts...`,
        );
        killTree(lock.pid);
        waitForExit(lock.pid);
      } else if (info) {
        console.log(
          `[build-guard] Ignoring stale build lock (pid ${lock.pid} is not a build process).`,
        );
      }
    }
    try {
      rmSync(lockPath, { force: true });
    } catch {
      // Ignore.
    }
  }

  // 2. Stray build processes for this project not covered by the lock.
  const stray = findStrayBuildProcesses(projectRoot);
  for (const proc of stray) {
    console.log(
      `[build-guard] Stopping stray build process ${proc.Name || ''} (pid ${proc.ProcessId}).`,
    );
    killTree(proc.ProcessId);
  }
  if (stray.length > 0) {
    sleep(500);
  }

  // 3. Close app instances running from this project's target folder, since
  //    they keep the built exe locked (cargo: os error 5, bundler: os error 32).
  const runningApps = findRunningTargetApps(projectRoot);
  for (const app of runningApps) {
    console.log(
      `[build-guard] Closing running app instance from target folder ${app.Name || ''} (pid ${app.ProcessId}).`,
    );
    closeProcess(app.ProcessId);
  }

  // 4. Remove partial bundler staging left behind by an interrupted build.
  for (const staging of ['nsis', 'wix']) {
    const dir = path.join(targetDir, 'release', staging);
    if (existsSync(dir)) {
      try {
        rmSync(dir, { recursive: true, force: true });
        console.log(`[build-guard] Cleaned partial staging folder: ${staging}`);
      } catch {
        // Best effort; the bundler recreates it.
      }
    }
  }

  // 5. Take the lock and mark child processes so they skip the guard.
  try {
    writeFileSync(
      lockPath,
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), args: process.argv.slice(2) }),
    );
  } catch {
    // Non-fatal.
  }
  process.env[GUARD_ENV] = '1';

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      const current = JSON.parse(readFileSync(lockPath, 'utf8'));
      if (current && current.pid === process.pid) {
        rmSync(lockPath, { force: true });
      }
    } catch {
      // Lock already gone.
    }
  };
  process.on('exit', release);
  process.on('SIGINT', () => {
    release();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    release();
    process.exit(143);
  });

  return release;
}
