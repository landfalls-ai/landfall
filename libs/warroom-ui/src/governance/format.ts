// format.ts — the small pure helpers every governance component shares
// (Main-Context Governance, feature 20260903-101046).
//
// Deliberately NOT a library: the widget needs one relative-time phrase and one
// clock, and every other surface in this lib already writes its own
// (`lib/format.fmtTime`; the retired TimelineStrip had its own). Kept here rather than
// in `lib/format` so `export *` from the index cannot collide with that
// module's names.
//
// `actorName` is a COPY of the helper `VettingPanel` (and the retired `StagingPanel`) each
// carry privately — copied, not imported, so this directory depends on nothing
// under `warroom/` except the store.
import type { ActorDisplay, ContextItemRef } from '../api/governance';

/** "just now" / "4m ago" / "2h ago" / "3d ago". `''` for an unparsable or
 * missing time, so a caller can render nothing rather than "NaN ago". */
export function relativeTime(iso: string | undefined | null, nowIso: string): string {
  if (!iso) return '';
  const ms = Date.parse(nowIso) - Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  if (ms < 0) return 'just now';
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

/** "10:42Z" — the same UTC clock the timeline strip prints. */
export function clockTime(iso: string | undefined | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
}

/** Display name with the participant kind spelled out for non-members. A
 * display name, never a raw id (identity guardrail, feature 024). */
export function actorName(a: { displayName?: string; kind?: string } | undefined): string {
  const name = a?.displayName || 'Participant';
  return a?.kind === 'agent' ? `${name} (agent)` : a?.kind === 'guest' ? `${name} (guest)` : name;
}

/** "Beacon (agent) via Dana Ops" when an agent acted for a human, else the
 * plain actor name. */
export function proposerLabel(a: ActorDisplay): string {
  // Feature 20260904-095747 (D1): an edge agent's claim is displayed with the
  // human's name stamped at join as `displayName` and the edge label as
  // `agentLabel` (`ActorDisplay` has no `viaAgent`), so "<agent> (agent) via
  // <human>" is built from those two.
  if (a.kind === 'agent' && !a.viaAgent && a.agentLabel && a.displayName && a.agentLabel !== a.displayName) return `${a.agentLabel} (agent) via ${a.displayName}`;
  const base = actorName(a);
  return a.kind === 'agent' && a.viaAgent ? `${base} via ${a.viaAgent}` : base;
}

/** A stable React key / set member for an item ref. */
export function refKey(ref: ContextItemRef): string {
  return ref.kind === 'finding' ? `finding:${ref.seq}` : `proposal:${ref.proposalId}`;
}

export function confidenceText(c: number | undefined): string {
  return c === undefined ? '' : (Math.round(c * 100) / 100).toString();
}
