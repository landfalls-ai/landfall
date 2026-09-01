// serialize.ts — THE single chokepoint every Edge payload passes through on its
// way out (Landfall Edge, FR-009/FR-051; task T020).
//
// SHAPE BORROWED, FUNCTION NOT. This mirrors
// `libs/mcp-gateway/src/redact.ts`'s `serializeToolResult()` — redact,
// serialize, ASSERT, throw — because that idiom is the reason 042's guarantee is
// a property rather than a habit: both layers are applied exactly once, in one
// place, and cannot be forgotten by a new caller.
//
// ⚠️ IT DOES NOT CALL THAT FUNCTION, AND THE REASON IS CONCRETE, NOT STYLISTIC.
// `serializeToolResult` drops every key in its `RAW_ID_KEYS` set
// (`redact.ts:56-69`), which includes `humanactorid`, `remediationid` and
// `incidentid` — keys an Edge payload legitimately carries, because an Edge
// write is scoped to an incident and attributed to a participant. And
// `assertNoRawIdentifiers` throws on any UUID-shaped string, which would throw
// on `CapturedActivity.captureId`, on `decisionId`, and on the very
// `idempotencyKey` FR-003 requires. Reusing it directly would refuse every
// legitimate payload; what transfers is its DETECTORS and its FAIL-CLOSED
// POSTURE, which is what this module takes.
//
// TWO-SIDED BY CONSTRUCTION, following `libs/artifacts/src/policy.ts`. The same
// module runs on the daemon (before an entry is spooled to disk) and
// server-side (FR-051, before a post-incident record is served or exported), so
// the pre-check a client makes for a fast local error and the enforcement the
// server performs are the SAME code, not two implementations that agree today.
// `libs/artifacts/src/policy.ts` states the rule this follows: the client
// pre-checks with the same policy, but the SERVER is the source of truth.
//
// FAIL CLOSED, NEVER SILENTLY REPAIR. A violation THROWS. A silent second-pass
// repair would leave the defect in place for the next field, which is exactly
// the reasoning `mcp-gateway`'s own header records (SC-013/SC-014).
import { redactDeep, type RedactionResult } from './redact';
import { type Redactor, ALL_REDACTORS } from './redactors';

/**
 * The residual detectors: what must NOT survive a redaction pass.
 *
 * Deliberately NARROWER than `mcp-gateway`'s: no UUID check and no raw-id key
 * set (see the module header). What is kept is unambiguous CREDENTIAL MATERIAL,
 * whose presence after a redaction pass means a detector missed, not that a
 * legitimate identifier happened to look wrong.
 */
const RESIDUAL_DETECTORS: ReadonlyArray<{ kind: string; re: RegExp }> = [
  /** A JWT — three base64url segments separated by dots.
   *
   * ⚠️ THE BASE64-WRAPPED FORM (`ZXlK…`, a JWT that was itself base64'd) IS
   * DELIBERATELY ABSENT, AND THAT IS A DECISION RATHER THAN AN OVERSIGHT — it
   * was raised, and a check here would not have done the job. The corpus's
   * `jwt-base64` rule removes that shape WHOLE (`redactors.ts`'s span rule), so
   * the only thing a residual check could add is a backstop against that rule
   * under-redacting — and it cannot: a partial removal writes `[redacted]` into
   * the middle of the run, and the brackets break the contiguous base64 any
   * `ZXlK…` pattern needs, so the check passes on precisely the input that
   * leaked. That is not hypothetical; it is what the defect this ruleset was
   * fixed for actually produced. A looser "long base64 run" pattern would catch
   * it, and would also REFUSE payloads no detector redacts — and a refusal here
   * drops a responder's capture entirely (`capture/pipeline.ts`), which is a
   * real cost paid for no coverage. The guarantee lives where it can be
   * enforced: at the redactor, asserted over the whole corpus in
   * `test/gitleaks-redaction-span.spec.ts`. */
  { kind: 'JWT-shaped string', re: /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/ },
  /** Vendor-prefixed keys, the same families the ported CLI detector covers.
   * Their survival past redaction is unambiguous evidence of a miss. */
  {
    kind: 'vendor-prefixed key',
    re: /\b(?:sk-[A-Za-z0-9]{8,}|ghp_[A-Za-z0-9]{8,}|gho_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{12,})\b/,
  },
  /** A PEM private-key body. The ported detector keeps the BEGIN/END markers on
   * purpose, so a surviving marker pair with a body between them is a miss. */
  {
    kind: 'PEM private key body',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?!\[redacted\])[\s\S]*?-----END/,
  },
  /** A URL with inline credentials. */
  { kind: 'URL with inline credentials', re: /\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s:/@]+:(?!\[redacted\])[^\s@]+@/ },
];

/** Thrown when a serialized Edge payload carries something it must never carry.
 *
 * ⚠️ CARRIES NO SAMPLE OF THE OFFENDING VALUE, and never will. An error message
 * is a log line, and logging the thing we just refused to publish would defeat
 * the entire point of refusing it. `mcp-gateway`'s `RedactionViolation` states
 * the same rule for the same reason; this class exists separately only because
 * the two modules assert different things. */
export class EdgeRedactionViolation extends Error {
  constructor(readonly kind: string) {
    super(`edge redaction violation: serialized payload still contains a ${kind}`);
    this.name = 'EdgeRedactionViolation';
  }
}

export type CapturePolicyResult =
  | { ok: true }
  | { ok: false; kind: string; reason: string };

/**
 * The pure, total, non-throwing half. Returns WHAT is wrong, never the value.
 *
 * Callers that want a decision rather than an exception — the panel deciding
 * whether to show an entry, a server route deciding between 202 and 422 — use
 * this; `serializeCapture` is the enforcing wrapper over it.
 */
export function checkNoResidualSecrets(serialized: string): CapturePolicyResult {
  for (const { kind, re } of RESIDUAL_DETECTORS) {
    if (re.test(serialized)) {
      return {
        ok: false,
        kind,
        // The reason names the CLASS and nothing else. No offset, no excerpt,
        // no length — an offset plus a length is most of a secret.
        reason: `a ${kind} survived redaction`,
      };
    }
  }
  return { ok: true };
}

/**
 * THE chokepoint. Redact → serialize → assert → throw.
 *
 * Every Edge payload leaves through this function: a captured activity on its
 * way to the spool, a decision record on its way to the audit flush, and a
 * post-incident record section on its way to a reader (FR-051 applies the SAME
 * ruleset as FR-009 — one policy, enforced at capture time and again at
 * export/view time, never two separately-maintained ones).
 *
 * Returns the serialized string AND the redaction outcome, because the caller
 * has to record `redactionCount`/`redacted` onto the entry: FR-009's
 * counted-and-surfaced discipline means the responder is told, and a function
 * that redacted silently and returned only a string would make that impossible
 * without a second pass.
 */
export function serializeCapture<T>(
  payload: T,
  redactors: readonly Redactor[] = ALL_REDACTORS,
): { serialized: string; redaction: RedactionResult<T> } {
  const redaction = redactDeep(payload, redactors);
  const serialized = JSON.stringify(redaction.value);
  const check = checkNoResidualSecrets(serialized);
  if (!check.ok) {
    throw new EdgeRedactionViolation(check.kind);
  }
  return { serialized, redaction };
}
