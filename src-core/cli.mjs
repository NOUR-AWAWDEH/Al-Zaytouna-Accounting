#!/usr/bin/env node
// Single-command JSON processor used by the Tauri sidecar and local tooling.
// Reads {"command": "...", "payload": {...}} from stdin (or --payload),
// writes one JSON response line to stdout. Never uses network access.
import { executeCommand } from './index.js';
import { defaultDbPath } from './db/paths.js';

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.trim();
}

const args = process.argv.slice(2);
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};

const dbPath = getArg('--db') || process.env.AZ_DB_PATH || defaultDbPath();
const payloadArg = getArg('--payload');
const inputText = payloadArg || (await readStdin());

let response;
try {
  if (!inputText) throw new Error('EMPTY_REQUEST');
  const request = JSON.parse(inputText);
  response = executeCommand(dbPath, request.command, request.payload, {
    accessToken: request.auth?.access_token,
  });
} catch (error) {
  response = {
    ok: false,
    error: { code: 'BAD_REQUEST', message_ar: `طلب غير صالح: ${error.message}` },
  };
}
process.stdout.write(`${JSON.stringify(response)}\n`);
