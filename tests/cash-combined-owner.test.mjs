import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommandRaw, makeTempContext, assertArabic } from './helpers.mjs';

function raw(dbPath, command, payload = {}, accessToken = '') {
  return executeCommandRaw(dbPath, command, payload, { accessToken });
}

function setupUsers(dbPath) {
  const owner = raw(dbPath, 'auth_create_initial_owner', {
    username: 'combined-owner',
    display_name: 'مالك الإغلاق',
    password: 'owner-strong-password-123',
  });
  assert.equal(owner.ok, true, owner.error?.message_ar);
  const accountant = raw(dbPath, 'create_user', {
    username: 'combined-accountant',
    display_name: 'محاسب الإغلاق',
    password: 'accountant-strong-password-123',
    role: 'accountant',
  }, owner.data.access_token);
  assert.equal(accountant.ok, true, accountant.error?.message_ar);
  const accountantToken = raw(dbPath, 'auth_login', {
    username: 'combined-accountant',
    password: 'accountant-strong-password-123',
  }).data.access_token;
  return { ownerToken: owner.data.access_token, accountantToken };
}

function seedTwoCashDays(dbPath, ownerToken) {
  for (const [date, amount] of [['2026-03-01', 10000], ['2026-03-02', 5000]]) {
    const sale = raw(dbPath, 'create_sale', { date, amount, payment_method: 'cash' }, ownerToken);
    assert.equal(sale.ok, true, sale.error?.message_ar);
  }
}

describe('combined cash close is owner-only (allow_skipped_days ignored)', () => {
  it('accountant with allow_skipped_days=true is rejected atomically; normal close still works for the accountant', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('combined-accountant.sqlite');
    const { ownerToken, accountantToken } = setupUsers(dbPath);
    seedTwoCashDays(dbPath, ownerToken);

    const blocked = raw(dbPath, 'close_cash_session', {
      date: '2026-03-02', actual_balance: 15000, allow_skipped_days: true, idempotency_key: 'acc-combined-001',
    }, accountantToken);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error.code, 'COMBINED_CLOSE_OWNER_ONLY');
    assertArabic(blocked.error.message_ar, 'combined owner-only error');

    const sessions = raw(dbPath, 'list_cash_sessions', {}, ownerToken);
    assert.equal(sessions.data.length, 0, 'rejected combined close writes nothing');

    const normal = raw(dbPath, 'close_cash_session', { date: '2026-03-01', actual_balance: 10000 }, accountantToken);
    assert.equal(normal.ok, true, normal.error?.message_ar);
    assert.equal(normal.data.closing_method, 'actual');
  });

  it('owner combined close succeeds without the client boolean (boolean false is ignored)', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('combined-owner.sqlite');
    const { ownerToken } = setupUsers(dbPath);
    seedTwoCashDays(dbPath, ownerToken);

    const closed = raw(dbPath, 'close_cash_session', {
      date: '2026-03-02', actual_balance: 15000, allow_skipped_days: false,
    }, ownerToken);
    assert.equal(closed.ok, true, closed.error?.message_ar);
    assert.equal(closed.data.closing_method, 'combined');

    const sys = ctx.open('combined-owner.sqlite');
    assert.equal(sys.listCashSessions().length, 1);
    sys.close();
  });
});
