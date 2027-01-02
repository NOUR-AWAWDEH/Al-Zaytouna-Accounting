import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommandRaw, makeTempContext } from './helpers.mjs';
import { call, createFormIntent } from '../src/api/bridge.js';
import { clearAuthState } from '../src/auth/state.js';

// These tests drive the REAL frontend code path: the views' submit handlers
// call `call(command, intent.withKey(payload))` from src/api/bridge.js. Here
// the transport fetch is routed to the real core dispatcher against a
// temporary database, and a "lost response" is simulated by executing the
// command server-side and then dropping the response on the floor — exactly
// what a timeout/disconnect after commit looks like to the user.

const OWNER = {
  username: 'ui-owner',
  display_name: 'مالك الواجهة',
  password: 'ui-owner-strong-123',
};
const realFetch = globalThis.fetch;
let server = null;

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function routedFetch(url, options = {}) {
  const rawUrl = String(url);
  if (rawUrl.includes('/dev-session/')) return jsonResponse({ ok: true, token: null });
  const body = JSON.parse(options.body || '{}');
  const result = executeCommandRaw(server.dbPath, body.command, body.payload ?? {}, {
    accessToken: body.auth?.access_token,
  });
  if (server.dropResponses) throw new TypeError('fetch failed (simulated lost response)');
  return jsonResponse(result);
}

async function setupUiOwner(dbPath) {
  server = { dbPath, dropResponses: false };
  clearAuthState();
  const result = await call('auth_create_initial_owner', OWNER);
  assert.ok(result.user, 'bridge setup should establish the owner session');
}

function countSales(ctx, name) {
  const sys = ctx.open(name);
  try {
    return sys.rawDb.prepare('SELECT id, amount FROM sales ORDER BY id').all();
  } finally {
    sys.close();
  }
}

describe('frontend idempotency intent (real bridge call() path)', () => {
  beforeEach(() => { globalThis.fetch = routedFetch; });
  afterEach(() => { globalThis.fetch = realFetch; server = null; clearAuthState(); });

  it('double click (concurrent + repeated submit with one intent) creates exactly one sale; a new intentional identical sale creates a second', async (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('ui-double-click.sqlite');
    await setupUiOwner(dbPath);

    const intent = createFormIntent();
    const payload = { date: '2026-03-01', amount: 1000, payment_method: 'cash', notes: 'ui double click' };

    const [a, b] = await Promise.all([
      call('create_sale', intent.withKey(payload)),
      call('create_sale', intent.withKey(payload)),
    ]);
    const c = await call('create_sale', intent.withKey(payload));
    assert.equal(a.id, b.id);
    assert.equal(c.id, a.id);
    assert.equal(countSales(ctx, 'ui-double-click.sqlite').length, 1);

    // Success resets the form in the views, which rotates the intent; the
    // next intentional (identical) entry must create a second record.
    const firstKey = intent.key;
    intent.rotate();
    assert.notEqual(intent.key, firstKey);
    const second = await call('create_sale', intent.withKey(payload));
    assert.notEqual(second.id, a.id);
    assert.equal(countSales(ctx, 'ui-double-click.sqlite').length, 2);
  });

  it('retry after a lost response with the unchanged form returns the original record (exactly one)', async (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('ui-lost-response.sqlite');
    await setupUiOwner(dbPath);

    const intent = createFormIntent();
    const payload = { date: '2026-03-01', amount: 2500, payment_method: 'cash', notes: 'ui lost response' };

    server.dropResponses = true;
    await assert.rejects(call('create_sale', intent.withKey(payload)));
    assert.equal(countSales(ctx, 'ui-lost-response.sqlite').length, 1, 'first attempt actually committed server-side');

    server.dropResponses = false;
    const retry = await call('create_sale', intent.withKey(payload));
    const rows = countSales(ctx, 'ui-lost-response.sqlite');
    assert.equal(rows.length, 1);
    assert.equal(retry.id, rows[0].id);
  });

  it('editing after a definitive failure reuses the intent safely and succeeds once', async (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('ui-edit-after-failure.sqlite');
    await setupUiOwner(dbPath);

    const intent = createFormIntent();
    await assert.rejects(
      call('create_sale', intent.withKey({ date: '2025-01-01', amount: 1000, payment_method: 'cash' })),
      (err) => err.code === 'BEFORE_START_DATE',
    );
    assert.equal(countSales(ctx, 'ui-edit-after-failure.sqlite').length, 0);

    const saved = await call('create_sale', intent.withKey({ date: '2026-03-01', amount: 1000, payment_method: 'cash' }));
    assert.ok(saved.id);
    assert.equal(countSales(ctx, 'ui-edit-after-failure.sqlite').length, 1);
  });

  it('editing after a lost-response success is rejected as a conflict and creates nothing new', async (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('ui-edit-after-lost.sqlite');
    await setupUiOwner(dbPath);

    const intent = createFormIntent();
    server.dropResponses = true;
    await assert.rejects(call('create_sale', intent.withKey({ date: '2026-03-01', amount: 1000, payment_method: 'cash' })));
    server.dropResponses = false;

    await assert.rejects(
      call('create_sale', intent.withKey({ date: '2026-03-01', amount: 2000, payment_method: 'cash' })),
      (err) => err.code === 'IDEMPOTENCY_KEY_CONFLICT',
    );
    const rows = countSales(ctx, 'ui-edit-after-lost.sqlite');
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].amount), 1000, 'original saved payload is preserved; edited payload was not silently saved');
  });
});
