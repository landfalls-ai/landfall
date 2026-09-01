// edge-guardrail.ts — the guardrail permission-decision contract (Landfall Edge,
// FR-037/FR-038; task T012, `contracts/control-plane.md` §7).
//
// The Full tier's guardrail PDP decides LOCALLY, inside the ACP proxy, at ACP's
// own `session/request_permission` handshake — Appendix A6, SC-008 and FR-013
// all forbid a network round-trip on the agent's path. What crosses the wire is
// therefore not the decision *request* but its *record*: an already-taken
// allow/deny, flushed at-least-once to the hash-chained audit log (the recorded
// Principle IV deviation, plan.md Complexity Tracking).
//
// SAME POSTURE AS `edge-capture.ts`, for a sharper reason. A decision record is
// generated from a tool call the agent was about to make, so it is the payload
// in this whole feature with the shortest path from a raw command line to the
// server:
//
//   * `.strict()` — an unknown key is a 400, never silently stripped.
//   * `classification` is a closed enum, fixed server-side. The rule set matches
//     on it, so a client that could invent one could invent a class no rule
//     covers and walk past the PDP.
//   * NO FIELD IS WIDE ENOUGH TO HOLD A COMMAND LINE. `data-model.md` §11 is
//     explicit: "Never the raw command — classification + rule id only." The one
//     prose field, `reason`, is bounded to a single short line AND is the
//     matched RULE's own configured reason, echoed back so the audit entry is
//     self-describing — never anything derived from the tool call. A schema
//     cannot enforce provenance, so the PDP (T171) copies it from the rule it
//     matched, the server prefers the rule's own stored text whenever `ruleId`
//     resolves, and this comment is why.
import { z } from 'zod';

import { IdempotencyKeySchema } from './edge-capture';

/**
 * The closed classification vocabulary — what CLASS of action the agent asked
 * to take. Deliberately coarse, for the same reason `INTENT_CATEGORIES` is:
 * a rule set that matched on anything finer would be matching on the command.
 *
 * This is the enum `Organization.guardrailConfig`'s rule targets are validated
 * against at save time (`contracts/control-plane.md` §8), which is what makes
 * "a client cannot invent vocabulary" true on both ends of the same wire.
 * Adding a class is a deliberate change to the rule editor, the PDP's local
 * matcher and this enum — the intended friction.
 */
export const ACTION_CLASSIFICATIONS = [
  /** Create, modify or destroy cloud/cluster infrastructure. */
  'infra-mutate',
  /** Deploy, roll back, or scale a running service. */
  'deploy',
  /** Write, delete or migrate data in a datastore. */
  'data-write',
  /** Change routing, DNS, load balancing or a feature flag. */
  'traffic-shift',
  /** Restart, kill or evict a process, pod or instance. */
  'restart',
  /** Read or mint a credential, secret or signed URL. */
  'credential-access',
  /** Write or delete on the local filesystem outside an approved root. */
  'filesystem-write',
  /** Outbound network call to a non-approved endpoint. */
  'network-egress',
  /** Classified, matched a rule, and none of the above. */
  'other',
] as const;
export type ActionClassification = (typeof ACTION_CLASSIFICATIONS)[number];

/** What the PDP decided. Two values, and both are recorded — writing on
 * `allowed` too is what makes FR-038's "every permission decision" true. */
export const ACTION_OUTCOMES = ['allowed', 'denied'] as const;
export type ActionOutcome = (typeof ACTION_OUTCOMES)[number];

/**
 * A rule id. Bare identifier, bounded — it names a rule in the tenant's
 * `guardrailConfig`, so it is server-authored vocabulary, not free text.
 */
export const ruleIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const RuleIdSchema = z.string().regex(ruleIdPattern, {
  message: 'ruleId must be a bare identifier of at most 64 characters',
});

/**
 * The maximum length of the one prose field on this schema.
 *
 * 160 characters, and the number is a decision rather than a round one: it is
 * long enough for a rule reason a responder can act on ("production database
 * writes are refused while an incident is open; ask for approval in the war
 * room") and short enough that it cannot carry a realistic destructive command
 * with its flags, paths and arguments intact. It is a bound, not a proof —
 * the proof is that the PDP never puts the command here in the first place.
 */
export const DECISION_REASON_MAX = 160;

/** ASCII control characters and DEL — see `edge-capture.ts` for why this is a
 * refusal rather than a format. */
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export const DecisionReasonSchema = z
  .string()
  .min(1)
  .max(DECISION_REASON_MAX)
  .refine((v) => !CONTROL_CHAR_RE.test(v), {
    message:
      'decision reason must be a single line with no control characters — it is the text of the matched rule, never the command',
  });

/**
 * One guardrail permission decision, as the Edge daemon flushes it.
 *
 * Nothing here identifies the actor: `humanActorId`, `agentInstanceId` and
 * `incidentId` are resolved server-side from the edge session and the route,
 * exactly as every other Edge write does (INV-1), and are stamped onto the
 * audit metadata there. A client that could name its own agent instance could
 * attribute a refusal to somebody else's session.
 */
export const ActionDecisionSchema = z
  .object({
    /** Stable id for this decision, generated on the investigator's machine. */
    decisionId: z.string().uuid(),
    /** Allowed or denied — both are recorded (FR-038). */
    outcome: z.enum(ACTION_OUTCOMES),
    /** What class of action this was. Never what the command was. */
    classification: z.enum(ACTION_CLASSIFICATIONS),
    /**
     * The rule that decided it, when a rule did. Absent on an `allowed`
     * decision that matched no rule at all — which is the common case and is
     * still recorded, because "no rule refused this" is a permission decision.
     */
    ruleId: RuleIdSchema.optional(),
    /** The matched rule's own configured reason — see the file header. */
    reason: DecisionReasonSchema.optional(),
    /** When the PDP decided, on the investigator's machine (ISO-8601).
     * ADVISORY for ordering (A7); load-bearing for the audit record, which is
     * why it travels rather than being stamped at flush time — a decision made
     * during a partition and flushed an hour later is not an hour-old
     * decision. */
    decidedAt: z.string().datetime(),
    /**
     * Whether the decision was taken while the control plane was unreachable.
     *
     * NOT cosmetic: it is the field that makes the recorded Principle IV
     * deviation visible in the audit log rather than hidden in it. A `true`
     * here says this entry was not tamper-evident between `decidedAt` and its
     * arrival, and a reader of the record is entitled to know that.
     */
    decidedOffline: z.boolean(),
    /** At-least-once delivery makes a flush retry safe (FR-038 + §7). */
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type ActionDecision = z.infer<typeof ActionDecisionSchema>;

/**
 * One guardrail rule, as it is stored in `Organization.guardrailConfig`
 * (`data-model.md` §11). Declared here rather than in the service so the rule
 * set is validated identically where it is SAVED (core-api), where it is
 * DISTRIBUTED (the realtime channel), and where it is ENFORCED (the daemon's
 * local PDP) — three readers, one declaration.
 */
export const GUARDRAIL_ACTIONS = ['refuse', 'require-human'] as const;
export type GuardrailAction = (typeof GUARDRAIL_ACTIONS)[number];

export const GuardrailRuleSchema = z
  .object({
    ruleId: RuleIdSchema,
    classification: z.enum(ACTION_CLASSIFICATIONS),
    action: z.enum(GUARDRAIL_ACTIONS),
    reason: DecisionReasonSchema,
  })
  .strict();
export type GuardrailRule = z.infer<typeof GuardrailRuleSchema>;

/**
 * The distributed rule set. `version` lets the daemon tell a refreshed set from
 * a replayed one, and `asOf` is what the panel renders as "guardrails stale" —
 * `contracts/panel-daemon-ipc.md` requires staleness be visible, not inferred,
 * and a stale set keeps enforcing and may never relax.
 */
export const GuardrailConfigSchema = z
  .object({
    enabled: z.boolean(),
    version: z.number().int().min(0),
    asOf: z.string().datetime(),
    rules: z.array(GuardrailRuleSchema).max(200),
  })
  .strict();
export type GuardrailConfig = z.infer<typeof GuardrailConfigSchema>;
