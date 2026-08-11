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
  'agent_action.approved',
  'invite.sent',
] as const;

export type ServerEventName = (typeof SERVER_EVENT_NAMES)[number];

/** How a person authenticated or registered. */
export type AuthMethod = 'password' | 'magic_link' | 'oauth' | 'invitation' | 'oidc' | 'keycloak';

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

export interface ServerEventPropsMap {
  'signin.attempted': { method: AuthMethod };
  'signin.succeeded': { method: AuthMethod };
  'signin.failed': { method: AuthMethod; reason: SigninFailureReason };
  'signup.completed': { method: AuthMethod };
  'signup.failed': { method: AuthMethod; reason: SignupFailureReason };
  'org.created': { source: 'onboarding' | 'manual' };
  'incident.created': { source: 'manual' | 'trigger' | 'demo'; is_demo: boolean };
  'incident.resolved': { duration_band: DurationBand; is_demo: boolean };
  'warroom.message_posted': { author_kind: AuthorKind; is_demo: boolean };
  'agent.finding_posted': { is_demo: boolean };
  'widget.rendered': { is_demo: boolean };
  'agent_action.approved': {
    track: 'fast-stabilization' | 'production-mitigation' | 'other';
    dry_run: boolean;
  };
  'invite.sent': { count: number };
}

export type AllowedServerProps<E extends ServerEventName> = ServerEventPropsMap[E];

/** Runtime allowlist. The emitter filters every property through this and
 * DROPS anything unlisted rather than throwing: a mistake in analytics must
 * never be able to fail a sign-in (FR-006). Losing a property is recoverable;
 * losing the request is not. */
export const SERVER_EVENT_PROPS: Record<ServerEventName, readonly string[]> = {
  'signin.attempted': ['method'],
  'signin.succeeded': ['method'],
  'signin.failed': ['method', 'reason'],
  'signup.completed': ['method'],
  'signup.failed': ['method', 'reason'],
  'org.created': ['source'],
  'incident.created': ['source', 'is_demo'],
  'incident.resolved': ['duration_band', 'is_demo'],
  'warroom.message_posted': ['author_kind', 'is_demo'],
  'agent.finding_posted': ['is_demo'],
  'widget.rendered': ['is_demo'],
  'agent_action.approved': ['track', 'dry_run'],
  'invite.sent': ['count'],
};
