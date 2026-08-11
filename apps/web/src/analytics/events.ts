// events.ts — the BROWSER half of the usage-analytics event canon, MIRRORED
// from `libs/product-analytics/src/events.ts` (feature 038, narrowed by 102).
//
// Deliberately duplicated, not imported: `apps/web` doesn't import any
// `@landfall/*` workspace package today (see `apps/web/src/widgets/types.ts`
// for the established precedent), and introducing workspace-lib resolution
// into the Vite build is a real build-system risk for zero feature value
// (plan.md Complexity Tracking; research.md Decision 10). Drift across this
// file, `apps/marketing/src/analytics/events.ts`,
// `apps/docs/src/analytics/events.ts`, and the lib copy is made un-mergeable by
// `libs/product-analytics/test/event-names.spec.ts`, which reads all four files
// from disk and asserts the event-name sets match.
//
// If you touch this file, mirror the change in the other three copies in the
// same commit.
//
// FEATURE 102 NARROWED THIS LIST. Five events moved to the server
// (`signup.completed`, `org.created`, `incident.created`,
// `agent_action.approved`, `invite.sent`) because the server already knows
// those facts with certainty and the browser's report of them was undercounting
// — an engineer audience blocks scripts, and a `track()` call only fires from
// the one component someone remembered to add it to, which is how every
// invitation-based registration stayed invisible for weeks.
//
// Two more were deleted outright (`onboarding.step_completed`,
// `onboarding.completed`): both fired on the same line as `org.created` with a
// total step count of one, so they were synonyms for it that added a stage to
// the funnel while carrying no information.
//
// WHAT REMAINS IS THE RULE: the browser emits only what the server CANNOT see —
// the marketing site, the documentation site, an intent to submit, and two
// reads (a war room being opened, a postmortem being viewed) that leave no
// timeline trace. Anything the server can observe, the server owns. See
// `libs/product-analytics/src/ownership.ts`, which a test enforces.

export const EVENT_NAMES = [
  // Marketing site (apps/marketing) — anonymous, pre-signup.
  'landing.viewed',
  'landing.section_viewed',
  'landing.cta_clicked',
  // Documentation site (apps/docs) — anonymous; the install entry point.
  'docs.page_viewed',
  // App (apps/web) — pseudonymous, post-load.
  'signup.started',
  'onboarding.step_viewed',
  'onboarding.skipped',
  'warroom.opened',
  'postmortem.viewed',
] as const;

export type EventName = (typeof EVENT_NAMES)[number];

export type SignupMethod = 'password' | 'magic_link' | 'oauth' | 'invitation';

/** Per-event allowed property shape — the compile-time half of the redaction
 * guarantee; `EVENT_PROPS` below is the runtime half. */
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
    cta: 'nav_signin' | 'nav_signup' | 'hero_primary' | 'hero_secondary' | 'hero_docs' | 'footer_cta';
  };
  'docs.page_viewed': { route: string };
  'signup.started': { method: SignupMethod };
  'onboarding.step_viewed': { step: string; index: number };
  'onboarding.skipped': { steps_completed: number };
  'warroom.opened': { is_demo: boolean };
  // No properties. Whether the incident was synthetic is not available on the
  // postmortem page's own query, and writing `is_demo: false` there would be a
  // call-site literal standing in for something unknown — the exact defect
  // FR-016 forbids. `warroom.opened` carries the accurate flag; segment on that.
  'postmortem.viewed': Record<string, never>;
}

export type AllowedProps<E extends EventName> = EventPropsMap[E];

/** Runtime allowlist consumed by `track()`'s chokepoint (client.ts). */
export const EVENT_PROPS: Record<EventName, readonly string[]> = {
  'landing.viewed': ['route', 'referrer_host', 'device', 'utm_source', 'utm_medium', 'utm_campaign'],
  'landing.section_viewed': ['section'],
  'landing.cta_clicked': ['cta'],
  'docs.page_viewed': ['route'],
  'signup.started': ['method'],
  'onboarding.step_viewed': ['step', 'index'],
  'onboarding.skipped': ['steps_completed'],
  'warroom.opened': ['is_demo'],
  'postmortem.viewed': [],
};
