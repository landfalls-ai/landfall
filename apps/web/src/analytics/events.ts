// events.ts — the canonical usage-analytics event canon, MIRRORED from
// `libs/product-analytics/src/events.ts` (feature 038).
//
// Deliberately duplicated, not imported: `apps/web` doesn't import any
// `@landfall/*` workspace package today (see `apps/web/src/widgets/types.ts`
// for the established precedent), and introducing workspace-lib resolution
// into the Vite build is a real build-system risk for zero feature value
// (plan.md Complexity Tracking; research.md Decision 10). Drift across this
// file, `apps/marketing/src/analytics/events.ts`, and the lib copy is made
// un-mergeable by `libs/product-analytics/test/event-names.spec.ts`, which
// reads all three files from disk and asserts the event-name sets match.
//
// If you touch this file, mirror the change in the other two copies in the
// same commit.

export const EVENT_NAMES = [
  // Marketing site (apps/marketing) — anonymous, pre-signup. apps/web never
  // emits these itself, but the full 13-event canon is kept identical across
  // all three copies (see event-names.spec.ts) so the shared `EventName`
  // union type never silently diverges.
  'landing.viewed',
  'landing.section_viewed',
  'landing.cta_clicked',
  // App (apps/web) — pseudonymous, post-load
  'signup.started',
  'signup.completed',
  'org.created',
  'onboarding.step_viewed',
  'onboarding.step_completed',
  'onboarding.completed',
  'onboarding.skipped',
  'incident.created',
  'agent_action.approved',
  'invite.sent',
] as const;

export type EventName = (typeof EVENT_NAMES)[number];

export type SignupMethod = 'password' | 'magic_link' | 'oauth' | 'invitation';

/** Remediation track kind. `'other'` covers the feature-007 single-track
 * approval path that predates 027's dual-track widget. */
export type RemediationTrackKind = 'fast-stabilization' | 'production-mitigation' | 'other';

/** Per-event allowed property shape (data-model.md §5) — the compile-time
 * half of the redaction guarantee; `EVENT_PROPS` below is the runtime half. */
export interface EventPropsMap {
  'landing.viewed': {
    route: string;
    referrer_host: string;
    device: 'mobile' | 'tablet' | 'desktop';
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
  };
  'landing.section_viewed': { section: 'hero' | 'voyage' | 'features' | 'cta' };
  'landing.cta_clicked': {
    cta: 'nav_signin' | 'nav_signup' | 'hero_primary' | 'hero_secondary' | 'footer_cta';
  };
  'signup.started': { method: SignupMethod };
  'signup.completed': { method: SignupMethod };
  'org.created': { source: 'onboarding' | 'manual' };
  'onboarding.step_viewed': { step: string; index: number };
  'onboarding.step_completed': { step: string; index: number };
  'onboarding.completed': { steps_completed: number };
  'onboarding.skipped': { steps_completed: number };
  'incident.created': { source: 'manual' | 'trigger' | 'demo'; is_demo: boolean };
  'agent_action.approved': { track: RemediationTrackKind; dry_run: boolean };
  'invite.sent': { count: number };
}

export type AllowedProps<E extends EventName> = EventPropsMap[E];

/** Runtime allowlist consumed by `track()`'s chokepoint (client.ts). */
export const EVENT_PROPS: Record<EventName, readonly string[]> = {
  'landing.viewed': ['route', 'referrer_host', 'device', 'utm_source', 'utm_medium', 'utm_campaign'],
  'landing.section_viewed': ['section'],
  'landing.cta_clicked': ['cta'],
  'signup.started': ['method'],
  'signup.completed': ['method'],
  'org.created': ['source'],
  'onboarding.step_viewed': ['step', 'index'],
  'onboarding.step_completed': ['step', 'index'],
  'onboarding.completed': ['steps_completed'],
  'onboarding.skipped': ['steps_completed'],
  'incident.created': ['source', 'is_demo'],
  'agent_action.approved': ['track', 'dry_run'],
  'invite.sent': ['count'],
};
