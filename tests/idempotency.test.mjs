import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeCommandRaw, makeTempContext } from './helpers.mjs';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(PROJECT_ROOT, 'src-core', 'cli.mjs');
const OWNER = {
  username: 'owner-idem',
  display_name: 'مالك',
  password: 'owner-idem-strong-123',
};

function command(dbPath, name, payload = {}, accessToken = '') {
  return executeCommandRaw(dbPath, name, payload, { accessToken });
}

function setupOwner(dbPath) {
  const result = command(dbPath, 'auth_create_initial_owner', OWNER);
  assert.equal(result.ok, true, result.error?.message_ar);
  return result.data;
}

function runCli(dbPath, commandName, payload, accessToken) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--db', dbPath], {
      env: { ...process.env }, windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c.toString(); });
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('error', reject);
    child.on('close', () => {
      try { resolve(JSON.parse(out.trim())); } catch { resolve({ ok: false, error: { code: 'CLI_PARSE', message_ar: err } }); }
    });
    child.stdin.end(JSON.stringify({ command: commandName, payload, auth: { access_token: accessToken } }));
  });
}

describe('idempotency keys for money/stock creation (Step 3)', () => {
  it('returns the original sale for a repeated key and rejects key reuse with a different payload', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('idem-sale.sqlite');
    const owner = setupOwner(dbPath);
    const payload = {
      date: '2026-03-01', amount: 1000, payment_method: 'cash', notes: 'idem sale',
      idempotency_key: 'sale-key-0001',
    };
    const first = command(dbPath, 'create_sale', payload, owner.access_token);
    const second = command(dbPath, 'create_sale', payload, owner.access_token);
    assert.equal(first.ok, true, first.error?.message_ar);
    assert.equal(second.ok, true, second.error?.message_ar);
    assert.equal(second.data.id, first.data.id);

    const sys = ctx.open('idem-sale.sqlite');
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM sales').get().c), 1);
    sys.close();

    const conflict = command(dbPath, 'create_sale', { ...payload, amount: 2000 }, owner.access_token);
    assert.equal(conflict.ok, false);
    assert.equal(conflict.error.code, 'IDEMPOTENCY_KEY_CONFLICT');

    const differentKey = command(dbPath, 'create_sale', { ...payload, idempotency_key: 'sale-key-0002' }, owner.access_token);
    assert.equal(differentKey.ok, true);
    assert.notEqual(differentKey.data.id, first.data.id);
  });

  it('deduplicates purchases (stock) and COGS consumption', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('idem-stock.sqlite');
    const owner = setupOwner(dbPath);
    const purchasePayload = {
      date: '2026-03-01', supplier: 'Fake Supplier', payment_method: 'cash',
      items: [{ item_name: 'طحين فاخر', quantity: 10, unit_price: 1000 }],
      idempotency_key: 'purchase-key-0001',
    };
    const p1 = command(dbPath, 'create_purchase', purchasePayload, owner.access_token);
    const p2 = command(dbPath, 'create_purchase', purchasePayload, owner.access_token);
    assert.equal(p1.ok, true, p1.error?.message_ar);
    assert.equal(p2.ok, true, p2.error?.message_ar);
    assert.equal(p2.data.id, p1.data.id);

    const sys = ctx.open('idem-stock.sqlite');
    const inv = sys.rawDb.prepare('SELECT quantity FROM inventory_items WHERE name = ?').get('طحين فاخر');
    assert.equal(Number(inv.quantity), 10);
    const itemId = sys.rawDb.prepare('SELECT id FROM inventory_items WHERE name = ?').get('طحين فاخر').id;
    sys.close();

    const cogsPayload = {
      date: '2026-03-02',
      items: [{ inventory_item_id: itemId, quantity: 3 }],
      idempotency_key: 'cogs-key-0001',
    };
    const c1 = command(dbPath, 'create_cogs_entry', cogsPayload, owner.access_token);
    const c2 = command(dbPath, 'create_cogs_entry', cogsPayload, owner.access_token);
    assert.equal(c1.ok, true, c1.error?.message_ar);
    assert.equal(c2.ok, true, c2.error?.message_ar);
    assert.equal(c2.data.id, c1.data.id);

    const sys2 = ctx.open('idem-stock.sqlite');
    assert.equal(Number(sys2.rawDb.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(itemId).quantity), 7);
    assert.equal(Number(sys2.rawDb.prepare('SELECT COUNT(*) AS c FROM purchases').get().c), 1);
    assert.equal(Number(sys2.rawDb.prepare('SELECT COUNT(*) AS c FROM cogs_entries').get().c), 1);
    sys2.close();
  });

  it('deduplicates liability payments so a retry cannot pay twice', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('idem-payment.sqlite');
    const owner = setupOwner(dbPath);
    const liability = command(dbPath, 'create_liability', {
      date: '2026-03-01', creditor_name: 'Fake Creditor', debt_type: 'other', original_amount: 10000,
    }, owner.access_token);
    assert.equal(liability.ok, true, liability.error?.message_ar);

    const payload = {
      liability_id: liability.data.id, date: '2026-03-02', amount: 1000, payment_method: 'cash',
      idempotency_key: 'payment-key-0001',
    };
    const p1 = command(dbPath, 'record_liability_payment', payload, owner.access_token);
    const p2 = command(dbPath, 'record_liability_payment', payload, owner.access_token);
    assert.equal(p1.ok, true, p1.error?.message_ar);
    assert.equal(p2.ok, true, p2.error?.message_ar);
    assert.equal(p2.data.id, p1.data.id);

    const sys = ctx.open('idem-payment.sqlite');
    const row = sys.rawDb.prepare('SELECT amount_paid, remaining_balance FROM liabilities WHERE id = ?').get(liability.data.id);
    assert.equal(Number(row.amount_paid), 1000);
    assert.equal(Number(row.remaining_balance), 9000);
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM liability_payments').get().c), 1);
    sys.close();
  });

  it('deduplicates concurrent requests from separate CLI processes', async (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('idem-concurrent.sqlite');
    const owner = setupOwner(dbPath);
    const payload = {
      date: '2026-03-05', category: 'electricity', amount: 777, payment_method: 'cash',
      description: 'idem concurrent expense', idempotency_key: 'concurrent-key-0001',
    };
    const results = await Promise.all([
      runCli(dbPath, 'create_expense', payload, owner.access_token),
      runCli(dbPath, 'create_expense', payload, owner.access_token),
    ]);
    assert.equal(results[0].ok, true, JSON.stringify(results[0]));
    assert.equal(results[1].ok, true, JSON.stringify(results[1]));
    assert.equal(results[0].data.id, results[1].data.id);

    const sys = ctx.open('idem-concurrent.sqlite');
    assert.equal(
      Number(sys.rawDb.prepare("SELECT COUNT(*) AS c FROM expenses WHERE description = 'idem concurrent expense'").get().c),
      1,
    );
    sys.close();
  });
});
