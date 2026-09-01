// capture-redaction.ts — the SERVER side of FR-009's one redaction ruleset
// (Landfall Edge T074; prerequisite for FR-051 in Phase 9).
//
// ⚠️ THE SAME MODULE, NOT AN EQUIVALENT ONE. `libs/edge-redaction` is pure
// TypeScript with no NestJS, no database and no transport, specifically so this
// identical code runs in two places that could not be less alike: inside a
// notarized macOS bundle on a responder's laptop before anything is written to
// disk (§12.1), and here inside `apps/core-api` before an entry reaches the
// timeline (§12.2). That is what makes "one policy, enforced at capture time and
// again at publication time" a property rather than a promise — two
// implementations that agree today are two implementations that will disagree
// eventually, and nobody will notice which one is right.
//
// ⚠️ THE SHAPE IS `libs/artifacts/src/policy.ts`'s, DELIBERATELY: *"the client
// pre-checks with the same policy, but the SERVER is the source of truth."* The
// daemon's pass is a fast local check that also keeps the credential off the
// responder's disk; this pass is the one that decides what reaches the room. A
// client that skipped its own redaction, or one that is not Landfall Edge at
// all, does not get to put a credential on a shared timeline.
//
// ⚠️ SCOPED TO THE CAPTURE KIND ON THE **CONTRIBUTION** SURFACE, AND THAT IS A
// DELIBERATE NARROWING RATHER THAN AN OVERSIGHT. Running it over every
// contribution kind would change the behaviour of the shipped Go CLI's
// `edge.finding` writes — which already redact client-side against this same
// corpus — for every existing customer, inside a feature that is supposed to be
// additive. FR-051's export/view-time enforcement over the whole post-incident
// record is Phase 9's (T187), and it reuses this same module. The narrowing is
// stated here so a later reader sees a decision rather than a gap.
//
// ⚠️ THE **DECISION** SURFACE IS NOT COVERED BY THAT NARROWING, AND IS REDACTED
// HERE TOO (`redactDecisionText` below). A proposal statement, a vote reason, a
// signal reason, a line label and a rule-out statement are each up to 400
// characters of free text a responder typed under pressure
// (`libs/contracts/src/dto/edge-decisions.ts`), appended to an append-only
// timeline and broadcast live to the whole room. None of the compatibility
// reasoning above applies to them: the shipped Go CLI has no decision writes at
// all — `SpoolPayloadKind`'s decision kinds are this feature's, and
// `EdgeController`'s proposal/vote/line routes did not exist before it. What
// DOES apply is `libs/artifacts/src/policy.ts`'s rule the header opens with: the
// Edge daemon pre-checks with the same policy (`ipc/write-verbs.ts` rule 4), and
// the server is the source of truth — for the browser, the chat bridge, and any
// caller that is not Landfall Edge.
import { BadRequestException } from '@nestjs/common';
import { checkNoResidualSecrets, redactDeep, redactText } from '@landfall/edge-redaction';

export interface ServerRedactionOutcome {
  /** The body to append. Redacted; structurally identical to the input. */
  body: Record<string, unknown>;
  /** How many values THIS pass removed. Zero is the expected case for a Landfall
   * Edge client that already redacted; a non-zero count means the client's pass
   * missed something or the client was not Landfall Edge. */
  serverRedactionCount: number;
  /** Present when something survived redaction that must never be published.
   * Names the CLASS only — never a sample of the value, never an offset, never a
   * length, since an offset plus a length is most of a secret. */
  violation?: string;
}

/**
 * Redact one capture body server-side and report what happened.
 *
 * Returns rather than throws so the caller decides the HTTP shape. A violation
 * is fail-closed at the call site (the entry does not append), consistent with
 * `serializeCapture`'s posture — a silent second-pass repair would leave the
 * defect in place for the next field.
 */
export function redactCaptureServerSide(
  body: Record<string, unknown>,
): ServerRedactionOutcome {
  const redaction = redactDeep(body);
  const check = checkNoResidualSecrets(JSON.stringify(redaction.value));
  return {
    body: redaction.value,
    serverRedactionCount: redaction.redactionCount,
    ...(check.ok ? {} : { violation: check.kind }),
  };
}

/**
 * Redact ONE human-typed prose field on its way onto the timeline, and refuse
 * the write if credential material survived.
 *
 * ⚠️ THE SAME RULESET, REACHED THROUGH THE SAME MODULE — `redactText` is
 * `redactDeep`'s single-string sibling over the identical `ALL_REDACTORS` list,
 * so a detector added to `libs/edge-redaction` covers a vote reason with no
 * second edit here. That property is asserted directly rather than trusted; see
 * `test/integration/postmortem-redaction.integration-spec.ts`'s "ONE RULESET"
 * case.
 *
 * ⚠️ ONE FIELD AT A TIME, NOT `redactDeep` OVER THE WHOLE PAYLOAD, and the
 * narrowing is the point. These payloads also carry `lineKey`, `subject`,
 * `claimId` and `humanActorId` — addressing, not prose. `lineKey` in particular
 * is what FR-029's exclusivity and FR-031's targeting match on by EXACT EQUALITY
 * after normalization (`line-claims.service.ts`'s `isSameLine`), and a
 * `[redacted]` marker written into one would silently stop a rejected proposal
 * from ever reaching the person holding the line it contradicts. Those fields
 * are already constrained to bare identifiers by their `.strict()` schemas at
 * the HTTP boundary, which is the control that fits them; prose has no shape to
 * constrain, which is why it gets this one.
 *
 * ⚠️ FAIL CLOSED, NEVER SILENTLY REPAIR. A residual violation throws, exactly as
 * `contribute()` refuses a capture — a silent second-pass repair would leave the
 * defect in place for the next field (`serializeCapture`'s own posture). The
 * message names the CLASS and nothing else: an error string is a log line, and
 * logging what we just refused to publish would defeat refusing it.
 *
 * @param what how the field is named back to the caller ("vote reason"), never
 *             its value.
 */
export function redactDecisionText(what: string, text: string): string {
  const redaction = redactText(text);
  const check = checkNoResidualSecrets(redaction.value);
  if (!check.ok) {
    throw new BadRequestException(`that ${what} was rejected: a ${check.kind} survived redaction`);
  }
  return redaction.value;
}

/**
 * Merge the client's reported redaction count with this pass's.
 *
 * ⚠️ ADDITIVE, AND `redacted` IS A DISJUNCTION. The client's count describes
 * work done on a machine the server cannot see, so it cannot be recomputed here
 * and must not be overwritten with a locally-derived number — an entry the
 * daemon redacted twice and the server redacted zero times is still an entry
 * that was redacted, and reporting `redacted: false` for it would be the silent
 * rewrite `redact.go`'s earned rule exists to prevent.
 */
export function mergeRedactionMarkers(
  clientCount: unknown,
  clientRedacted: unknown,
  serverCount: number,
): { redactionCount: number; redacted: boolean } {
  const client = Number.isFinite(Number(clientCount)) ? Math.max(0, Number(clientCount)) : 0;
  const total = client + serverCount;
  return { redactionCount: total, redacted: clientRedacted === true || total > 0 };
}
