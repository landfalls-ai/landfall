// finding.ts — FR-012 / US2 AS4: an agent DELIBERATELY proposes a finding
// (Landfall Edge T073), plus spec.md:221's duplicate-finding edge case (T076).
//
// ⚠️ DISTINCT FROM AUTOMATIC CAPTURE, AND THE DISTINCTION IS THE REQUIREMENT.
// FR-008's capture is "what this investigator did"; this is "what this
// investigator concluded, and how sure they are, and what they looked at". US2
// AS4 asks for both because they answer different questions for whoever reads
// the timeline next: capture tells you where somebody has been, a finding tells
// you what you can stop re-deriving.
//
// ⚠️ IT PASSES THE SAME REDACTION CHOKEPOINT. A deliberate finding is MORE
// likely to carry a credential than an automatic capture, not less: an agent
// writing "the connection string in the deploy config is wrong" is quoting the
// connection string. `provenance[].quote` is verbatim by design, which is
// exactly why `redactDeep` walks every string at every depth rather than a named
// list of fields.
//
// ⚠️ AND IT IS ENQUEUED, NOT POSTED. Same spool, same state machine, same
// exactly-once story as capture. A finding written during a partition is the
// case FR-010 exists for, and a synchronous POST here would lose it.
import { randomUUID } from 'node:crypto';

import { EdgeRedactionViolation, serializeCapture } from '@landfall/edge-redaction';

import type { Spool } from '../spool/spool';
import { contentHashOf, SpoolFullError } from '../spool/spool';
import type { SpoolEntry } from '../spool/entry';

/** How sure the agent is. A closed set, not a number: `libs/vetting` already
 * speaks in named confidence levels, and a float invites a reader to compare two
 * agents' 0.7s as if they meant the same thing. */
export const FINDING_CONFIDENCE = ['low', 'medium', 'high'] as const;
export type FindingConfidence = (typeof FINDING_CONFIDENCE)[number];

/** One artifact the agent examined, in the shipped `ProvenanceRef` shape
 * (`libs/vetting/src/types.ts:40`) — reused rather than redeclared so the room's
 * existing readers render it without a new case. */
export interface FindingArtifact {
  sourceType: 'finding' | 'hypothesis' | 'telemetry' | 'chat' | 'artifact' | 'claim';
  sourceSeq?: number;
  /** Short verbatim snippet. Display-only, treated as data, and REDACTED on the
   * way through — see this file's header. */
  quote: string;
}

export interface ProposeFindingInput {
  incidentId: string;
  /** What was found, in the agent's own words. */
  text: string;
  confidence: FindingConfidence;
  /** What it examined to reach that. May be empty — a finding with no cited
   * artifact is weaker, not invalid, and refusing it would push the agent
   * toward inventing one. */
  artifacts?: FindingArtifact[];
  /** The resource the finding is about, when there is one. */
  resource?: string;
  /** Supplied by a caller that is retrying; generated otherwise. */
  idempotencyKey?: string;
}

export type ProposeFindingResult =
  | { outcome: 'accepted'; entry: SpoolEntry; redactionCount: number; redacted: boolean }
  /** T076: the same finding, already queued or published. Reported rather than
   * silently discarded — an agent told "accepted" for a write that vanished
   * cannot tell that from a write that landed. */
  | { outcome: 'duplicate'; existing: SpoolEntry }
  | { outcome: 'refused'; reason: 'spool-full' | 'redaction-violation'; detail: string };

/**
 * Queue one deliberate finding.
 *
 * Non-throwing by return type rather than by convention: every caller is either
 * an MCP tool handler or an IPC verb, and both need to tell the investigator
 * WHICH of the four outcomes happened. An exception collapses "we already have
 * this" and "your spool is full after four days offline" into one failure.
 */
export function proposeFinding(spool: Spool, input: ProposeFindingInput): ProposeFindingResult {
  const idempotencyKey = input.idempotencyKey ?? randomUUID();

  // The body EXACTLY as it will be POSTed to the shipped
  // `POST …/edge/contributions` endpoint — `kind: 'finding'`, and the field
  // names `contributionEvent`'s `finding` case already allow-lists. Building
  // the wire body here (rather than at drain time) is what lets the spool's
  // content hash mean "the same finding" instead of "the same local draft".
  const draft: Record<string, unknown> = {
    kind: 'finding',
    text: input.text,
    confidence: input.confidence,
    ...(input.resource !== undefined ? { resource: input.resource } : {}),
    ...(input.artifacts?.length ? { provenance: input.artifacts } : {}),
    publishedVia: 'direct',
    idempotencyKey,
  };

  let body: Record<string, unknown>;
  let redactionCount: number;
  let redacted: boolean;
  try {
    const result = serializeCapture(draft);
    body = JSON.parse(result.serialized) as Record<string, unknown>;
    redactionCount = result.redaction.redactionCount;
    redacted = result.redaction.redacted;
  } catch (error) {
    if (error instanceof EdgeRedactionViolation) {
      // Fail closed and SAY SO. The message names the class of the violation and
      // never a sample of the value — `EdgeRedactionViolation`'s own rule.
      return { outcome: 'refused', reason: 'redaction-violation', detail: error.message };
    }
    throw error;
  }

  // The responder-facing marker, carried the way `redact.go` carries it: told,
  // never silently rewritten.
  body.redacted = redacted;
  body.redactionCount = redactionCount;

  // Dedupe on the key OR the content hash. The key catches a retry; the hash
  // catches the same finding proposed twice with fresh keys, which is what an
  // agent that re-ran its own analysis produces. `contentHashOf` is the spool's
  // OWN function, imported rather than reimplemented — it deliberately excludes
  // `idempotencyKey`, and a local hash that included it would have made this
  // second case undetectable while looking correct.
  const contentHash = contentHashOf(body);
  const existing = spool.findDuplicate(input.incidentId, { idempotencyKey, contentHash });
  if (existing) return { outcome: 'duplicate', existing };

  try {
    const entry = spool.accept({
      incidentId: input.incidentId,
      kind: 'finding',
      idempotencyKey,
      body,
    });
    return { outcome: 'accepted', entry, redactionCount, redacted };
  } catch (error) {
    if (error instanceof SpoolFullError) {
      return { outcome: 'refused', reason: 'spool-full', detail: error.message };
    }
    throw error;
  }
}

