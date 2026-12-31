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

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, { ok: true, db: DB_PATH });
  }
  if (req.method !== 'POST' || req.url !== '/api') {
    return send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message_ar: 'المسار غير موجود' } });
  }
  let body = '';
  try {
    for await (const chunk of req) body += chunk;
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
