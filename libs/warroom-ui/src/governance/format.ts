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

/** The names the server stamps on the room's own investigator (mirrors
 * `isCentralAgentClaim`, `warroom/authorKey.ts`). */
const BEACON_NAMES = new Set(['Diagnosis Agent', 'diagnosis-agent', 'Beacon']);

/** Whether an actor is Beacon, the room's own investigator: an agent acting
 * for no person, or one stamped with the investigator's name. */
export function isBeacon(a: Pick<ActorDisplay, 'kind' | 'displayName' | 'humanActorId'> | undefined): boolean {
  if (!a || a.kind !== 'agent') return false;
  return !a.humanActorId || BEACON_NAMES.has(a.displayName);
}

/** The person behind an actor: the person themselves, or the owner of a
 * person's agent (the server stamps the owner's name as `displayName`).
 * `undefined` for Beacon, which acts for nobody. */
export function ownerName(a: ActorDisplay): string | undefined {
  if (a.kind !== 'agent') return a.displayName || undefined;
  return isBeacon(a) ? undefined : a.displayName || undefined;
}

/**
 * One name for a person or agent, the way the war-room chat names them (spec
 * 20260929-201526, FR-003; review finding 3): a person by name, Beacon as
 * "Beacon", any other agent as "<owner>'s <agent label>", falling back to
 * "<owner>'s agent" when the label is missing or just repeats the owner.
 */
export function actorLabel(a: ActorDisplay | undefined): string {
  if (!a) return 'Someone';
  if (a.kind !== 'agent') return a.displayName || 'Someone';
  if (isBeacon(a)) return 'Beacon';
  const owner = a.displayName || 'Someone';
  const label = (a.agentLabel ?? '').trim();
  const agent = label && label !== owner && label.toLowerCase() !== 'agent' ? label : 'agent';
  return `${owner}’s ${agent}`;
}

/** The `item` URL parameter for a Context-tab item link (spec 20260929-201526,
 * FR-019/FR-028): `finding-<seq>` or `proposal-<id>`. */
export function itemParam(ref: ContextItemRef): string {
  return ref.kind === 'finding' ? `finding-${ref.seq}` : `proposal-${ref.proposalId}`;
}

/** The reverse, forgiving: anything malformed is `null` and is ignored. A
 * proposal ref carries only its id; the Context tab matches by `refKey`, which
 * uses the id alone. */
export function parseItemParam(value: string | null | undefined): ContextItemRef | null {
  if (!value) return null;
  const f = /^finding-(\d{1,12})$/.exec(value);
  if (f) return { kind: 'finding', seq: Number(f[1]) };
  const p = /^proposal-([A-Za-z0-9._:-]{1,128})$/.exec(value);
  if (p) return { kind: 'proposal', proposalId: p[1], openedAtSeq: 0 };
  return null;
}
