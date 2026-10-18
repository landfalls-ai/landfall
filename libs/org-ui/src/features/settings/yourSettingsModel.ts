// yourSettingsModel.ts — pure helpers behind Your settings' Connected assistants
// and API keys (specs/20261018-ui-overhaul, T069). No React and no network, so the
// grouping, the wording and the revoked-key filter are testable as plain data.
import type { ConnectedAssistant } from '@landfall/warroom-ui/src/api/assistants';
import type { ApiKeySummary } from '../../api/apiKeys';

/** "just now" / "4m ago" / "2h ago" / "3d ago" / "2 months ago". Empty for a missing or unparsable time. */
export function relativeAge(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.floor(Math.max(0, nowMs - t) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 45) return `${d}d ago`;
  // Months until a full year has passed: 360 to 364 days is 12 thirty-day months but not yet a year,
  // which used to fall through to "0 years ago".
  if (d < 365) {
    const months = Math.min(11, Math.floor(d / 30));
    return months === 1 ? '1 month ago' : `${months} months ago`;
  }
  const years = Math.floor(d / 365);
  return years === 1 ? '1 year ago' : `${years} years ago`;
}

/** "Last used" cell text: a relative time, or "Never". */
export function lastUsedLabel(iso: string | null | undefined, nowMs: number = Date.now()): string {
  return relativeAge(iso, nowMs) || 'Never';
}

// ---- connected assistants ---------------------------------------------------

export type AccessLabel = 'Read only' | 'Read + acknowledge';

/** What a connection may do: it can acknowledge an incident only with the `mcp:ack` scope. */
export function accessLabel(scopes: readonly string[]): AccessLabel {
  return scopes.includes('mcp:ack') ? 'Read + acknowledge' : 'Read only';
}

/** What a connection can see: one incident, or the whole organization. */
export function scopeLabel(a: Pick<ConnectedAssistant, 'incident' | 'organization'>): string {
  return a.incident ? `${a.incident} only` : a.organization;
}

export type AssistantRow =
  /** The heading of an app that has more than one connection: "Claude (5)". */
  | { kind: 'group'; key: string; name: string; count: number; access: AccessLabel | 'Mixed'; lastUsedAt: string | null }
  /** One connection. `showName` is false under its group's heading, which already says the name. */
  | { kind: 'item'; key: string; assistant: ConnectedAssistant; showName: boolean };

const byName = (a: ConnectedAssistant, b: ConnectedAssistant): number =>
  a.clientNameAsDeclared.localeCompare(b.clientNameAsDeclared, undefined, { sensitivity: 'base' });

/** Most recently used first; never-used last. */
const byRecent = (a: ConnectedAssistant, b: ConnectedAssistant): number => {
  const at = a.lastUsedAt ? Date.parse(a.lastUsedAt) : -Infinity;
  const bt = b.lastUsedAt ? Date.parse(b.lastUsedAt) : -Infinity;
  return bt - at;
};

/**
 * Connections grouped by the name each app gave itself, apps A to Z, each app's
 * newest connection first. An app with one connection is a single row; an app with
 * several gets a heading row that carries the count, the access they share (or
 * "Mixed") and the latest use. The name is self-declared: grouping never merges
 * two apps that differ in any way except letter case, which is not a security
 * boundary here (the list only shows and revokes).
 */
export function groupAssistants(list: readonly ConnectedAssistant[]): AssistantRow[] {
  const groups = new Map<string, ConnectedAssistant[]>();
  for (const a of [...list].sort(byName)) {
    const k = a.clientNameAsDeclared.trim().toLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const out: AssistantRow[] = [];
  for (const [k, members] of groups) {
    const sorted = [...members].sort(byRecent);
    if (sorted.length === 1) {
      out.push({ kind: 'item', key: sorted[0].id, assistant: sorted[0], showName: true });
      continue;
    }
    const levels = new Set(sorted.map((a) => accessLabel(a.scopes)));
    out.push({
      kind: 'group',
      key: `group:${k}`,
      name: sorted[0].clientNameAsDeclared,
      count: sorted.length,
      access: levels.size === 1 ? ([...levels][0] as AccessLabel) : 'Mixed',
      lastUsedAt: sorted.find((a) => a.lastUsedAt)?.lastUsedAt ?? null,
    });
    for (const a of sorted) out.push({ kind: 'item', key: a.id, assistant: a, showName: false });
  }
  return out;
}

// ---- API keys ---------------------------------------------------------------

/** The keys to list: live ones, plus the revoked ones only when asked. */
export function visibleKeys(keys: readonly ApiKeySummary[], showRevoked: boolean): ApiKeySummary[] {
  return showRevoked ? [...keys] : keys.filter((k) => !k.revokedAt);
}

export function revokedCount(keys: readonly ApiKeySummary[]): number {
  return keys.filter((k) => k.revokedAt).length;
}
