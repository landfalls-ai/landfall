// governance.ts — Main-Context Governance Visibility
// (specs/20260903-101046-shared-context-governance, contracts/events.md and
// contracts/governance-settings.md).
//
// Two things live here and nothing else:
//
//   1. The organization setting that decides HOW an agent is told a main-context
//      item it had pulled was voted out (FR-021). Three closed modes; the default
//      is the routing ladder's own urgency logic. A malformed value can never
//      reach `InterruptPolicy` — the enum is the contract, `.strict()` refuses
//      any other key.
//
//   2. The payload of `governance.pulled`, the ONE new timeline event this
//      feature adds (FR-014). It is bookkeeping: appended server-side when an
//      agent session or Edge companion RECEIVES a main context that changed
//      since its last recorded pull. The prefix is `governance.`, not
//      `context.`, deliberately — the web's vetting cache invalidation matches
//      `type.startsWith('context.')` (`libs/warroom-ui/src/warroom/vettingRealtime.ts`)
//      and a `context.pulled` would invalidate every viewer's vetting caches on
//      every pull for no reason.
//
// ⚠️ The row actor of `governance.pulled` is the HUMAN (`actorType: 'human'`,
// `actorId: humanActorId`) because that is the only shape the context driver
// writes (`apps/core-api/src/edge/postgres-context-driver.ts`); the agent
// identity is in the payload, exactly like every `edge.*` contribution.
// `foldRoster` skips rows whose payload `kind === 'agent'`, so a pull never
// refreshes a human's presence lease — asserted by a roster test, not assumed.
import { z } from 'zod';

/** FR-021's three delivery modes for a retraction. CLOSED. */
export const RETRACTION_DELIVERY_MODES = [
  /** The routing ladder decides: interrupt the investigator whose held line or
   * own contribution depends on the retracted item, next-turn for everyone else
   * who pulled it. The DEFAULT. */
  'urgency-routing',
  /** Every agent that pulled the item is interrupted. Loud. */
  'always-interrupt',
  /** Nobody is interrupted; agents learn on their next read. Quiet. */
  'next-interaction',
] as const;
export type RetractionDeliveryMode = (typeof RETRACTION_DELIVERY_MODES)[number];
export const DEFAULT_RETRACTION_DELIVERY_MODE: RetractionDeliveryMode = 'urgency-routing';

/** Resolve a stored column value (NULL, legacy, garbage) to a legal mode. Total. */
export function resolveRetractionDeliveryMode(stored: unknown): RetractionDeliveryMode {
  return (RETRACTION_DELIVERY_MODES as readonly string[]).includes(String(stored))
    ? (stored as RetractionDeliveryMode)
    : DEFAULT_RETRACTION_DELIVERY_MODE;
}

/** The upper bound on `chatQuestionGraceMs` (ten minutes). */
export const CHAT_QUESTION_GRACE_MS_MAX = 600_000;

/** `PATCH /o/:slug/governance-settings`. Admission mode/kinds keep their own
 * route (`admission-policy.controller.ts`); this body carries only what is new. */
export const GovernanceSettingsPatchSchema = z
  .object({
    retractionDeliveryMode: z.enum(RETRACTION_DELIVERY_MODES).optional(),
    /** Feature 20260904-095747 (D2): may admins admit a waiting item directly.
     * Absent ⇒ unchanged; the stored NULL resolves to `true`. */
    adminAdmitEnabled: z.boolean().optional(),
    /** specs/20260921-101054-war-room-chat-context (FR-021, research R7): how
     * long a non-directed question waits for a human answer before Beacon
     * takes the turn, in ms. `null` clears the organization's value so the
     * environment default (`CHAT_REACTION_QUESTION_GRACE_MS`, 20 000) applies;
     * absent ⇒ unchanged. Bounded to ten minutes: a longer wait is a reply
     * nobody is still waiting for. */
    chatQuestionGraceMs: z.number().int().min(0).max(CHAT_QUESTION_GRACE_MS_MAX).nullable().optional(),
  })
  .strict();

/** The default for a never-configured `admin_admit_enabled` (NULL): on. */
export const DEFAULT_ADMIN_ADMIT_ENABLED = true;
export function resolveAdminAdmitEnabled(stored: boolean | null | undefined): boolean {
  return typeof stored === 'boolean' ? stored : DEFAULT_ADMIN_ADMIT_ENABLED;
}
export type GovernanceSettingsPatch = z.infer<typeof GovernanceSettingsPatchSchema>;

/** `POST /o/:slug/incidents/:incidentId/claims/:seq/admit` (feature
 * 20260904-095747, D2 / FR-007, `contracts/admin-admit.md`): an admin's direct
 * admission of a waiting item. The reason is REQUIRED — it is what the item's
 * history, the timeline and the postmortem print as "admitted by <admin>:
 * <reason>" (FR-008) — and bounded to the same 500 chars every other free-text
 * reason on the claim surface gets. `.strict()` so a stray `decision` or
 * `agentInstanceId` is a 400 rather than silently ignored.
 *
 * "Non-empty" is judged AFTER the sanitisation the service applies
 * (`sanitizeText` in `admission.service.ts`: control characters become
 * spaces, whitespace collapses, then trim) — `.trim()` alone would pass a
 * reason made only of control characters, which the service then strips to
 * nothing and records as an admit with no reason. */
export const AdminAdmitBodySchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1, 'reason required')
      .max(500)
      .refine((s) => hasPrintableText(s), 'reason required'),
  })
  .strict();

/** True when the text survives the service's sanitisation with at least one
 * character: control characters count as whitespace, and whitespace is not
 * a reason. The same class the service replaces (`[\x00-\x1F\x7F]`). */
export function hasPrintableText(raw: string): boolean {
  return raw.replace(/[\x00-\x1F\x7F]/g, ' ').trim().length > 0;
}
export type AdminAdmitBody = z.infer<typeof AdminAdmitBodySchema>;

/** The one new timeline event type. */
export const GOVERNANCE_EVENT_TYPES = {
  pulled: 'governance.pulled',
} as const;
export type GovernanceEventType = (typeof GOVERNANCE_EVENT_TYPES)[keyof typeof GOVERNANCE_EVENT_TYPES];

/** Through which client the main context was received. LABELING ONLY: it grants
 * nothing, changes no tally and feeds no guard, which is why a client-asserted
 * header is acceptable here and not for a vote's `castVia`. */
export const PULL_CHANNELS = ['agent-session', 'edge-companion', 'connector'] as const;
export type PullChannel = (typeof PULL_CHANNELS)[number];

/** Which read served the pull. */
export const PULL_ROUTES = ['frame', 'delta', 'events', 'connector'] as const;
export type PullRoute = (typeof PULL_ROUTES)[number];

/** The request header the Edge companion sends so its pulls are labeled. */
export const LANDFALL_CLIENT_HEADER = 'x-landfall-client';
export const EDGE_COMPANION_CLIENT = 'edge-companion';

export const ContextPulledPayloadSchema = z
  .object({
    /** ALWAYS the verified session subject. */
    humanActorId: z.string().min(1),
    /** Server-minted at join, verified against the `edge.participant.joined` grant. */
    agentInstanceId: z.string().min(1),
    displayName: z.string().max(200).optional(),
    edgeAgentLabel: z.string().max(200).optional(),
    kind: z.literal('agent'),
    channel: z.enum(PULL_CHANNELS),
    route: z.enum(PULL_ROUTES),
    /** The head seq the read served — what the agent now HAS. */
    throughSeq: z.number().int().min(0),
    at: z.string().min(1),
  })
  .strict();
export type ContextPulledPayload = z.infer<typeof ContextPulledPayloadSchema>;
