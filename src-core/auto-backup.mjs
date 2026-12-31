#!/usr/bin/env node
// Entry point for the Windows Task Scheduler daily-backup job.
// Runs the same core `run_scheduled_backup` command as the app's startup
// catch-up (which internally reuses create_backup in services/backup.js),
// then prints one JSON line. The result is also persisted in the database
// settings and recorded in process_log, so the app can show it in the
// Arabic Settings screen.
// Usage: node auto-backup.mjs [--db <path>] [--now <ISO datetime>]
// Never uses network access.
import { executeCommand } from './index.js';
import { defaultDbPath } from './db/paths.js';

const args = process.argv.slice(2);
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : null;
};

const dbPath = getArg('--db') || process.env.AZ_DB_PATH || defaultDbPath();
const now = getArg('--now');
const payload = now ? { now } : {};

const result = executeCommand(dbPath, 'run_scheduled_backup', payload);
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exitCode = result.ok ? 0 : 1;
