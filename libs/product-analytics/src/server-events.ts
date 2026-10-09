// server-events.ts — the events core-api emits itself (feature 102).
//
// WHY THESE ARE SERVER-SIDE (research R4, contracts/events.md):
//
// Every event here represents a fact the server already knows with certainty at
// the moment it happens. Asking the browser to report them back was the design
// that produced the defect this feature exists to fix: `signup.completed` fired
// in exactly one component, so every invitation-based registration was invisible
// for weeks, and the fix was to add a line to a second component — a fix that
// works until someone adds a third path.
//
// It also undercounts structurally. Landfall's audience is engineers, a
// population with high ad-blocker use, so a browser-reported count is not
// merely imprecise, it is biased in a direction that correlates with the people
// most likely to be evaluating the product.
//
// THE OWNERSHIP RULE: the server owns every fact it can observe; the browser
// (`apps/*/src/analytics/events.ts`) keeps only what the server cannot see —
// marketing and documentation pages, a war room being opened, a postmortem
// being read. `ownership.ts` encodes this and `test/ownership.spec.ts` refuses
// to let a name appear in both canons, because that failure does not raise an
// error, it silently doubles a number.
//
// NO PROPERTY HERE MAY EVER CARRY a raw id, email, name, title, or free text.
// That rule is older than this file, but it matters more here than it did in
// the browser: this code runs where every name, email address and incident body
// in the database is within reach. `EVENT_PROPS` below is the runtime half of
// the guarantee and the emitter filters through it.

export const SERVER_EVENT_NAMES = [
  // Authentication (US1). Emitted here and not in the form because feature 045
  // deliberately makes an unknown organization byte-identical to a wrong
  // password, so the browser is not told — and must not be told — which
  // happened. The reason class below stays internal and is never returned.
  'signin.attempted',
  'signin.succeeded',
  'signin.failed',
  // Account and organization lifecycle (US2), moved off the browser.
  'signup.completed',
  'signup.failed',
  'org.created',
  // Incident lifecycle (US2 + US3).
  'incident.created',
  'incident.resolved',
  // War room (US3). Derived from timeline events already flowing over the bus,
  // NOT from UI call sites — see `map-timeline-event.ts`.
  'warroom.message_posted',
  'agent.finding_posted',
  'widget.rendered',
  // Actions whose true properties only the server knows (US2 + US4): the
  // browser hardcoded `dry_run: true` and `count: 1` at the call site.
  // 20260903-223324 (suggest-only remediation): agent_action.approved is gone
  // with the approval lane; a member recording that a suggestion was applied
  // outside Landfall is the event that replaces it in the funnel.
  'remediation.applied_externally',
  'invite.sent',
  // Activation (2026-08-17 analytics fix). For an incident-response product,
  // connecting a telemetry source is the moment a signup becomes a user, and
  // an edge agent joining a war room is the product's core differentiator in
  // use, neither was recorded anywhere before this.
  'integration.connected',
  'edge_agent.joined',
  // War-room chat context (feature 20260921-101054, research R3 item 9). Each
  // is folded from its own timeline event in `map-timeline-event.ts` so the
  // new vocabulary is not silently dropped. Properties are closed vocabularies,
  // counts and booleans only: never a label, a focus, a fact or a title.
  'warroom.context_attached', // timeline `context.attached`
  'warroom.context_detached', // timeline `context.detached`
  'warroom.beacon_steered', // timeline `steer.recorded`
  'warroom.beacon_listening_changed', // timeline `beacon.listening.changed`
  'warroom.reaction_set', // timeline `chat.reaction`
  'agent.step_posted', // timeline `agent.step`
  'memory.proposed', // timeline `memory.proposed`
  'memory.proposal_decided', // timeline `memory.proposal.decided`
  'related.suggested', // timeline `related.suggested`
  'related.judged', // timeline `related.judged`
  'changes.observed', // timeline `changes.observed`
  'repo.mapping_confirmed', // timeline `repo.mapping.confirmed`
  // specs/20261002-second-brain-learning-cycle: what the organization memory
  // learned from one close of an incident. Server-owned by construction (the
  // learning pass appends it in-process; no client can post one).
  'memory.learned', // timeline `memory.learned`
] as const;

export type ServerEventName = (typeof SERVER_EVENT_NAMES)[number];

/** How a person authenticated or registered. `cli` is the `landfall login`
 * browser handoff (feature 103), the CLI-adoption signal. */
export type AuthMethod =
  | 'password'
  | 'magic_link'
  | 'oauth'
  | 'invitation'
  | 'oidc'
  | 'keycloak'
  | 'cli';

/** Why a sign-in was refused. INTERNAL: recorded here, never returned to a
 * client. Returning it would turn the analytics vocabulary into the
 * organization-existence oracle feature 045 was built to remove. */
export type SigninFailureReason =
  | 'invalid_credentials'
  | 'unknown_organization'
  | 'not_a_member'
  | 'sso_required'
  | 'rate_limited'
  | 'error';

export type SignupFailureReason =
  | 'email_taken'
  | 'invalid_input'
  | 'invitation_invalid'
  | 'rate_limited'
  | 'error';

/** Who wrote it. Read straight off `DomainEvent.actorType`, so it cannot be
 * wrong — this is the single most valuable property in the feature, and the
 * reason the war room needed no instrumenting at all. */
export type AuthorKind = 'human' | 'agent' | 'system';

import type { DurationBand } from './duration-band';
import { CAMPAIGN_KEYS, type CampaignCodes } from './browser-posture';

export interface ServerEventPropsMap {
  'signin.attempted': { method: AuthMethod };
  'signin.succeeded': { method: AuthMethod };
  'signin.failed': { method: AuthMethod; reason: SigninFailureReason };
  // Paid-test measurement (2026-10-06, M5): the campaign codes stored with the
  // account at registration (`users.signup_campaign`), so a paid click is tied
  // to an account by events an ad blocker cannot drop. Validated codes only
  // (`sanitizeCampaign`), absent when the registration carried none.
  'signup.completed': { method: AuthMethod } & CampaignCodes;
  'signup.failed': { method: AuthMethod; reason: SignupFailureReason };
  // The owner's stored campaign codes, as on `signup.completed`.
  'org.created': { source: 'onboarding' | 'manual' } & CampaignCodes;
  'incident.created': { source: 'manual' | 'trigger' | 'demo'; is_demo: boolean };
  'incident.resolved': { duration_band: DurationBand; is_demo: boolean };
  'warroom.message_posted': { author_kind: AuthorKind; is_demo: boolean };
  'agent.finding_posted': { is_demo: boolean };
  'widget.rendered': { is_demo: boolean };
  'remediation.applied_externally': {
    /** Whether the member attached a note (what they did / where). */
    with_note: boolean;
  };
  'invite.sent': { count: number };
  // `provider` is a registry id ('aws', 'datadog', ...), a closed server-side
  // vocabulary, never user input. `auth_mode` is normalized to the two values
  // the AWS adapter defines; every static-credential provider is 'keys'.
  'integration.connected': { provider: string; auth_mode: 'keys' | 'role' };
  // Folded from the timeline's own `edge.participant.joined`, zero UI call
  // sites, same as every other war-room event (see map-timeline-event.ts).
  'edge_agent.joined': { is_demo: boolean };
  // Feature 20260921-101054. `kind`/`decision`/`verdict`/`mapping_status`/
  // `origin` are the closed vocabularies of contracts/events.md, normalized to
  // 'unknown' when a payload carries something else; never free text.
  'warroom.context_attached': { kind: AttachmentKind; is_demo: boolean };
  'warroom.context_detached': { is_demo: boolean };
  'warroom.beacon_steered': { from_chat: boolean; is_demo: boolean };
  'warroom.beacon_listening_changed': { listening: boolean; is_demo: boolean };
  'warroom.reaction_set': { kind: ReactionKind; removed: boolean; is_demo: boolean };
  'agent.step_posted': { is_demo: boolean };
  'memory.proposed': { fact_count: number; origin: MemoryProposalOrigin; is_demo: boolean };
  'memory.proposal_decided': { decision: MemoryProposalDecision; with_expiry: boolean; is_demo: boolean };
  'related.suggested': { candidate_count: number; is_demo: boolean };
  'related.judged': { verdict: RelatedVerdict; is_demo: boolean };
  'changes.observed': { commit_count: number; pull_count: number; mapping_status: MappingStatus; is_demo: boolean };
  'repo.mapping_confirmed': { is_demo: boolean };
  /** Counts and one closed vocabulary only: never a lesson's words. */
  'memory.learned': { lesson_count: number; improvement_count: number; generated_by: LearningGeneratedBy; is_demo: boolean };
}

export type AttachmentKind = 'repo' | 'component' | 'source' | 'window' | 'artifact' | 'past_incident' | 'unknown';
export type ReactionKind = 'on_it' | 'confirmed' | 'ruled_out' | 'pin' | 'unknown';
export type MemoryProposalOrigin = 'resolution' | 'agent' | 'unknown';
export type MemoryProposalDecision = 'accepted' | 'edited' | 'rejected' | 'unknown';
export type RelatedVerdict = 'related' | 'not_related' | 'unknown';
export type MappingStatus = 'confirmed' | 'pending-confirmation' | 'manual' | 'attached' | 'unknown';
export type LearningGeneratedBy = 'model' | 'fallback' | 'unknown';

export type AllowedServerProps<E extends ServerEventName> = ServerEventPropsMap[E];

/** Runtime allowlist. The emitter filters every property through this and
 * DROPS anything unlisted rather than throwing: a mistake in analytics must
 * never be able to fail a sign-in (FR-006). Losing a property is recoverable;
 * losing the request is not. */
export const SERVER_EVENT_PROPS: Record<ServerEventName, readonly string[]> = {
  'signin.attempted': ['method'],
  'signin.succeeded': ['method'],
  'signin.failed': ['method', 'reason'],
  'signup.completed': ['method', ...CAMPAIGN_KEYS],
  'signup.failed': ['method', 'reason'],
  'org.created': ['source', ...CAMPAIGN_KEYS],
  'incident.created': ['source', 'is_demo'],
  'incident.resolved': ['duration_band', 'is_demo'],
  'warroom.message_posted': ['author_kind', 'is_demo'],
  'agent.finding_posted': ['is_demo'],
  'widget.rendered': ['is_demo'],
  'remediation.applied_externally': ['with_note'],
  'invite.sent': ['count'],
  'integration.connected': ['provider', 'auth_mode'],
  'edge_agent.joined': ['is_demo'],
  'warroom.context_attached': ['kind', 'is_demo'],
  'warroom.context_detached': ['is_demo'],
  'warroom.beacon_steered': ['from_chat', 'is_demo'],
  'warroom.beacon_listening_changed': ['listening', 'is_demo'],
  'warroom.reaction_set': ['kind', 'removed', 'is_demo'],
  'agent.step_posted': ['is_demo'],
  'memory.proposed': ['fact_count', 'origin', 'is_demo'],
  'memory.proposal_decided': ['decision', 'with_expiry', 'is_demo'],
  'related.suggested': ['candidate_count', 'is_demo'],
  'related.judged': ['verdict', 'is_demo'],
  'changes.observed': ['commit_count', 'pull_count', 'mapping_status', 'is_demo'],
  'repo.mapping_confirmed': ['is_demo'],
  'memory.learned': ['lesson_count', 'improvement_count', 'generated_by', 'is_demo'],
};
