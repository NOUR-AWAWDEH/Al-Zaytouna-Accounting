import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeTempContext, executeCommand } from './helpers.mjs';

describe('Process/error log', () => {
  it('records failed commands and can be listed/cleared', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('log.sqlite');

    // Trigger a known failure (invalid command)
    const bad = executeCommand(dbPath, 'no_such_command', {});
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'UNKNOWN_COMMAND');

    // Trigger another failure (validation)
    const bad2 = executeCommand(dbPath, 'create_sale', { date: '2026-01-01', amount: -5, payment_method: 'cash' });
    assert.equal(bad2.ok, false);

    const listed = executeCommand(dbPath, 'list_process_log', { limit: 50 });
    assert.equal(listed.ok, true);
    assert.ok(Array.isArray(listed.data));
    assert.ok(listed.data.length >= 2);
    const codes = listed.data.map((r) => r.status);
    assert.ok(codes.includes('UNKNOWN_COMMAND'));
    // newest first
    assert.ok(listed.data[0].id >= listed.data[1].id);
    // no raw payload dump
    for (const row of listed.data) {
      assert.equal(typeof row.message_ar, 'string');
      assert.ok(row.message_ar.length > 0);
    }

    const errorsOnly = executeCommand(dbPath, 'list_process_log', { level: 'error', limit: 10 });
    assert.equal(errorsOnly.ok, true);
    assert.ok(errorsOnly.data.every((r) => r.level === 'error'));

    const cleared = executeCommand(dbPath, 'clear_process_log', {});
    assert.equal(cleared.ok, true);
    assert.ok(cleared.data.deleted >= 2);

    const after = executeCommand(dbPath, 'list_process_log', { limit: 50 });
    assert.equal(after.ok, true);
    // clearing is itself an audited success event
    assert.ok(after.data.every((r) => r.command === 'clear_process_log'));
  });
});
