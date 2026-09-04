// audit-csv.ts — the audit export's CSV writer (feature 20260904-091743).
// Nine fixed columns, RFC 4180 quoting. No CSV dependency exists in the repo
// and none is worth adding for one fixed shape.
import type { AuditLogEntry } from '@landfall/contracts';

export const AUDIT_CSV_COLUMNS = [
  'occurredAt',
  'actorType',
  'actorId',
  'actorDisplayName',
  'action',
  'targetType',
  'targetId',
  'outcome',
  'incidentId',
] as const;

function cell(value: unknown): string {
  if (value === undefined || value === null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: readonly AuditLogEntry[]): string {
  const lines = [AUDIT_CSV_COLUMNS.join(',')];
  for (const r of rows) {
    lines.push(AUDIT_CSV_COLUMNS.map((c) => cell((r as Record<string, unknown>)[c])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
