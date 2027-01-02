#!/usr/bin/env node
// Single-command JSON processor used by the Tauri sidecar and local tooling.
// Reads {"command": "...", "payload": {...}} from stdin (or --payload),
// writes one JSON response line to stdout. Never uses network access.
import { executeCommand } from './index.js';
import { defaultDbPath } from './db/paths.js';
import { AppError, errors } from './errors.js';

const MAX_INPUT_BYTES = 1000000;

async function readStdin() {
  let data = '';
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MAX_INPUT_BYTES) throw errors.payloadTooLarge();
    data += chunk;
  }
  return data.trim();
}

const args = process.argv.slice(2);
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};

const dbPath = getArg('--db') || process.env.AZ_DB_PATH || defaultDbPath();

let response;
try {
  const payloadArg = getArg('--payload');
  const inputText = payloadArg || (await readStdin());
  if (!inputText) throw errors.badRequest();
  if (Buffer.byteLength(inputText, 'utf8') > MAX_INPUT_BYTES) throw errors.payloadTooLarge();
  const request = JSON.parse(inputText);
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw errors.badRequest();
  response = executeCommand(dbPath, request.command, request.payload, {
    accessToken: request.auth?.access_token,
  });
} catch (error) {
  const badRequest = errors.badRequest();
  response = {
    ok: false,
    error: error instanceof AppError
      ? { code: error.code, message_ar: error.messageAr }
      : { code: badRequest.code, message_ar: badRequest.messageAr },
  };
}
process.stdout.write(`${JSON.stringify(response)}\n`);
