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

/** Marketing CTA identifiers, one per clickable element, so every family the
 * paid test reads (self-serve, walkthrough, CLI and GitHub) has its own ids.
 *
 * - Header: `nav_signup`, `nav_signin`, `nav_docs` (the Docs link in the
 *   header and in the phone menu).
 * - Phone menu: `menu_signup`, `menu_signin`, and `cli_repo` (its GitHub link,
 *   the CLI repository). The menu used to reuse `nav_signup`, so a phone
 *   signup and a desktop one could not be told apart.
 * - Hero: `hero_primary`, `hero_walkthrough`, `hero_docs` ("Read the docs",
 *   which replaced the sign-up button on 2026-11-25).
 * - Shared context section: `mid_cta`.
 * - Harness section: `byoa_quickstart`, `byoa_github` ("Read the source"),
 *   `byoa_docs` ("Read what Landfall is", moved here from the hero).
 * - Manager section: `status_connector`.
 * - Final CTA: `footer_cta`, `footer_walkthrough`, `footer_docs`.
 *
 * Since 2026-11-25 the page links to no sign-up or sign-in: the `*_signup`,
 * `*_signin`, `hero_primary`, `mid_cta` and `footer_cta` ids are kept so past
 * events still type-check, but nothing on the page emits them.
 * - Footer: `footer_github`, `footer_contact`.
 *
 * `hero_secondary` and `hero_docs` went with their hero buttons on
 * 2026-10-06, and `pricing_walkthrough` with the pricing section. The
 * `*_walkthrough` ids are the "Book a walkthrough" mailto: the design-partner
 * path, tracked separately from self-serve signup. */
export type CtaId =
  | 'nav_signup'
  | 'nav_signin'
  | 'nav_docs'
  | 'menu_signup'
  | 'menu_signin'
  | 'cli_repo'
  | 'hero_primary'
  | 'hero_docs'
  | 'hero_walkthrough'
  | 'mid_cta'
  | 'byoa_quickstart'
  | 'byoa_github'
  | 'byoa_docs'
  | 'status_connector'
  | 'footer_cta'
  | 'footer_docs'
  | 'footer_walkthrough'
  | 'footer_github'
  | 'footer_contact';

/** Marketing landing-page section identifiers, in DOM order (2026-10-06
 * rewrite): the problem, then the harness section (which absorbed Meet
 * Beacon), the shared context, how it works, the company second brain, the
 * manager section, the features, the built-for block and the final CTA.
 *
 * `byoa`, `memory`, `status` and `builtfor` are new: those sections either had
 * no `id` or were not observed, so the harness, memory and manager messages
 * were invisible to the funnel. `pricing` went with the pricing section on
 * 2026-10-06, because the pricing model is not decided yet. */
export type LandingSection =
  | 'hero'
  | 'problem'
  | 'byoa'
  | 'vetting'
  | 'surfaces'
  | 'voyage'
  | 'memory'
  | 'status'
  | 'features'
  | 'builtfor'
  | 'cta';

/** The five campaign tags a visit may carry, in a fixed order. They are the
 * only query parameters this site reads: sent on `landing.viewed`, and
 * forwarded on the links to the app so a signup keeps its campaign. */
export const CAMPAIGN_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

export type CampaignKey = (typeof CAMPAIGN_KEYS)[number];

export type CampaignProps = Partial<Record<CampaignKey, string>>;

/** Per-event allowed property shape — the compile-time half of the redaction
 * guarantee; `EVENT_PROPS` below is the runtime half. */
export interface EventPropsMap {
  // The five campaign tags, each validated by `parseUtmParams` (client.ts):
  // lowercase letters, digits, dash, underscore and dot, at most 64
  // characters. `utm_content` and `utm_term` were added on 2026-10-06 so a
  // paid test can be read per creative.
  'landing.viewed': {
    route: string;
    referrer_host: string;
    device: 'mobile' | 'tablet' | 'desktop';
  } & CampaignProps;
  'landing.section_viewed': { section: LandingSection };
  'landing.cta_clicked': {
    cta: CtaId;
  };
  'docs.page_viewed': { route: string } & CampaignProps;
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
  'landing.viewed': ['route', 'referrer_host', 'device', ...CAMPAIGN_KEYS],
  'landing.section_viewed': ['section'],
  'landing.cta_clicked': ['cta'],
  'docs.page_viewed': ['route', ...CAMPAIGN_KEYS],
  'signup.started': ['method'],
  'onboarding.step_viewed': [],
  'session.resumed': [],
  'demo.step_completed': ['step'],
  'demo.completed': [],
  'demo.skipped': ['steps_completed'],
  'warroom.opened': ['is_demo'],
  'postmortem.viewed': [],
};
