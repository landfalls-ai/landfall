// events.ts — the canonical usage-analytics event canon (038, data-model.md §2).
//
// THIS FILE IS THE AUTHORITY. Its event-name set is deliberately duplicated,
// byte-for-byte, in `apps/web/src/analytics/events.ts` and
// `apps/marketing/src/analytics/events.ts` — neither Vite SPA imports any
// `@landfall/*` workspace package today (plan.md Complexity Tracking; research.md
// Decision 10), so the names live in three places instead of one. Drift across
// the three is made un-mergeable by `test/event-names.spec.ts`, which reads all
// three files from disk and asserts the sets are identical. If you touch this
// file, mirror the change in both SPA copies in the same commit.
//
// Thirteen events, deliberately few — see data-model.md §2 for the full
// rationale and contracts/analytics-events.md for the emission contract. No
// property here may ever carry a raw id, email, name, title, or free text
// (contracts/analytics-events.md §5 — the never-sent list).

export const EVENT_NAMES = [
  // Marketing site (apps/marketing) — anonymous, pre-signup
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

/** Marketing CTA identifiers (data-model.md §5). */
export type CtaId = 'nav_signin' | 'nav_signup' | 'hero_primary' | 'hero_secondary' | 'footer_cta';

/** Marketing landing-page section identifiers (data-model.md §5). */
export type LandingSection = 'hero' | 'voyage' | 'features' | 'cta';

/** How a person signed up/in (data-model.md §5). */
export type SignupMethod = 'password' | 'magic_link' | 'oauth' | 'invitation';

/** Remediation track kind, mirrored from `@landfall/dual-track`'s
 * `RemediationTrackKind` — deliberately NOT imported (Decision 10); `'other'`
 * covers the feature-007 single-track approval path that predates 027. */
export type RemediationTrackKind = 'fast-stabilization' | 'production-mitigation' | 'other';

/**
 * Per-event allowed property shape (data-model.md §5). The chokepoint in each
 * `analytics/client.ts` drops any key not present here before a send ever
 * leaves the browser (FR-004) — this type is the compile-time half of that
 * guarantee; `EVENT_PROPS` (below) is the runtime half.
 */
export interface EventPropsMap {
  'landing.viewed': {
    route: string;
    referrer_host: string;
    device: 'mobile' | 'tablet' | 'desktop';
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
  };
  'landing.section_viewed': { section: LandingSection };
  'landing.cta_clicked': { cta: CtaId };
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

/** Runtime allowlist: the ONLY property keys `redactProps`/`track()` will pass
 * through for a given event. Anything else is dropped (prod) or throws
 * (dev/test) — see redact.ts and contracts/analytics-events.md §2. */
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
