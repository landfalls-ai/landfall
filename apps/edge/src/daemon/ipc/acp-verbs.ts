// acp-verbs.ts — the two verbs the FULL TIER'S ACP PROCESS calls
// (`ipc/protocol.ts`'s `ACP_VERBS`; FR-008, FR-013, FR-038).
//
// ⚠️ THESE EXIST BECAUSE THE TIER THAT DECIDES AND THE PROCESS THAT CAN RECORD
// ARE NOT THE SAME PROCESS. `contracts/acp-extension.md` §0 Correction 1: in ACP
// the CLIENT spawns the AGENT, so the investigator's EDITOR spawns
// `src/acp-agent/main.ts` and launchd spawns the daemon. The ACP process holds
// the pipe, so it makes every Full-tier guardrail decision and sees every
// `session/update` — and it owns NEITHER the outbound spool (`data-model.md`
// §10: one writer per file, and it is the daemon) NOR `CapturePipeline`. Without
// these two verbs the Full tier enforces correctly and records nothing at all.
//
// ── WHAT THIS FILE IS ACTUALLY FOR: THE RE-VALIDATION ──────────────────────
//
// Both payloads arrive over a Unix socket whose access control is `0700` on the
// run directory and nothing else (`ipc/server.ts`'s header — Node exposes no
// `SO_PEERCRED`, so there is no way to ask the kernel who is on the far end).
// That admits this user's processes and no other user's, which is the same trust
// the capture hook bridge already has. It is NOT a reason to believe the bytes:
// one of these payloads ends up in a HASH-CHAINED AUDIT LOG that nobody can
// redact after the fact, and the other ends up in the capture pipeline. So every
// field is read individually, against the closed enum or pattern the SERVER will
// validate it with, and anything else on the object is dropped rather than
// forwarded.
//
// ⚠️ AND A FIELD THAT FAILS IS A REFUSAL, NOT A SILENT REPAIR. A decision whose
// `ruleId` does not parse is not recorded with the id quietly stripped: an audit
// entry saying "denied, by no rule in particular" is a worse artifact than a
// refusal with a reason, because a reader cannot tell it from the common case
// (`allow` matching no rule) that legitimately has no id.
import {
  ACTION_CLASSIFICATIONS,
  DECISION_REASON_MAX,
  ruleIdPattern,
  type ActionClassification,
} from '@landfall/contracts';

import { CAPTURE_HOSTS, type HarnessEvent } from '../capture/classify';
import { asRecord, asString } from '../capture/hooks/types';
import { GUARDRAIL_ENFORCEMENTS, PDP_OUTCOMES, type PdpDecision } from '../guardrails/pdp';
import type { FlushOutcome } from '../guardrails/flush';
import type { AcpVerb, CaptureEventAck, GuardrailDecisionAck } from './protocol';
import type { VerbHandler } from './server';

export interface AcpVerbDeps {
  /**
   * Offer one normalized event to `CapturePipeline`. Synchronous and
   * non-throwing by that class's own contract — FR-013 is unconditional, and
   * the caller on the far end of this socket is inside the investigator's own
   * agent turn.
   */
  offer: (event: HarnessEvent) => boolean;
  /**
   * Record one already-made, already-enforced decision on the SAME audit and
   * room-visible path a Default-tier hook-gate decision takes
   * (`guardrails/flush.ts`). One path, so FR-038's "every permission decision"
   * cannot come to mean "every decision made by the tier we happened to wire".
   */
  record: (decision: PdpDecision, call: { name?: string }) => FlushOutcome;
}

/**
 * ASCII control characters and DEL.
 *
 * Repeated from `edge-guardrail.ts`'s `DecisionReasonSchema` rather than
 * imported, because that constant is not exported — and repeating the CHECK is
 * safe in a way repeating a LIST would not be: this one is a fixed property of
 * the character set, not a vocabulary that can grow.
 */
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/** The bound on the one string that travels onward from a decision. Anything
 * longer than this could not have come from a validated `GuardrailRule`, whose
 * `reason` is the same `DecisionReasonSchema`. */
function readReason(value: unknown): string | undefined | 'invalid' {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0) return 'invalid';
  if (value.length > DECISION_REASON_MAX || CONTROL_CHAR_RE.test(value)) return 'invalid';
  return value;
}

/**
 * Read a `PdpDecision` off the wire, or say why not.
 *
 * ⚠️ IT NEVER SYNTHESIZES A MISSING FIELD. `enforcement` in particular is not
 * defaulted to `blocking`: T174's whole point is that enforcement is a MEASURED
 * property of the session, and a decision record claiming an action was blocked
 * by a session that could not block is the exact lie that requirement exists to
 * prevent.
 */
export function readPdpDecision(value: unknown): PdpDecision | { error: string } {
  const record = asRecord(value);
  if (!record) return { error: 'a decision must be an object' };

  const outcome = PDP_OUTCOMES.find((candidate) => candidate === record.outcome);
  if (!outcome) return { error: 'the decision outcome is not one this daemon knows' };

  const enforcement = GUARDRAIL_ENFORCEMENTS.find((candidate) => candidate === record.enforcement);
  if (!enforcement) return { error: 'the decision carries no measured enforcement mode' };

  let classification: ActionClassification | undefined;
  if (record.classification !== undefined) {
    classification = ACTION_CLASSIFICATIONS.find((candidate) => candidate === record.classification);
    if (!classification) return { error: 'the decision classification is not one this daemon knows' };
  }

  let ruleId: string | undefined;
  if (record.ruleId !== undefined) {
    if (typeof record.ruleId !== 'string' || !ruleIdPattern.test(record.ruleId)) {
      return { error: 'the decision names a rule id that is not a bare identifier' };
    }
    ruleId = record.ruleId;
  }

  const reason = readReason(record.reason);
  if (reason === 'invalid') {
    // The bound is `DecisionReasonSchema`'s, and a reason that exceeds it could
    // not have come from a rule the daemon itself applied. See the header for
    // why this refuses rather than truncating.
    return { error: 'the decision reason is not the shape a rule reason takes' };
  }

  return {
    outcome,
    enforcement,
    ...(classification ? { classification } : {}),
    ...(ruleId ? { ruleId } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(record.integrityRefusal === true ? { integrityRefusal: true } : {}),
  };
}

/**
 * Read a `HarnessEvent` off the wire.
 *
 * ⚠️ THE CLOSED SET, FIELD BY FIELD, AND NOTHING ELSE SURVIVES. This is the same
 * discipline `capture/hooks/*.ts` applies to a raw hook payload, and it matters
 * for the same reason `capture/classify.ts`'s header gives: what makes SC-007's
 * "zero" provable is that the set of strings which can leave the machine is
 * enumerable from source. A spread of whatever arrived would put an unknown key
 * into the encrypted local `capture` row and, worse, would let a future field be
 * added by a caller rather than by this repo.
 */
export function readHarnessEvent(value: unknown): HarnessEvent | undefined {
  const record = asRecord(value);
  if (!record) return undefined;

  const host = CAPTURE_HOSTS.find((candidate) => candidate === record.host);
  if (!host) return undefined;
  const event = asString(record.event);
  if (!event) return undefined;

  const toolName = asString(record.toolName);
  const command = asString(record.command);
  const path = asString(record.path);
  const resource = asString(record.resource);
  const output = typeof record.output === 'string' ? record.output : undefined;

  // The same rule the tap itself applies: a step with no name, no command and
  // no path is not something a teammate can read, so it is a gap rather than an
  // entry saying an unknown thing happened.
  if (!toolName && !command && !path && !resource) return undefined;

  return {
    host,
    event,
    ...(toolName ? { toolName } : {}),
    ...(command ? { command } : {}),
    ...(path ? { path } : {}),
    ...(resource ? { resource } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(record.failed === true ? { failed: true } : {}),
    ...(typeof record.durationMs === 'number' && Number.isFinite(record.durationMs)
      ? { durationMs: record.durationMs }
      : {}),
    // ⚠️ DROPPED RATHER THAN PASSED THROUGH WHEN IT IS NOT A REAL INSTANT. It is
    // advisory for ordering (A7) but load-bearing for the wire schema, which
    // requires an ISO-8601 datetime — an unparseable value here would fail
    // `CapturedActivitySchema` at the far end of the pipeline and be counted as
    // an `error`, which reads as a bug somewhere else. Absent means "stamp it
    // with the daemon's own clock", which is what `classifyActivity` does.
    ...(isInstant(record.occurredAt) ? { occurredAt: record.occurredAt as string } : {}),
  };
}

function isInstant(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function createAcpVerbs(deps: AcpVerbDeps): Record<AcpVerb, VerbHandler> {
  return {
    /**
     * `captureEvent` — one Full-tier capture event (FR-008).
     *
     * ⚠️ SYNCHRONOUS AND NON-THROWING, FOR THE REASON `hookEvent` IS: the caller
     * is inside the investigator's own agent turn, and FR-013 says capture is
     * dropped, never their work. A rejected payload and a saturated channel both
     * answer `0`, which is an ordinary counted outcome rather than an error.
     */
    captureEvent: (params: Record<string, unknown>): CaptureEventAck => {
      const event = readHarnessEvent(params.event);
      if (!event) return { accepted: 0 };
      return { accepted: deps.offer(event) ? 1 : 0 };
    },

    /**
     * `guardrailDecision` — one Full-tier decision, onto the audit/room path
     * (FR-038).
     *
     * ⚠️ IT PERMITS NOTHING. The tool call was decided and enforced on the ACP
     * `session/request_permission` handshake before this was called; this
     * records what happened. `protocol.ts`'s `FORBIDDEN_VERBS` still holds:
     * there is no verb here that answers a permission request, and none that
     * relaxes a rule.
     */
    guardrailDecision: (params: Record<string, unknown>): GuardrailDecisionAck => {
      const decision = readPdpDecision(params.decision);
      if ('error' in decision) {
        // ⚠️ REFUSED AND NAMED, NEVER SWALLOWED. A malformed decision is the one
        // case where staying quiet would produce exactly the state FR-038
        // forbids — a decision that was made, was enforced, and left no record —
        // with nothing anywhere saying so.
        return { outcome: 'refused', reason: decision.error };
      }

      const call = asRecord(params.call) ?? {};
      const name = asString(call.name);
      const flushed = deps.record(decision, name ? { name } : {});
      return {
        outcome: flushed.outcome,
        ...(flushed.outcome === 'queued' ? {} : { reason: flushed.reason }),
      };
    },
  };
}
