// oncall-routing.ts — routing rules and automatic paging
// (specs/20261017-oncall-routing-autopage, data-model.md, senior design review).
//
// Request bodies for the rules, the reorder, the "Test rules" dry run and the
// views the On-call tab reads, plus the server-only `oncall.routing.decided`
// payload. Bounds are the data model's, enforced before a row is written.
import { z } from 'zod';
import { isSupportedTimeZone, NativeWeekdaySchema } from './native-oncall';

export const ROUTING_LIMITS = {
  nameMax: 100,
  rulesMax: 50,
  valuesMax: 20,
  valueMax: 128,
  tagsMax: 20,
  tagMax: 64,
  windowsMax: 14,
} as const;

export const ROUTING_URGENCIES = ['high', 'low', 'dynamic'] as const;
export const RoutingUrgencySchema = z.enum(ROUTING_URGENCIES);
export type RoutingUrgency = z.infer<typeof RoutingUrgencySchema>;

export const RoutingSeveritySchema = z.enum(['sev1', 'sev2', 'sev3', 'sev4']);
export type RoutingSeverity = z.infer<typeof RoutingSeveritySchema>;

const value = z.string().trim().min(1).max(ROUTING_LIMITS.valueMax);
const values = z.array(value).min(1).max(ROUTING_LIMITS.valuesMax);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:mm');
const timeZone = z.string().refine(isSupportedTimeZone, { message: 'unknown time zone' });

export const RoutingTagConditionSchema = z
  .object({ key: z.string().trim().min(1).max(ROUTING_LIMITS.tagMax), value: z.string().trim().max(ROUTING_LIMITS.tagMax) })
  .strict();

/** All listed conditions must match; any listed value within one matches. */
export const RoutingConditionsSchema = z
  .object({
    sources: values.optional(),
    severities: z.array(RoutingSeveritySchema).min(1).max(4).optional(),
    categories: values.optional(),
    entityIds: values.optional(),
    states: values.optional(),
    tags: z.array(RoutingTagConditionSchema).min(1).max(ROUTING_LIMITS.tagsMax).optional(),
  })
  .strict();
export type RoutingConditions = z.infer<typeof RoutingConditionsSchema>;

export const RoutingPolicyRefSchema = z
  .object({ provider: z.enum(['native', 'pagerduty']), id: z.string().trim().min(1).max(128) })
  .strict();
export type RoutingPolicyRef = z.infer<typeof RoutingPolicyRefSchema>;

export const RoutingActionSchema = z.object({ policy: RoutingPolicyRefSchema, urgency: RoutingUrgencySchema }).strict();
export type RoutingAction = z.infer<typeof RoutingActionSchema>;

/** A window `from` later than `to` wraps past midnight (22:00 to 06:00). */
export const RoutingWindowSchema = z
  .object({ days: z.array(NativeWeekdaySchema).min(1).max(7), from: hhmm, to: hhmm })
  .strict()
  .refine((w) => w.from !== w.to, { message: 'a window must not start and end at the same time', path: ['to'] });
export type RoutingWindow = z.infer<typeof RoutingWindowSchema>;

export const RoutingSupportHoursSchema = z
  .object({
    zone: timeZone,
    windows: z.array(RoutingWindowSchema).min(1).max(ROUTING_LIMITS.windowsMax),
    outside: z.enum(['hold', 'skip']),
  })
  .strict();
export type RoutingSupportHours = z.infer<typeof RoutingSupportHoursSchema>;

const name = z.string().trim().min(1).max(ROUTING_LIMITS.nameMax);

const hasCondition = (c: RoutingConditions | undefined) => Boolean(c && Object.values(c).some((v) => Array.isArray(v) && v.length > 0));

/** Create a rule. `isCatchAll` creates the one rule that matches everything,
 * always last; it has no conditions. Every other rule needs at least one. */
export const RoutingRuleCreateSchema = z
  .object({
    isCatchAll: z.boolean().optional(),
    name,
    enabled: z.boolean().default(true),
    conditions: RoutingConditionsSchema.default({}),
    action: RoutingActionSchema,
    supportHours: RoutingSupportHoursSchema.nullable().default(null),
  })
  .strict()
  .refine((r) => (r.isCatchAll ? !hasCondition(r.conditions) : hasCondition(r.conditions)), {
    message: 'a catch-all has no conditions; every other rule needs at least one',
    path: ['conditions'],
  });
export type RoutingRuleCreate = z.infer<typeof RoutingRuleCreateSchema>;

/** Edit a rule; whether it is the catch-all never changes. */
export const RoutingRulePatchSchema = z
  .object({
    name: name.optional(),
    enabled: z.boolean().optional(),
    conditions: RoutingConditionsSchema.optional(),
    action: RoutingActionSchema.optional(),
    supportHours: RoutingSupportHoursSchema.nullable().optional(),
  })
  .strict()
  .refine((p) => Object.values(p).some((v) => v !== undefined), { message: 'nothing to change' });
export type RoutingRulePatch = z.infer<typeof RoutingRulePatchSchema>;

/** Every non-catch-all rule id, in the new order. */
export const RoutingRulesOrderSchema = z
  .object({ ids: z.array(z.string().uuid()).max(ROUTING_LIMITS.rulesMax) })
  .strict()
  .refine((b) => new Set(b.ids).size === b.ids.length, { message: 'a rule id appears twice' });
export type RoutingRulesOrder = z.infer<typeof RoutingRulesOrderSchema>;

/** The sample alert "Test rules" evaluates. Nothing is written or sent. */
export const RoutingTestAlertSchema = z
  .object({
    source: z.string().trim().min(1).max(64),
    severity: RoutingSeveritySchema.optional(),
    category: z.string().trim().max(64).optional(),
    entityId: z.string().trim().max(256).optional(),
    state: z.string().trim().max(64).optional(),
    tags: z.record(z.string().max(ROUTING_LIMITS.tagMax), z.string().max(ROUTING_LIMITS.tagMax)).optional(),
    /** The instant support hours are read at; now when absent. */
    at: z.string().refine((s) => Number.isFinite(Date.parse(s)), { message: 'expected an ISO instant' }).optional(),
  })
  .strict();
export type RoutingTestAlert = z.infer<typeof RoutingTestAlertSchema>;

export const RoutingTestRequestSchema = z.object({ alert: RoutingTestAlertSchema }).strict();
export type RoutingTestRequest = z.infer<typeof RoutingTestRequestSchema>;

export const ROUTING_DECISION_OUTCOMES = [
  'paged',
  'held',
  'low-urgency',
  'not-approved',
  'rate-limited',
  'no-match',
  'excluded',
  'failed',
  'disabled',
] as const;
export const RoutingDecisionOutcomeSchema = z.enum(ROUTING_DECISION_OUTCOMES);
export type RoutingDecisionOutcome = z.infer<typeof RoutingDecisionOutcomeSchema>;

/** A rule as the On-call tab reads it. */
export interface RoutingRuleView {
  id: string;
  position: number;
  name: string;
  enabled: boolean;
  isCatchAll: boolean;
  conditions: RoutingConditions;
  action: RoutingAction;
  supportHours: RoutingSupportHours | null;
}

/** What "Test rules" answers. `outcome` is what would happen now, including the
 * approval, the off switch and the cap; nothing is paged. */
export interface RoutingTestResult {
  ruleId: string | null;
  ruleName?: string;
  policy?: { provider: RoutingPolicyRef['provider']; id: string; name?: string };
  urgency?: RoutingUrgency;
  effectiveUrgency?: 'high' | 'low';
  hours: 'open' | 'hold' | 'skip' | 'none';
  releaseAt?: string;
  zone?: string;
  outcome: RoutingDecisionOutcome;
}

/** The auto-page approval card. A person is shown by display name, never a raw id. */
export interface AutoPageApprovalView {
  valid: boolean;
  status: 'granted' | 'revoked' | 'none';
  /** Granted for an older version of the rules or routed policies. */
  needsReapproval: boolean;
  decidedAt?: string;
  decidedByName?: string;
}

/** The server-only timeline event for one routing decision (review 16). */
export const ROUTING_DECIDED_EVENT = 'oncall.routing.decided';

/** Its payload. It carries no contact value and nothing from the raw alert. */
export const RoutingDecidedPayloadSchema = z.object({
  outcome: RoutingDecisionOutcomeSchema,
  ruleId: z.string().optional(),
  ruleName: z.string().optional(),
  rulesVersion: z.string().optional(),
  policyRef: z.string().optional(),
  policyName: z.string().optional(),
  providerId: z.string().optional(),
  urgency: RoutingUrgencySchema.optional(),
  releaseAt: z.string().optional(),
  zone: z.string().optional(),
  reason: z.string().optional(),
});
export type RoutingDecidedPayload = z.infer<typeof RoutingDecidedPayloadSchema>;
