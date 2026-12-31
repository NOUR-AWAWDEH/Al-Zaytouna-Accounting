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
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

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
  // and then packages the Windows desktop app.
  const result = spawnSync(
    'npm',
    ['run', 'tauri:build', '--', '--bundles', bundles.join(',')],
    {
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32',
    },
  );
  process.exit(result.status ?? 1);
}

main();
