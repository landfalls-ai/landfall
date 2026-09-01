// pdp.ts — the local, default-deny policy decision point (Landfall Edge
// T160/T166/T174; `contracts/acp-extension.md` §5, `data-model.md` §11,
// FR-037/FR-038).
//
// ⚠️ IT SITS AT ACP'S OWN `session/request_permission` HANDSHAKE, WHICH POINTS
// THE RIGHT WAY. The AGENT asks the CLIENT, and Edge is the client toward the
// adapter (`acp-extension.md` §0 Correction 1) — so the proxy is
// ARCHITECTURALLY the correct place for a guardrail, not merely a convenient
// one. Nothing has to be intercepted, wrapped or inferred: the adapter is
// already asking Landfall a question, and this is Landfall's answer.
//
// ⚠️ NO NETWORK ON THIS PATH. EVER. Appendix A6, SC-008 (≤200 ms) and FR-013 all
// forbid a round-trip per tool call, independently, and the failure is the same
// each time: a network hop in front of a permission decision turns a partition
// into a HUNG TOOL CALL. Everything this function reads is already on the
// machine — `rules.ts`'s cache and the classification computed locally. It is
// SYNCHRONOUS by construction so a future edit cannot quietly `await` a fetch.
//
// ── THE TWO FAILURE DIRECTIONS, WHICH ARE OPPOSITE ON PURPOSE ──────────────
//
//   FAIL CLOSED ON THE RULES. A stale-but-present set still refuses, may NEVER
//   relax on staleness, and surfaces its staleness. An unreadable cache refuses
//   every classified action — `rules.ts`'s `integrity()` carries that state
//   precisely so it is not confused with "this org configured none".
//
//   FAIL OPEN ONLY ON THE DAEMON'S OWN ABSENCE. FR-040 and SC-012 REQUIRE that
//   an investigator can quit Edge and keep working, so a guardrail that survived
//   Edge's absence would be a guardrail that could strand somebody mid-incident.
//   That direction is not implemented HERE — it is implemented by this process
//   not existing — which is exactly why `GuardrailStatus` (T171) has to make
//   guardrail-inactive VISIBLE rather than inferable.
//
// ⚠️ AND THAT IS THE HONEST LIMIT, STATED IN THE PRODUCT RATHER THAN ONLY IN THE
// PLAN: **FR-037 is a guardrail against an agent's MISTAKE, not a control
// against a determined HUMAN.** A regulated buyer will otherwise read it as the
// stronger claim.
//
// ── T166: TWO MEANINGS OF "PERMISSION DECISION", KEPT STRUCTURALLY DISTINCT ─
//
// A RULE refused this, and a NAMED HUMAN refused this, are different mechanisms
// with different actors and different latencies. `data-model.md` §11 states the
// consequence of merging them: *"If they share one endpoint or one action name,
// FR-050 cannot separate 'a rule refused this' from 'a named human refused
// this.'"* So:
//
//   • a rule decision produces `outcome: 'allowed' | 'denied'` with a `ruleId`,
//     recorded as `edge.action.decided` with `actorType: 'agent'`;
//   • a `require-human` rule produces NEITHER. It produces `held-for-human`,
//     which is not a decision at all — it is a request routed to
//     `RemediationService.propose` and the war-room approve UI, whose eventual
//     answer is recorded against the HUMAN's identity, with a timestamp, by the
//     existing approval path (US6 AC3).
//
// The two never share an outcome value, and `us6-guardrail-refusal.spec.ts`
// asserts that a `require-human` rule can never produce a `denied` record.
import {
  type ActionClassification,
  type ActionDecision,
  type GuardrailRule,
} from '@landfall/contracts';

import { auditTargetId, classifyToolCall, type ToolCallShape } from './classify';
import type { GuardrailRules } from './rules';

/**
 * What the PDP decided about one tool call.
 *
 * ⚠️ DECLARED AS DATA AND DERIVED INTO A TYPE, RATHER THAN AS A BARE UNION,
 * BECAUSE ONE CALLER HAS TO CHECK IT AT RUNTIME. A Full-tier decision is made in
 * the editor-spawned ACP process and crosses the daemon socket to be recorded
 * (`ipc/protocol.ts`'s `ACP_VERBS`), and what arrives over a socket is untrusted
 * input rather than a `PdpOutcome`. A second hand-written list of these four
 * names at that boundary is a list that drifts the day a fifth is added — and
 * the drift would surface as a decision that validates as nothing and is
 * silently not recorded, which is the exact failure FR-038 is about.
 */
export const PDP_OUTCOMES = [
  /** No rule refused it. Recorded anyway — see FR-038. */
  'allow',
  /** A rule refused it (FR-037). */
  'refuse',
  /** A rule requires a named human to decide. NOT a refusal — see T166. */
  'held-for-human',
  /** Not a state-changing action; no guardrail applies and nothing is
   * recorded. Distinct from `allow`, which is a DECISION about an action a rule
   * could have covered. */
  'not-applicable',
] as const;
export type PdpOutcome = (typeof PDP_OUTCOMES)[number];

export interface PdpDecision {
  outcome: PdpOutcome;
  /** Absent only on `not-applicable`. */
  classification?: ActionClassification;
  /** The rule that decided, when one did. Absent on an `allow` that matched no
   * rule — which is the common case and is still a permission decision. */
  ruleId?: string;
  /** The matched RULE'S OWN configured reason, copied verbatim
   * (`edge-guardrail.ts`'s header: "never anything derived from the tool
   * call"). A schema cannot enforce provenance; this line is where it is
   * enforced. */
  reason?: string;
  /** True when the rule set could not be read at all — the fail-closed refusal
   * that has no rule behind it. Surfaced so an operator can tell it from a real
   * policy refusal. */
  integrityRefusal?: boolean;
  /** Which enforcement the SESSION actually has (T174). `blocking` means the
   * refusal is real; `advisory` means it was recorded and NOT enforced. */
  enforcement: GuardrailEnforcement;
}

/**
 * T174 (2) — what a session can actually DO with a refusal.
 *
 * ⚠️ RECORDED ON THE SESSION AND NEVER INFERRED FROM THE TIER. The Full tier is
 * always `blocking`: the proxy holds the `session/request_permission` response,
 * so a refusal is a refusal. The Default tier is `blocking` only where the
 * harness's lifecycle hooks can return a synchronous DENY — Claude Code's
 * `PreToolUse` blocks a tool call on a non-zero exit
 * (`specs/20260822-golang-cli-rewrite/inventory.md:279`) — and `advisory`
 * everywhere else. A harness whose hooks are advisory-only must NOT be
 * presented as enforcing, and T171's status surface and T130's picker copy both
 * read this field.
 */
export const GUARDRAIL_ENFORCEMENTS = ['blocking', 'advisory'] as const;
export type GuardrailEnforcement = (typeof GUARDRAIL_ENFORCEMENTS)[number];

/**
 * The synthetic rule id used when the cache is unreadable.
 *
 * A rule id rather than an empty field because `edge-guardrail.ts`'s
 * `RuleIdSchema` is a bare identifier and the audit record has to say WHY.
 * Namespaced with `landfall.` so it can never collide with a tenant's own.
 */
export const INTEGRITY_RULE_ID = 'landfall.guardrail-set-unreadable';

export interface PdpOptions {
  rules: GuardrailRules;
  /** What this session can execute. See {@link GuardrailEnforcement}. */
  enforcement: GuardrailEnforcement;
}

/**
 * Decide one tool call.
 *
 * ⚠️ SYNCHRONOUS, PURE OVER ITS INPUTS, AND TOTAL. No `await`, no I/O beyond the
 * synchronous cache read, and no throw: the caller is holding an ACP request
 * open on the investigator's agent's path.
 *
 * ⚠️ FIRST MATCHING RULE WINS, AND `refuse` BEATS `require-human` AT THE SAME
 * CLASSIFICATION. Two rules on one classification is a misconfiguration rather
 * than a policy, and resolving it toward the STRONGER answer is the only
 * direction that cannot be exploited by adding a rule.
 */
export function decidePermission(call: ToolCallShape, options: PdpOptions): PdpDecision {
  const classification = classifyToolCall(call);
  if (!classification) {
    return { outcome: 'not-applicable', enforcement: options.enforcement };
  }

  // Fail closed on the rules: an unreadable set refuses everything it can
  // classify. Checked BEFORE `activeRules()`, which would otherwise report an
  // empty list and read as "no rule covers this".
  if (options.rules.integrity() === 'unreadable') {
    return {
      outcome: 'refuse',
      classification,
      ruleId: INTEGRITY_RULE_ID,
      reason:
        'Landfall cannot read this organization\'s guardrail rules, so it refuses rather than guessing. Reconnect to refresh them.',
      integrityRefusal: true,
      enforcement: options.enforcement,
    };
  }

  const matching = options.rules
    .activeRules()
    .filter((rule) => rule.classification === classification);
  const rule = pickStrongest(matching);

  if (!rule) {
    // ⚠️ AN ALLOW IS STILL A DECISION AND IS STILL RECORDED (FR-038). "Writing
    // on `allowed` too is what makes it 'every permission decision'"
    // (`data-model.md` §11). Skipping it would make the audit log a record of
    // refusals, from which nobody can tell whether the guardrail ran at all.
    return { outcome: 'allow', classification, enforcement: options.enforcement };
  }

  return {
    outcome: rule.action === 'refuse' ? 'refuse' : 'held-for-human',
    classification,
    ruleId: rule.ruleId,
    // Copied from the matched rule, never derived from the call.
    reason: rule.reason,
    enforcement: options.enforcement,
  };
}

/** `refuse` beats `require-human`; otherwise the first declared rule wins. */
function pickStrongest(rules: readonly GuardrailRule[]): GuardrailRule | undefined {
  return rules.find((rule) => rule.action === 'refuse') ?? rules[0];
}

/**
 * The durable record for a decision, in `ActionDecisionSchema`'s shape.
 *
 * ⚠️ `held-for-human` PRODUCES NO RECORD FROM HERE, AND THAT IS T166. The human's
 * eventual answer is recorded against THEIR identity by the approval path; a
 * record written here would attribute a human's decision to the agent's session
 * with `actorType: 'agent'`, which is precisely the merge FR-050 forbids.
 *
 * ⚠️ AND NOTHING FROM THE TOOL CALL REACHES THIS OBJECT. `classification`,
 * `ruleId` and the rule's own `reason` — that is the whole payload. There is no
 * field wide enough for a command line, by construction of the schema, and
 * nothing here would fill one if there were.
 */
export function decisionRecord(
  decision: PdpDecision,
  meta: { decisionId: string; decidedAt: string; decidedOffline: boolean; idempotencyKey: string },
): ActionDecision | undefined {
  if (decision.outcome === 'not-applicable' || decision.outcome === 'held-for-human') return undefined;
  return {
    decisionId: meta.decisionId,
    outcome: decision.outcome === 'refuse' ? 'denied' : 'allowed',
    classification: decision.classification!,
    ...(decision.ruleId ? { ruleId: decision.ruleId } : {}),
    ...(decision.reason ? { reason: decision.reason } : {}),
    decidedAt: meta.decidedAt,
    decidedOffline: meta.decidedOffline,
    idempotencyKey: meta.idempotencyKey,
  };
}

/**
 * The `_meta` payload a refusal carries back to the adapter
 * (`acp-extension.md` §5's refusal example).
 *
 * ⚠️ THE AGENT IS TOLD *WHY*, THROUGH A FIELD IT ALREADY READS (FR-037). A bare
 * deny leaves a model to guess, and a guessing model retries with a variation —
 * which is a refused destructive action turning into several attempts at one.
 */
export const REFUSAL_META_KEY = 'ai.landfalls.edge/refusal';

export function refusalMeta(
  decision: PdpDecision,
  context: { incidentId: string; decidedOffline: boolean },
): Record<string, unknown> {
  return {
    [REFUSAL_META_KEY]: {
      ...(decision.ruleId ? { ruleId: decision.ruleId } : {}),
      reason: decision.reason ?? 'refused by a Landfall guardrail',
      classification: decision.classification,
      incidentId: context.incidentId,
      decidedOffline: context.decidedOffline,
      // T174 (3), on the wire as well as in the copy: an advisory session says
      // so, so an agent is never told it was blocked by something that did not
      // block it.
      enforcement: decision.enforcement,
    },
  };
}

/** The audit record's `targetId`. Re-exported so the one call site that needs it
 * does not reach past this module into the classifier. */
export { auditTargetId };
