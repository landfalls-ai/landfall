// beacon-suggestions.ts — which fixes Beacon has suggested on evidence it
// actually read. Pure: it reads the incident timeline (untrusted text, used
// only as DATA) and returns what it found. No model, no writes.
//
// Every surface that shows a fix as Beacon's reads it from here, so they can
// never disagree: the two remediation lanes (remediation-widget.ts), the
// Investigation status card in both the full run (diagnosis.service.ts) and
// the chat reactor (chat-reaction.service.ts), the on-call channel status
// (oncall/oncall-presence.ts), and the MCP connector's investigation reads
// (mcp-gateway/incident-reader.ts).
//
// A fix counts as Beacon's suggestion when all of this holds:
//   1. Beacon wrote it: an `agent.remediation.proposed` from the system actor
//      under Beacon's own id, which only the engine's propose_remediation tool
//      produces. `agent.*` types are not reserved on the public append route,
//      so a row a person posted under that type is not Beacon suggesting
//      anything.
//   2. It rests on the latest hypothesis Beacon raised before it.
//   3. That hypothesis is not flagged `toolError` (#1103: it cites a read that
//      failed in its run) or `unsupported` (#1032: every read it cited was
//      refused).
//   4. At least one resource the hypothesis cites as evidence was READ by
//      Beacon before it raised the hypothesis: Beacon's most recent
//      `agent.query` for that resource neither failed nor was denied. And no
//      cited resource's most recent read failed, which carries #1103 across
//      runs (a chat turn citing what the full run could not read).
//
// Point 4 is what makes "evidence" mean something. The hypothesis's
// `evidence` list is whatever the model wrote there. Until 2026-09-29 a
// hypothesis citing `["deploy/changes"]`, with no read of `deploy/changes`
// anywhere on the timeline, counted as evidence-backed, and a fix resting on
// it was shown as Beacon's.

/** Minimal timeline-event view the derivation reads. */
export interface TimelineLike {
  seq?: number;
  type?: string | null;
  actorType?: string | null;
  actorId?: string | null;
  occurredAt?: string | null;
  payload?: unknown;
}

/** The id the in-process diagnosis agent (Beacon) appends under. */
export const BEACON_ACTOR = 'diagnosis-agent';

/** The hypothesis a Beacon suggestion rests on. */
export interface GroundingHypothesis {
  seq?: number;
  statement: string;
  confidence?: number;
}

/** One fix Beacon suggested, with the hypothesis behind it. */
export interface BeaconSuggestion {
  seq?: number;
  description: string;
  dryRunPreview: string;
  temporary: boolean;
  blastRadius: string;
  undo: string;
  hypothesis: GroundingHypothesis;
}

/** What Beacon's most recent read of one resource came to. */
export type ReadOutcome = 'read' | 'failed' | 'denied';

/** Resource name to the outcome of Beacon's most recent read of it. */
export type BeaconReads = ReadonlyMap<string, ReadOutcome>;

function payloadOf(e: TimelineLike): Record<string, unknown> {
  const p = e.payload;
  return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Beacon wrote it: the in-process diagnosis agent appends as the system actor
 * under its own id. A row that carries no actor at all (a projection fixture)
 * is taken as it stands.
 */
export function beaconAuthored(e: TimelineLike, agentInstanceId = BEACON_ACTOR): boolean {
  if (e.actorType != null && e.actorType !== 'system') return false;
  if (e.actorId != null && e.actorId !== agentInstanceId) return false;
  return true;
}

/**
 * Whether an `agent.query` row is a read of incident evidence. Two kinds of
 * row share the type and are not: an org-memory lookup (its "resource" is a
 * search topic, and raise_hypothesis falls back to the hypothesis's own
 * statement as that topic), and a discovery listing (`(discovery)`, which
 * says what telemetry exists, not what it shows).
 */
function isEvidenceRead(p: Record<string, unknown>): boolean {
  return text(p.source) !== 'org-memory' && text(p.resource) !== '(discovery)';
}

function readOutcome(p: Record<string, unknown>): ReadOutcome {
  if (p.denied === true) return 'denied';
  if (p.failed === true) return 'failed';
  return 'read';
}

/**
 * Fold one Beacon `agent.query` row into `reads`. The most recent outcome
 * wins, as in the runs' own tracking (#1103): a resource that failed and was
 * then read successfully is read.
 */
function recordRead(reads: Map<string, ReadOutcome>, e: TimelineLike): void {
  const p = payloadOf(e);
  const resource = text(p.resource);
  if (!resource || !isEvidenceRead(p)) return;
  reads.set(resource, readOutcome(p));
}

/**
 * Every resource Beacon has read so far on `events`, with the outcome of its
 * most recent read. Rows other participants wrote are ignored.
 */
export function beaconReads(events: readonly TimelineLike[], agentInstanceId = BEACON_ACTOR): BeaconReads {
  const reads = new Map<string, ReadOutcome>();
  for (const e of events) if (e.type === 'agent.query' && beaconAuthored(e, agentInstanceId)) recordRead(reads, e);
  return reads;
}

/**
 * A hypothesis backed by evidence Beacon actually got, judged against what
 * Beacon had read when it raised it (`reads`), or null. See the file header
 * for the rule. A failed or refused read is not evidence, and neither is a
 * resource nobody read, however the model phrased its conclusion.
 */
export function evidenceBackedHypothesis(e: TimelineLike, reads: BeaconReads): GroundingHypothesis | null {
  const p = payloadOf(e);
  const statement = text(p.statement) || text(p.text);
  if (!statement) return null;
  if (p.toolError === true || p.unsupported === true) return null;
  const evidence = Array.isArray(p.evidence) ? p.evidence.map(text).filter(Boolean) : [];
  if (!evidence.some((r) => reads.get(r) === 'read')) return null;
  if (evidence.some((r) => reads.get(r) === 'failed')) return null;
  return { seq: e.seq, statement, ...(typeof p.confidence === 'number' ? { confidence: p.confidence } : {}) };
}

/**
 * Every fix Beacon suggested that rests on evidence, in timeline order. A
 * suggestion rests on the LATEST hypothesis Beacon raised before it (what the
 * engine had just concluded when it made the suggestion); when that
 * hypothesis is not evidence-backed, or there is none yet, the suggestion is
 * left out entirely. An older, better-supported hypothesis never stands in
 * for the one Beacon was actually working from, and a read that lands after
 * a hypothesis never backs it retroactively.
 */
export function beaconSuggestions(events: readonly TimelineLike[], agentInstanceId = BEACON_ACTOR): BeaconSuggestion[] {
  const out: BeaconSuggestion[] = [];
  const reads = new Map<string, ReadOutcome>();
  let grounding: GroundingHypothesis | null = null;
  for (const e of events) {
    if (!beaconAuthored(e, agentInstanceId)) continue;
    if (e.type === 'agent.query') {
      recordRead(reads, e);
      continue;
    }
    if (e.type === 'agent.hypothesis.raised') {
      grounding = evidenceBackedHypothesis(e, reads);
      continue;
    }
    if (e.type !== 'agent.remediation.proposed') continue;
    const p = payloadOf(e);
    const description = text(p.description);
    if (!description || !grounding) continue;
    out.push({
      seq: e.seq,
      description,
      dryRunPreview: text(p.dryRunPreview),
      temporary: p.temporary === true,
      blastRadius: text(p.blastRadius),
      undo: text(p.undo),
      hypothesis: grounding,
    });
  }
  return out;
}

/** The latest fix Beacon suggested on evidence, if any. */
export function latestBeaconSuggestion(events: readonly TimelineLike[], agentInstanceId = BEACON_ACTOR): BeaconSuggestion | undefined {
  const all = beaconSuggestions(events, agentInstanceId);
  return all[all.length - 1];
}

/**
 * For a surface that lists suggested fixes from every participant: whether a
 * proposal row may be listed. Another investigator's `edge.action.proposed` is
 * theirs, attributed to them, and listed as before. An `agent.remediation.
 * proposed` is listed only when it is one of Beacon's evidence-backed
 * suggestions over `all` (the timeline the grounding is judged on) and the
 * hypothesis it rests on is itself in `shown` (a hypothesis hidden from this
 * reader, for instance voted wrong, grounds nothing for it).
 */
export function listableProposal(all: readonly TimelineLike[], shown: readonly TimelineLike[], agentInstanceId = BEACON_ACTOR): (e: TimelineLike) => boolean {
  const shownSeqs = new Set(shown.map((e) => e.seq).filter((s): s is number => typeof s === 'number'));
  const grounded = new Set(
    beaconSuggestions(all, agentInstanceId)
      .filter((s) => typeof s.hypothesis.seq !== 'number' || shownSeqs.has(s.hypothesis.seq))
      .map((s) => s.seq)
      .filter((s): s is number => typeof s === 'number'),
  );
  return (e) => {
    if (e.type === 'edge.action.proposed') return true;
    if (e.type === 'agent.remediation.proposed') return typeof e.seq === 'number' && grounded.has(e.seq);
    return false;
  };
}
