const MAX_DETAILS = 2000;
const MAX_SUMMARY = 300;

function safeDetails(details) {
  if (details == null) return '{}';
  try {
    const json = JSON.stringify(details);
    return json.length > MAX_DETAILS ? json.slice(0, MAX_DETAILS) : json;
  } catch {
    return '{}';
  }
}

function actorSnapshot(actor) {
  const id = Number(actor?.id);
  return {
    id: Number.isInteger(id) && id > 0 ? id : null,
    username: String(actor?.username ?? '').slice(0, 100),
    displayName: String(actor?.display_name ?? actor?.displayName ?? '').slice(0, 100),
    role: String(actor?.role ?? '').slice(0, 30),
  };
}

/**
 * Appends one row to the append-only money/stock change audit trail.
 * Actor details are snapshotted at write time so the record stays readable
 * after later user edits/deletions. Callers are the trusted command dispatcher.
 */
export function recordMoneyChange(db, {
  actor = null,
  command = '',
  referenceType = '',
  referenceId = null,
  status = 'ok',
  summaryAr = '',
  details = null,
} = {}) {
  const snap = actorSnapshot(actor);
  const refId = Number(referenceId);
  // Keep the snapshot even if the actor id no longer exists (e.g. after a
  // restore from an older backup whose users table differs).
  const actorId = snap.id && db.prepare('SELECT 1 FROM users WHERE id = ?').get(snap.id) ? snap.id : null;
  const result = db.prepare(`INSERT INTO money_audit_log
    (actor_user_id, actor_username, actor_display_name, actor_role,
     command, reference_type, reference_id, status, summary_ar, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      actorId,
      snap.username,
      snap.displayName,
      snap.role,
      String(command ?? '').slice(0, 120),
      String(referenceType ?? '').slice(0, 80),
      Number.isInteger(refId) && refId > 0 ? refId : null,
      String(status ?? 'ok').slice(0, 40),
      String(summaryAr ?? '').slice(0, MAX_SUMMARY),
      safeDetails(details),
    );
  return { id: Number(result.lastInsertRowid) };
}

/** Lists money/stock change audit rows newest first (owner-only command). */
export function listMoneyAudit(db, {
  limit = 200,
  command = null,
  actorUserId = null,
  referenceType = null,
  referenceId = null,
  from = null,
  to = null,
} = {}) {
  const clauses = [];
  const params = [];
  if (command) { clauses.push('command = ?'); params.push(String(command)); }
  const actorId = Number(actorUserId);
  if (Number.isInteger(actorId) && actorId > 0) { clauses.push('actor_user_id = ?'); params.push(actorId); }
  if (referenceType) { clauses.push('reference_type = ?'); params.push(String(referenceType)); }
  const refId = Number(referenceId);
  if (Number.isInteger(refId) && refId > 0) { clauses.push('reference_id = ?'); params.push(refId); }
  if (from) { clauses.push('date(occurred_at) >= date(?)'); params.push(String(from)); }
  if (to) { clauses.push('date(occurred_at) <= date(?)'); params.push(String(to)); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.min(1000, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : 200));
  return db.prepare(`SELECT id, occurred_at, actor_user_id, actor_username, actor_display_name,
      actor_role, command, reference_type, reference_id, status, summary_ar, details_json
    FROM money_audit_log ${where}
    ORDER BY occurred_at DESC, id DESC
    LIMIT ?`).all(...params, safeLimit).map((row) => {
    let details = {};
    try { details = JSON.parse(row.details_json || '{}') || {}; } catch { /* ignore malformed details */ }
    return { ...row, details };
  });
}

