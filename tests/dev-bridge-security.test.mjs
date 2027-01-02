import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeCommandRaw } from './helpers.mjs';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = join(PROJECT_ROOT, 'server', 'dev-bridge.mjs');
const ALLOWED_ORIGIN = 'http://127.0.0.1:5173';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

describe('dev bridge security (Fix 2)', () => {
  let dir;
  let child;
  let base;
  let secret;
  let stderr = '';

  async function request(path, { method = 'GET', origin, secret: token, body } = {}) {
    const headers = {};
    if (origin) headers.Origin = origin;
    if (token) headers['x-az-dev-bridge-secret'] = token;
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await fetch(`${base}${path}`, { method, headers, body: payload });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep null */ }
    return { status: response.status, headers: response.headers, json, text };
  }

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'zitona-dev-bridge-'));
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    const secretFile = join(dir, 'bridge.secret');
    const env = { ...process.env };
    delete env.AZ_DEV_BRIDGE_SECRET;
    env.AZ_DB_PATH = join(dir, 'temp-test.sqlite');
    env.AZ_BRIDGE_PORT = String(port);
    env.AZ_DEV_BRIDGE_SECRET_FILE = secretFile;
    child = spawn(process.execPath, [BRIDGE], { cwd: PROJECT_ROOT, env, windowsHide: true });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (existsSync(secretFile)) {
        const value = readFileSync(secretFile, 'utf8').trim();
        if (value.length >= 32) { secret = value; break; }
      }
      if (child.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(secret && secret.length >= 32, `bridge secret file was not created. stderr: ${stderr}`);

    // Wait until the bridge answers a correctly authenticated health check.
    let healthy = false;
    while (Date.now() < deadline) {
      try {
        const res = await request('/health', { origin: ALLOWED_ORIGIN, secret });
        if (res.status === 200) { healthy = true; break; }
      } catch { /* not up yet */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(healthy, `bridge did not become healthy. stderr: ${stderr}`);
  });

  after(() => {
    if (child && child.exitCode === null) child.kill();
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('rejects /api without the per-run secret and with a wrong secret', async () => {
    const body = { command: 'auth_setup_status', payload: {} };
    const noSecret = await request('/api', { method: 'POST', origin: ALLOWED_ORIGIN, body });
    assert.equal(noSecret.status, 401);
    const wrong = await request('/api', { method: 'POST', origin: ALLOWED_ORIGIN, secret: 'wrong-secret-value', body });
    assert.equal(wrong.status, 401);
  });

  it('rejects a disallowed Origin even with the correct secret', async () => {
    const res = await request('/api', {
      method: 'POST',
      origin: 'https://evil.example',
      secret,
      body: { command: 'auth_setup_status', payload: {} },
    });
    assert.equal(res.status, 403);
    assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
  });

  it('allows the local Vite origin with the secret and never leaks the DB path in /health', async () => {
    const health = await request('/health', { origin: ALLOWED_ORIGIN, secret });
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { ok: true });
    assert.ok(!health.text.includes(dir));
    assert.ok(!health.text.includes('.sqlite'));

    const api = await request('/api', {
      method: 'POST',
      origin: ALLOWED_ORIGIN,
      secret,
      body: { command: 'auth_setup_status', payload: {} },
    });
    assert.equal(api.status, 200);
    assert.equal(api.json.ok, true);
    assert.equal(api.json.data.needs_setup, true);
    assert.equal(api.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  });

  it('blocks first-owner creation over the dev bridge even with secret and allowed origin', async () => {
    const owner = {
      username: 'fake-owner-for-bridge-test',
      display_name: 'Fake Owner',
      password: 'fake-but-strong-password-123',
    };
    const blocked = await request('/api', {
      method: 'POST', origin: ALLOWED_ORIGIN, secret,
      body: { command: 'auth_create_initial_owner', payload: owner },
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.ok, false);
    assert.equal(blocked.json.error.code, 'DEV_BRIDGE_SETUP_FORBIDDEN');

    const status = await request('/api', {
      method: 'POST', origin: ALLOWED_ORIGIN, secret,
      body: { command: 'auth_setup_status', payload: {} },
    });
    assert.equal(status.json.data.needs_setup, true, 'blocked HTTP setup created no owner');

    // The trusted desktop/core channel still creates the first owner exactly once.
    const direct = executeCommandRaw(join(dir, 'temp-test.sqlite'), 'auth_create_initial_owner', owner);
    assert.equal(direct.ok, true, direct.error?.message_ar);
  });

  it('protects dev-session token endpoints with the same secret and origin rules', async () => {
    const login = await request('/api', {
      method: 'POST', origin: ALLOWED_ORIGIN, secret,
      body: { command: 'auth_login', payload: { username: 'fake-owner-for-bridge-test', password: 'fake-but-strong-password-123' } },
    });
    assert.equal(login.status, 200);
    assert.equal(login.json.ok, true);
    const refreshToken = login.json.data.refresh_token;
    assert.ok(refreshToken);

    const noSecretGet = await request('/dev-session/token', { origin: ALLOWED_ORIGIN });
    assert.equal(noSecretGet.status, 401);

    const setToken = await request('/dev-session/token', {
      method: 'POST', origin: ALLOWED_ORIGIN, secret, body: { token: refreshToken },
    });
    assert.equal(setToken.status, 200);

    const evilClear = await request('/dev-session/clear', {
      method: 'POST', origin: 'https://evil.example', secret, body: {},
    });
    assert.equal(evilClear.status, 403);

    const noSecretClear = await request('/dev-session/clear', {
      method: 'POST', origin: ALLOWED_ORIGIN, body: {},
    });
    assert.equal(noSecretClear.status, 401);

    const goodGet = await request('/dev-session/token', { origin: ALLOWED_ORIGIN, secret });
    assert.equal(goodGet.status, 200);
    assert.equal(goodGet.json.token, refreshToken);
  });

  it('only answers CORS preflight for the allowed Vite origin', async () => {
    const evil = await request('/api', { method: 'OPTIONS', origin: 'https://evil.example' });
    assert.equal(evil.status, 403);
    assert.notEqual(evil.headers.get('access-control-allow-origin'), '*');

    const good = await request('/api', { method: 'OPTIONS', origin: ALLOWED_ORIGIN });
    assert.equal(good.status, 204);
    assert.equal(good.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  });
});
