// events.ts — the BROWSER half of the usage-analytics event canon, MIRRORED
// from `libs/product-analytics/src/events.ts` (feature 038, narrowed by 102).
//
// Deliberately duplicated, not imported: `apps/marketing` doesn't import any
// `@landfall/*` workspace package today. Introducing workspace-lib resolution
// into the Vite build is a real build-system risk for zero feature value
// (plan.md Complexity Tracking; research.md Decision 10). Drift across this
// file, `apps/web/src/analytics/events.ts`, `apps/docs/src/analytics/events.ts`
// and the lib copy is made un-mergeable by
// `libs/product-analytics/test/event-names.spec.ts`, which reads all four files
// from disk and asserts the event-name sets match.
//
// If you touch this file, mirror the change in the other three copies in the
// same commit.
//
// Feature 102 narrowed this list to what a browser can see and a server cannot.
// Five events moved to core-api (`signup.completed`, `org.created`,
// `incident.created`, `agent_action.approved`, `invite.sent`) and two were
// deleted as duplicates of `org.created`. This site emits only the first three
// names below; the rest are carried so the shared `EventName` union never
// diverges. See `libs/product-analytics/src/ownership.ts`, enforced by a test.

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
  'session.resumed',
  'demo.step_completed',
  'demo.completed',
  'demo.skipped',
  'warroom.opened',
  'postmortem.viewed',
] as const;

export type EventName = (typeof EVENT_NAMES)[number];

export type SignupMethod = 'password' | 'magic_link' | 'oauth' | 'invitation';

/** The guided-demo wizard's two connection steps (feature 036). Emitted by
 * apps/web only; carried here so the shared `EventName` union never diverges. */
export type DemoStep = 'localstack' | 'agent';

/** Marketing CTA identifiers.
 *
 * The `*_walkthrough` ids are the "Book a walkthrough" mailto next to
 * "Create your organization" in the hero and the final CTA: the
 * design-partner path, tracked separately from self-serve signup.
 * `pricing_walkthrough` went with the pricing section on 2026-10-06. */
export type CtaId =
  | 'nav_signin'
  | 'nav_signup'
  | 'hero_primary'
  | 'hero_secondary'
  | 'hero_walkthrough'
  | 'hero_docs'
  | 'footer_cta'
  | 'footer_walkthrough';

/** Marketing landing-page section identifiers, in DOM order.
 *
 * `problem` was added when the landing page was reordered to lead with the
 * context-fragmentation story instead of the brand metaphor. That section
 * existed before but carried no `id`, so the funnel could not see the one
 * section the page's own meta description promises. PR #1933 had added the
 * id and PR #1935's revert removed it again along with the illustration it
 * was reverting; this restores it deliberately.
 *
 * `vetting` is the admission gate in plain words, the differentiator the
 * positioning names, and it carried no `id` until 2026-09-27. `pricing` was
 * added the same day with the pricing section and removed with it on
 * 2026-10-06: the pricing model is not decided yet. */
export type LandingSection = 'hero' | 'problem' | 'voyage' | 'vetting' | 'features' | 'cta';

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
  'landing.section_viewed': { section: LandingSection };
  'landing.cta_clicked': {
    cta: CtaId;
  };
  'docs.page_viewed': { route: string };
  'signup.started': { method: SignupMethod };
  // No properties: the onboarding sequence has exactly one step today, so a
  // `step`/`index` property would be a constant masquerading as a dimension.
  'onboarding.step_viewed': Record<string, never>;
  // A returning session routed straight into its organization (formerly the
  // misnamed `onboarding.skipped`).
  'session.resumed': Record<string, never>;
  'demo.step_completed': { step: DemoStep };
  'demo.completed': Record<string, never>;
  'demo.skipped': { steps_completed: number };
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
  'onboarding.step_viewed': [],
  'session.resumed': [],
  'demo.step_completed': ['step'],
  'demo.completed': [],
  'demo.skipped': ['steps_completed'],
  'warroom.opened': ['is_demo'],
  'postmortem.viewed': [],
};
