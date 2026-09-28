// suggestions.ts — the remediation SUGGESTIONS a room currently holds, derived
// from the timeline (feature 20260903-223324, user story 1). Landfall never
// approves or runs a remediation; a person applies a suggestion outside
// Landfall and records that here.
//
// 2026-09-28: the list is the canvas's own Suggestions section, which exists
// whether or not Beacon ever ran (a room where only a responder's coding agent
// suggested something used to have nowhere to record it), and every suggestion
// row in the chat carries the same "record as applied" control.
//
// Derived here rather than imported from @landfall/dual-track: this lib has no
// runtime dependency on the other workspace libraries (see api/warroom.ts's
// `import type` rationale), and the footer needs each proposal event's own seq,
// which the applied-externally record is keyed by.
import type { IncidentEvent } from '../api/incidents';
import type { AppliedExternally, RemediationStatus } from './remediationStatus';

/** The canvas widget id the dual-track projection upserts (libs/dual-track/src/widget.ts). */
export const REMEDIATION_WIDGET_ID = 'w-remediation';

/** The canvas Suggestions section's flash/scroll target (`data-widget-id`),
 * what a suggestion row's "Suggestions" link points at. */
export const SUGGESTIONS_SECTION_ID = 'suggestions';

export type SuggestionTrack = 'fast-stabilization' | 'production-mitigation' | 'edge' | 'other';

export type SuggestionState =
  | 'open'
  | 'applied-externally'
  | 'no-action'
  // Historical only: timelines recorded before suggest-only remediation.
  | 'executed'
  | 'failed';

export interface Suggestion {
  /** Seq of the proposal event itself (`remediation.proposed` / `edge.action.proposed`). */
  seq: number;
  track: SuggestionTrack;
  /** Present for `remediation.proposed`; absent for an edge companion's suggestion. */
  remediationId?: string;
  version?: string;
  description: string;
  /** What the change would touch (the proposal's `dryRunPreview`), if stated. */
  scope?: string;
  blastRadius?: string;
  undo?: string;
  /** Who suggested it: the agent, a workflow step, a member, or a member's own
   * agent ("Ravi IC (Claude Code)", {@link agentSuggesterLine}). */
  by: string;
  /** When it was suggested (the suggestion event's `occurredAt`). */
  at?: string;
  state: SuggestionState;
  applied?: AppliedExternally;
}

export const TRACK_LABEL: Record<SuggestionTrack, string> = {
  'fast-stabilization': 'fast fix',
  'production-mitigation': 'durable fix',
  edge: 'agent suggestion',
  other: 'suggestion',
};

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

/**
 * Who suggested an agent's suggestion (`edge.action.proposed`), as the
 * post-incident record names the same suggestion on its timeline row and its
 * ledger line: "Ravi IC (Claude Code)", the person alone when the agent gave
 * no label, "a teammate" when nobody was named. Never an id.
 *
 * 2026-09-28 (merge review): this read "Ravi IC's agent" while the record
 * said "Ravi IC (Claude Code) suggested a fix", and fell back to the raw
 * `humanActorId`. A bare email reads as its local part, as everywhere else.
 */
export function agentSuggesterLine(p: Record<string, unknown>): string {
  const raw = str(p.displayName)?.trim();
  const at = raw ? raw.indexOf('@') : -1;
  const name = !raw ? 'a teammate' : at > 0 && !/\s/.test(raw) ? raw.slice(0, at) : raw;
  const label = str(p.edgeAgentLabel)?.trim();
  return label && label !== name ? `${name} (${label})` : name;
}

function isNoAction(p: Record<string, unknown>): boolean {
  return p.insufficientEvidence === true || p.kind === 'none' || p.dryRunPreview === '(no action)';
}

/**
 * The latest `remediation.proposed` per track (a lane is superseded by its next
 * proposal, exactly as the dual-track projection does), untracked proposals each
 * on their own, plus every `edge.action.proposed`, in seq order.
 *
 * 2026-09-28: only these are recordable. Beacon keeps one `remediationId` per
 * lane and a re-proposal only bumps its version, so a record against a
 * replaced version would read as applying the current one everywhere that
 * looks records up by id (the server refuses it). A replaced version that WAS
 * recorded as applied stays in the list, so the room keeps seeing that a
 * person applied it.
 */
export function deriveSuggestions(
  events: readonly IncidentEvent[],
  appliedExternally: Map<number, AppliedExternally>,
  remediationStatus: Map<string, RemediationStatus>,
  agentName: string,
): Suggestion[] {
  const ordered = [...events].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const byLane = new Map<string, Suggestion>();
  const edge: Suggestion[] = [];
  const appliedEarlier: Suggestion[] = [];

  for (const e of ordered) {
    if (e.seq == null) continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (e.type === 'edge.action.proposed') {
      const applied = appliedExternally.get(e.seq);
      edge.push({
        seq: e.seq,
        track: 'edge',
        description: str(p.description) ?? '',
        by: agentSuggesterLine(p),
        at: e.occurredAt,
        state: applied ? 'applied-externally' : 'open',
        applied,
      });
      continue;
    }
    if (e.type !== 'remediation.proposed') continue;
    const remediationId = str(p.remediationId);
    if (!remediationId) continue;
    const track: SuggestionTrack =
      p.track === 'fast-stabilization' || p.track === 'production-mitigation' ? p.track : 'other';
    const by = p.origin === 'workflow' ? 'A workflow step' : str(p.humanActorId) ? 'A member' : agentName;
    const applied = appliedExternally.get(e.seq);
    const stage = remediationStatus.get(remediationId);
    const version = str(p.version);
    let state: SuggestionState = 'open';
    if (isNoAction(p)) state = 'no-action';
    else if (applied || (stage?.stage === 'applied-externally' && stage.version === version)) state = 'applied-externally';
    else if (stage && stage.version === version && stage.stage === 'executed') state = 'executed';
    else if (stage && stage.version === version && stage.stage === 'failed') state = 'failed';
    const lane = track === 'other' ? `other:${remediationId}` : track;
    const replaced = byLane.get(lane);
    if (replaced?.state === 'applied-externally') appliedEarlier.push(replaced);
    byLane.set(lane, {
      seq: e.seq,
      track,
      remediationId,
      version,
      description: str(p.description) ?? '',
      scope: str(p.dryRunPreview),
      blastRadius: str(p.blastRadius),
      undo: str(p.undo),
      by,
      at: e.occurredAt,
      state,
      applied,
    });
  }

  return [...byLane.values(), ...appliedEarlier, ...edge].sort((a, b) => a.seq - b.seq);
}

/**
 * seq → where each suggestion the room holds stands, for the chat's rows: the
 * "Record as applied" control goes only on an `open` one, and a lane proposal
 * that is absent here was replaced by a newer version of that lane.
 */
export function suggestionStates(suggestions: readonly Suggestion[]): Map<number, SuggestionState> {
  return new Map(suggestions.map((s) => [s.seq, s.state]));
}

/**
 * Every suggestion's own words, keyed by its seq, including a lane proposal a
 * later one superseded: the chat's "recorded as applied" line names the
 * suggestion it is about instead of a sequence number nobody recognizes.
 */
export function suggestionDescriptions(events: readonly IncidentEvent[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const e of events) {
    if (e.seq == null) continue;
    if (e.type !== 'remediation.proposed' && e.type !== 'edge.action.proposed') continue;
    const d = str((e.payload ?? {}).description);
    if (d) out.set(e.seq, d);
  }
  return out;
}
