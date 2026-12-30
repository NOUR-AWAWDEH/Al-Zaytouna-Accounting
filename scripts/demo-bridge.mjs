#!/usr/bin/env node
// Starts the local dev bridge against the separate 2026 demo database.
import { dirname, resolve } from 'node:path';
import { defaultDbPath } from '../src-core/db/paths.js';

process.env.AZ_DB_PATH = resolve(dirname(defaultDbPath()), 'al-zaytouna-demo-2026.sqlite');
await import('../server/dev-bridge.mjs');
