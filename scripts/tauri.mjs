#!/usr/bin/env node
// Runs the local Tauri CLI with the Rust toolchain on PATH.
// A fresh Windows shell often does not have `~/.cargo/bin` yet (installed by
// rustup but not visible until the terminal/session is restarted), so calling
// `tauri build` directly fails with "failed to run cargo metadata ... program
// not found". This wrapper fixes PATH for the child process without requiring
// any global shell change, then forwards all arguments to the project CLI.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

function ensureRustOnPath() {
  const cargoBin = path.join(os.homedir(), '.cargo', 'bin');
  const hasCargo = existsSync(path.join(cargoBin, 'cargo.exe')) || existsSync(path.join(cargoBin, 'cargo'));
  if (!hasCargo) return;

  const current = process.env.PATH || process.env.Path || '';
  const parts = current.split(path.delimiter).filter(Boolean);
  const already = parts.some((p) => path.resolve(p).toLowerCase() === path.resolve(cargoBin).toLowerCase());
  if (!already) {
    const updated = [cargoBin, current].filter(Boolean).join(path.delimiter);
    process.env.PATH = updated;
    if (process.platform === 'win32') process.env.Path = updated;
  }
}

function main() {
  ensureRustOnPath();

  const tauriCli = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'node_modules',
    '@tauri-apps',
    'cli',
    'tauri.js'
  );
  if (!existsSync(tauriCli)) {
    console.error('[tauri] Tauri CLI not found. Run "npm install" first.');
    process.exit(1);
  }

  const result = spawnSync(process.execPath, [tauriCli, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) {
    console.error(`[tauri] ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

main();
