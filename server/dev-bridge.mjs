#!/usr/bin/env node
// Local development bridge for Vite dev mode only.
// In the packaged Tauri app this is replaced by the Rust sidecar invoke command.
//
// Security (Fix 2): every endpoint requires a random per-run secret
// (`x-az-dev-bridge-secret` header). The browser frontend never sees the
// secret: it talks to the Vite origin, and the Vite dev proxy injects the
// header server-side (see vite.config.js). The secret is generated fresh on
// each bridge start (or taken from AZ_DEV_BRIDGE_SECRET when the developer
// sets the same value for both processes) and handed to Vite through a
// per-user temp file (AZ_DEV_BRIDGE_SECRET_FILE overrides its location).
// Only the local Vite origin is allowed by CORS. This file is development
// tooling only and is never shipped in the packaged Tauri app.
import { createServer } from 'node:http';
import { executeCommand } from '../src-core/index.js';
import { defaultDbPath } from '../src-core/db/paths.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.AZ_BRIDGE_PORT || 47821);
const DB_PATH = process.env.AZ_DB_PATH || defaultDbPath();
// The development bridge is a single long-lived process. Its ephemeral key
// keeps local dev sessions stable while it runs; restarting it signs everyone
// out. Production desktop keys are provided by the Tauri DPAPI adapter.
process.env.AZ_AUTH_SIGNING_KEY ||= randomBytes(32).toString('hex');

const ALLOWED_ORIGINS = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
const SECRET_FILE = process.env.AZ_DEV_BRIDGE_SECRET_FILE
  || join(tmpdir(), 'alzaytouna-dev-bridge.secret');
const envSecret = (process.env.AZ_DEV_BRIDGE_SECRET || '').trim();
const DEV_BRIDGE_SECRET = envSecret.length >= 32
  ? envSecret
  : randomBytes(32).toString('hex');
if (envSecret.length < 32) {
  try {
    writeFileSync(SECRET_FILE, DEV_BRIDGE_SECRET, { encoding: 'utf8', mode: 0o600 });
  } catch {
    console.warn(`[dev-bridge] Could not write the per-run secret file (${SECRET_FILE}); the Vite proxy will not be able to authenticate.`);
  }
  process.on('exit', () => {
    try {
      if (existsSync(SECRET_FILE) && readFileSync(SECRET_FILE, 'utf8').trim() === DEV_BRIDGE_SECRET) {
        unlinkSync(SECRET_FILE);
      }
    } catch { /* best effort */ }
  });
}

// Development-only in-memory refresh token mirror. It survives browser page
// reloads while the bridge is running and is never written to browser storage.
// Restarting the bridge clears it and requires a fresh login. Access to it is
// protected by the per-run secret + Vite-origin checks below.
let devRefreshToken = '';

function secretMatches(candidate) {
  if (typeof candidate !== 'string' || candidate.length === 0) return false;
  const actual = createHash('sha256').update(candidate).digest();
  const expected = createHash('sha256').update(DEV_BRIDGE_SECRET).digest();
  return timingSafeEqual(actual, expected);
}

function originAllowed(req) {
  const origin = req.headers.origin;
  return !origin || ALLOWED_ORIGINS.has(origin);
}

function send(req, res, status, body) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, x-az-dev-bridge-secret';
    headers.Vary = 'Origin';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function unauthorized(req, res) {
  return send(req, res, 401, {
    ok: false,
    error: { code: 'DEV_BRIDGE_UNAUTHORIZED', message_ar: 'غير مصرّح: قناة التطوير المحلية تتطلب مفتاح الجلسة المحلي' },
  });
}

function forbiddenOrigin(req, res) {
  return send(req, res, 403, {
    ok: false,
    error: { code: 'DEV_BRIDGE_ORIGIN_FORBIDDEN', message_ar: 'غير مصرّح: مصدر الطلب غير مسموح في قناة التطوير المحلية' },
  });
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    if (!originAllowed(req)) return forbiddenOrigin(req, res);
    return send(req, res, 204, {});
  }
  if (!originAllowed(req)) return forbiddenOrigin(req, res);
  if (!secretMatches(req.headers['x-az-dev-bridge-secret'])) return unauthorized(req, res);

  if (req.method === 'GET' && req.url === '/health') {
    return send(req, res, 200, { ok: true });
  }
  // Ephemeral dev-session endpoints: let the browser preview re-read its
  // refresh token after a page reload without using LocalStorage/sessionStorage.
  // Only reachable through the Vite proxy with the per-run secret injected.
  if (req.method === 'GET' && req.url === '/dev-session/token') {
    return send(req, res, 200, { ok: true, token: devRefreshToken || null });
  }
  if (req.method === 'POST' && req.url === '/dev-session/token') {
    try {
      const parsed = JSON.parse((await readBody(req)) || '{}');
      devRefreshToken = typeof parsed.token === 'string' ? parsed.token : '';
      return send(req, res, 200, { ok: true });
    } catch {
      return send(req, res, 400, { ok: false, error: { code: 'BAD_REQUEST', message_ar: 'طلب غير صالح' } });
    }
  }
  if (req.method === 'POST' && req.url === '/dev-session/clear') {
    devRefreshToken = '';
    return send(req, res, 200, { ok: true });
  }
  if (req.method !== 'POST' || req.url !== '/api') {
    return send(req, res, 404, { ok: false, error: { code: 'NOT_FOUND', message_ar: 'المسار غير موجود' } });
  }
  let body = '';
  try {
    body = await readBody(req);
    const { command, payload, auth } = JSON.parse(body);
    // First-owner setup is only allowed through the packaged desktop app
    // (Tauri channel on the owner's own PC), never over this HTTP dev bridge:
    // an unauthenticated network caller must not be able to claim ownership
    // of a fresh database before the owner runs first setup.
    if (command === 'auth_create_initial_owner') {
      return send(req, res, 403, {
        ok: false,
        error: { code: 'DEV_BRIDGE_SETUP_FORBIDDEN', message_ar: 'إنشاء حساب المالك الأول متاح فقط من داخل التطبيق المكتبي على جهاز المالك، وليس عبر قناة التطوير المحلية' },
      });
    }
    return send(req, res, 200, executeCommand(DB_PATH, command, payload, {
      accessToken: auth?.access_token,
    }));
  } catch (error) {
    return send(req, res, 400, { ok: false, error: { code: 'BAD_REQUEST', message_ar: `طلب غير صالح: ${error.message}` } });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Al-Zaytouna dev bridge listening on http://127.0.0.1:${PORT}`);
  console.log(`SQLite database: ${DB_PATH}`);
});
