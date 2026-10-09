// entry.ts — one durable outbound record and its state machine (Landfall Edge
// T070; ported from `external/landfall-cli/internal/spool/entry.go` at pin
// `6d8c3ba`).
//
// FOUR STATES, AND THE INTERESTING ONE IS `publishing`. The Go original takes
// the `Claim` — the transition into `publishing` — BEFORE the network call, not
// after it, so a crash mid-publish is afterwards recognizable as *"outcome
// unknown"* rather than looking like an attempt that never happened. That
// distinction is the whole reason this queue can promise exactly-once delivery
// without a distributed transaction: an entry found in `publishing` after a
// restart is reconciled against the room (did it land?) instead of being blindly
// retried or blindly dropped.
//
// EVERY STATE CHANGE IS AN APPEND OF THE WHOLE RECORD, never an in-place edit.
// An append torn by a crash loses only that line, and the reader discards it; a
// rewrite torn by a crash can lose entries that were already safe.

/**
 * What kind of thing is queued.
 *
 * `capture` and `finding` go to the SAME shipped endpoint
 * (`POST …/edge/contributions`) as different contribution kinds — there is no
 * second write path for CONTRIBUTIONS (`EDGE_AGENT_INTEGRATION.md` §6.2).
 *
 * ⚠️ THE DECISION KINDS BELOW ARE DIFFERENT AND ARE NOT A VIOLATION OF THAT
 * (Landfall Edge T112). A vote, a proposal and a line claim are not
 * contributions to a timeline — they are writes to a decision surface with its
 * own routes, its own guards, its own arbitration and, in the vote's case, a
 * server-side human check (`assertHumanDecision`) that
 * `POST …/edge/contributions` does not and must not perform. Squeezing them
 * through the contribution endpoint would mean an agent could cast a vote by
 * naming a contribution `kind`, which is the entire failure FR-026 exists to
 * prevent. The kind is on the ENTRY rather than in its body so the publisher
 * dispatches on a closed enum instead of sniffing a payload.
 *
 * Each kind names exactly one endpoint; see `SpoolPublisher.publish`.
 */
export type SpoolPayloadKind =
  | 'capture'
  | 'finding'
  /**
   * Two more CONTRIBUTION kinds (feature 20260905-104436-buzz-acp-integration,
   * T030), on the same shipped endpoint as `finding`: a `note` is a finding the
   * server marks `contributionKind: 'note'`, and an `action` is a propose-only
   * remediation suggestion the server stores as `edge.action.proposed` with any
   * execution field dropped (Constitution V). Neither is a decision write; both
   * are attributed to the agent instance at publish time like `finding` is.
   */
  | 'note'
  | 'action'
  | 'vote'
  | 'proposal-open'
  | 'proposal-withdraw'
  | 'line-claim'
  | 'line-release'
  /**
   * ⚠️ A GUARDRAIL PERMISSION DECISION (Landfall Edge T160/T164, US6), AND IT IS
   * ON THIS QUEUE FOR THE REASON THE QUEUE EXISTS RATHER THAN FOR CONVENIENCE.
   *
   * The decision is taken LOCALLY, inside the ACP proxy, because Appendix A6,
   * SC-008 and FR-013 each forbid a network round-trip on a per-tool-call path.
   * What crosses the wire afterwards is the RECORD — plan.md's recorded
   * Principle-IV deviation, verbatim: the audit entry is "queued locally and
   * flushed AT-LEAST-ONCE with an idempotency key". This queue already IS that
   * mechanism: the claim is taken before the POST, the client-supplied key
   * travels with the entry, and `accept` fsyncs before it returns.
   *
   * A second, thinner flush path of its own would have to re-earn crash safety,
   * idempotency and FR-014's retention window — and this is the one payload here
   * where losing an entry means a refusal that really happened, on somebody's
   * laptop, exists nowhere at all.
   */
  | 'action-decision';

export const SPOOL_STATES = ['queued', 'publishing', 'published', 'abandoned'] as const;
export type SpoolState = (typeof SPOOL_STATES)[number];

export interface SpoolEntry {
  /** Local id. Also the `captureId` for a capture, so one row can be correlated
   * between the laptop's `capture` table and the timeline without a second key. */
  id: string;
  incidentId: string;
  kind: SpoolPayloadKind;
  state: SpoolState;
  /** ISO-8601, wall clock. FR-014's purge decides on this field, so it is
   * deliberately the same basis as the mirror's `created_at` rather than a
   * monotonic counter. */
  createdAt: string;
  /** Client-supplied, required (FR-003/FR-010). The server dedupes on it. */
  idempotencyKey: string;
  /**
   * sha256 of the redacted payload. Present so a deliberate finding that
   * duplicates an existing one is recognized as the same finding even when the
   * agent minted a fresh idempotency key for it (T076) — dedupe on the key OR
   * the content, never by silently discarding something that is genuinely new.
   */
  contentHash: string;
  /** The REDACTED body, exactly as it will be POSTed. Redaction happens before
   * the entry touches disk — see `capture/pipeline.ts`. */
  body: Record<string, unknown>;
  /**
   * The path segment this write targets: a `proposalId` for a vote or a
   * withdrawal, a `claimId` for a release. Absent for the kinds that POST to a
   * collection.
   *
   * ⚠️ ON THE ENTRY RATHER THAN IN `body`, and the separation is the same one
   * `EdgeController.contribute` makes for `idempotencyKey`: it is TRANSPORT
   * addressing, not part of what is being said. Left in `body` it would be
   * POSTed as a payload field, and — because `HumanVoteSchema` is `.strict()` —
   * rejected as a 400 by the server that is meant to receive it.
   */
  target?: string;
  attempts: number;
  lastError?: string;
}

/** Is this entry still the responder's problem — i.e. does it still owe a
 * publish? Both unresolved states count, which is what makes the bound in
 * `spool.ts` a bound on OUTSTANDING work rather than on file length. */
export function isUnresolved(entry: SpoolEntry): boolean {
  return entry.state === 'queued' || entry.state === 'publishing';
}
