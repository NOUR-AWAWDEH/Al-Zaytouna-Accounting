#!/usr/bin/env node
// Full build entry point for `npm run build`.
// 1. Ensures the Rust toolchain (cargo/rustc) is on PATH even when the shell
//    has not loaded the user's PATH (common on Windows after a fresh install).
// 2. Runs `tauri build`, whose `beforeBuildCommand` produces the Vite web build
//    (`npm run build:web`) and then compiles/bundles the Windows PC installer(s)
//    into src-tauri/target/release/bundle/.
//
// Why NSIS is the default bundle: with `webviewInstallMode: offlineInstaller`,
// Tauri's MSI bundler wipes target/release/wix on every build and re-downloads
// the ~295 MB WebView2 offline installer each time (very slow on slow links,
// and the build looks stuck at "Downloading https://go.microsoft.com/fwlink/...").
// The NSIS bundler reuses the persistent cache in %LOCALAPPDATA%\tauri\x64, so
// it builds quickly and still produces a fully offline installer.
//
// `scripts/lib/build-guard.mjs` runs before every build: it stops leftover
// previous builds, closes any app instance launched from src-tauri/target
// (which would lock the exe), cleans partial staging, and takes a build lock.
// If an app is launched from that folder mid-build, this script closes it and
// retries automatically.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { prepareBuild, findRunningTargetApps } from './lib/build-guard.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function ensureRustOnPath() {
  const cargoBin = path.join(os.homedir(), '.cargo', 'bin');
  if (!existsSync(path.join(cargoBin, 'cargo.exe')) && !existsSync(path.join(cargoBin, 'cargo'))) {
    return;
  }
  const current = process.env.PATH || process.env.Path || '';
  const parts = current.split(path.delimiter);
  const already = parts.some((p) => p && path.resolve(p).toLowerCase() === path.resolve(cargoBin).toLowerCase());
  if (!already) {
    const updated = [cargoBin, current].filter(Boolean).join(path.delimiter);
    process.env.PATH = updated;
    if (process.platform === 'win32') process.env.Path = updated;
    console.log(`[build] Added Rust toolchain to PATH: ${cargoBin}`);
  }
}

function main() {
  ensureRustOnPath();

  // Stop any previous/stray build and clear partial staging before starting,
  // so two builds can never collide on the same output files (os error 32).
  prepareBuild(PROJECT_ROOT);

  const check = spawnSync('cargo', ['--version'], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (check.status !== 0) {
    console.error('[build] Rust/cargo not found. Install Rust from https://rustup.rs and reopen the terminal.');
    process.exit(1);
  }

  // Optional bundle target: `nsis` (default, fast cached offline installer),
  // `msi` (re-downloads WebView2 every build, slow) or `all`.
  const requested = (process.argv[2] || 'nsis').toLowerCase();
  const bundles = requested === 'all' ? ['msi', 'nsis'] : [requested];
  if (!bundles.every((b) => b === 'msi' || b === 'nsis')) {
    console.error(`[build] Unknown bundle target "${requested}". Use: nsis, msi, or all.`);
    process.exit(1);
  }
  if (bundles.includes('msi')) {
    console.log('[build] Note: MSI bundling re-downloads the ~295 MB WebView2 offline installer on every build; this can take many minutes on a slow connection.');
  }

  // tauri build runs the Vite production build (via beforeBuildCommand)
  // and then packages the Windows desktop app. If someone launches the app
  // exe straight from src-tauri/target/release during the build, it locks the
  // exe and cargo/bundling fail (os error 5 / os error 32). In that case the
  // guard closes the instance and we automatically retry.
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = spawnSync(
      'npm',
      ['run', 'tauri:build', '--', '--bundles', bundles.join(',')],
      {
        stdio: 'inherit',
        env: process.env,
        shell: process.platform === 'win32',
      },
    );
    if (result.status === 0) {
      process.exit(0);
    }
    const runningApps = findRunningTargetApps(PROJECT_ROOT);
    if (attempt < maxAttempts && runningApps.length > 0) {
      const names = runningApps.map((app) => `${app.Name || 'app'} (pid ${app.ProcessId})`).join(', ');
      console.log(
        `[build] Build was blocked by an app instance running from the target folder: ${names}. ` +
          `Closing it and retrying (attempt ${attempt + 1}/${maxAttempts})...`,
      );
      prepareBuild(PROJECT_ROOT, { force: true });
      continue;
    }
    process.exit(result.status ?? 1);
  }
}

main();
