// @ts-check
import { collections } from './db.js';
import { now } from './dates.js';

/**
 * Financial audit trail (docs/FINANCE_DESIGN.md §2.5). Written in the same transaction as the change itself,
 * so the log can never miss a change or record one that didn't happen.
 * @param {import('mongodb').ClientSession} session
 * @param {{ by: string, action: 'Create' | 'Update' | 'Void' | 'Delete' | 'Restore', entity: 'Payment' | 'FinanceEntry' | 'Booking' | 'Category',
 *   entityId: number, before?: unknown, after?: unknown }} entry
 */
export async function audit(session, entry) {
  const { auditLog } = await collections();
  await auditLog.insertOne({ at: now(), ...entry }, { session });
}

/** History of one record, oldest first: [{ at, by, action, changes: [{ field, before, after }] }]. */
export async function history(/** @type {string} */ entity, /** @type {number} */ entityId) {
  const { auditLog } = await collections();
  const { toJson } = await import('./dates.js');
  const rows = await auditLog.find({ entity, entityId }).sort({ at: 1, _id: 1 }).toArray();
  return rows.map((r) => ({ at: toJson(r.at), by: r.by, action: r.action, changes: diff(r.before, r.after) }));
}

const SKIP = new Set(['_id', 'createdDate', 'createdBy', 'modifiedDate', 'modifiedBy', 'requestId', 'customer', 'rowVersion']);
const show = (/** @type {unknown} */ v) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 16).replace('T', ' ') : String(v));
function diff(/** @type {any} */ before, /** @type {any} */ after) {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].filter((k) => !SKIP.has(k) && show(before?.[k]) !== show(after?.[k]))
    .map((k) => ({ field: k, before: show(before?.[k]), after: show(after?.[k]) }));
}
