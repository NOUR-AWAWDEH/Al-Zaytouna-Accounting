#!/usr/bin/env node
// Local development bridge for Vite dev mode only.
// In the packaged Tauri app this is replaced by the Rust sidecar invoke command.
import { createServer } from 'node:http';
import { executeCommand } from '../src-core/index.js';
import { defaultDbPath } from '../src-core/db/paths.js';
import { randomBytes } from 'node:crypto';

const PORT = Number(process.env.AZ_BRIDGE_PORT || 47821);
const DB_PATH = process.env.AZ_DB_PATH || defaultDbPath();
// The development bridge is a single long-lived process. Its ephemeral key
// keeps local dev sessions stable while it runs; restarting it signs everyone
// out. Production desktop keys are provided by the Tauri DPAPI adapter.
process.env.AZ_AUTH_SIGNING_KEY ||= randomBytes(32).toString('hex');
// Development-only in-memory refresh token mirror. It survives browser page
// reloads while the bridge is running and is never written to browser storage.
// Restarting the bridge clears it and requires a fresh login.
let devRefreshToken = '';

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, { ok: true, db: DB_PATH });
  }
  // Ephemeral dev-session endpoints: let the browser preview re-read its
  // refresh token after a page reload without using LocalStorage/sessionStorage.
  if (req.method === 'GET' && req.url === '/dev-session/token') {
    return send(res, 200, { ok: true, token: devRefreshToken || null });
  }
  if (req.method === 'POST' && req.url === '/dev-session/token') {
    try {
      const parsed = JSON.parse((await readBody(req)) || '{}');
      devRefreshToken = typeof parsed.token === 'string' ? parsed.token : '';
      return send(res, 200, { ok: true });
    } catch {
      return send(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message_ar: 'طلب غير صالح' } });
    }
  }
  if (req.method === 'POST' && req.url === '/dev-session/clear') {
    devRefreshToken = '';
    return send(res, 200, { ok: true });
  }
  if (req.method !== 'POST' || req.url !== '/api') {
    return send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message_ar: 'المسار غير موجود' } });
  }
  let body = '';
  try {
    body = await readBody(req);
    const { command, payload, auth } = JSON.parse(body);
    return send(res, 200, executeCommand(DB_PATH, command, payload, {
      accessToken: auth?.access_token,
    }));
  } catch (error) {
    return send(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message_ar: `طلب غير صالح: ${error.message}` } });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Al-Zaytouna dev bridge listening on http://127.0.0.1:${PORT}`);
  console.log(`SQLite database: ${DB_PATH}`);
});
