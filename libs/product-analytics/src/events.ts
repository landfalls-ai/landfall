// events.ts — the canonical usage-analytics event canon (038, extended by 102).
//
// THIS FILE IS THE AUTHORITY for the full product vocabulary: every event name
// that exists, wherever it is emitted from. It is composed of two halves:
//
//   BROWSER_EVENT_NAMES  (below)          — emitted by the SPAs
//   SERVER_EVENT_NAMES   (server-events.ts) — emitted by core-api
//
// and `EVENT_NAMES` is their union, which is what the feature-038 watcher
// (funnels.ts, redact.ts, detect.ts) reasons over. The golden-path funnel spans
// both halves, which is the point: a visit on the marketing site and the
// incident it eventually leads to are one conversion path, not two datasets.
//
// WHY THE SPLIT (feature 102, research R4): the browser half is duplicated
// byte-for-byte in `apps/web`, `apps/marketing` and `apps/docs` because no Vite
// SPA imports a `@landfall/*` workspace package (Decision 10). The server half
// is NOT duplicated anywhere, because core-api imports this library directly.
// `test/event-names.spec.ts` reads every copy from disk and refuses to let them
// drift, and `ownership.ts` refuses to let a name belong to both halves — a
// name in both is not an error, it is a silently doubled number.
//
// NO PROPERTY HERE MAY EVER CARRY a raw id, email, name, title, or free text
// (contracts/events.md — the never-sent list).

import type { CampaignCodes } from './browser-posture';
import {
  SERVER_EVENT_NAMES,
  SERVER_EVENT_PROPS,
  type ServerEventName,
  type ServerEventPropsMap,
} from './server-events';

/**
 * Events the BROWSER owns: facts core-api cannot observe.
 *
 * Feature 102 moved `signup.completed`, `org.created`, `incident.created`,
 * `agent_action.approved` (since replaced by `remediation.applied_externally`,
 * 20260903-223324) and `invite.sent` OUT of this list and onto the
 * server, and deleted `onboarding.step_completed` / `onboarding.completed`
 * outright — both fired on the same line as `org.created` with a total step
 * count of one, so they were synonyms for it that added a stage to the funnel
 * while carrying no information.
 *
 * The 2026-08-17 analytics fix RENAMED `onboarding.skipped` to
 * `session.resumed`: live data showed the event fired on every returning-user
 * app load that routed straight into an existing organization, so its count
 * measured returning sessions, not onboarding abandonment (42 "skips" against
 * 9 signups in the same window). The renamed event says what actually
 * happened; genuine onboarding abandonment is now funnel arithmetic
 * (`onboarding.step_viewed` minus `org.created`) rather than a mislabeled
 * event. The same fix added the guided-demo trio (`demo.*`): the wizard's
 * progress as observed from the tab that renders it.
 */
export const BROWSER_EVENT_NAMES = [
  // Marketing site (apps/marketing) — anonymous, pre-signup
  'landing.viewed',
  'landing.section_viewed',
  'landing.cta_clicked',
  // Documentation site (apps/docs) — anonymous; the install entry point (080)
  'docs.page_viewed',
  // App (apps/web) — pseudonymous, post-load. Only browser-observable facts:
  // an intent to submit, the app-shell routing decision on load, guided-demo
  // wizard progress, and two reads that leave no timeline trace.
  // NOTE: no apostrophes in comments inside this array literal, the
  // event-names drift guard extracts names with a quote-level regex.
  'signup.started',
  'onboarding.step_viewed',
  'session.resumed',
  'demo.step_completed',
  'demo.completed',
  'demo.skipped',
  'warroom.opened',
  'postmortem.viewed',
] as const;

export type BrowserEventName = (typeof BROWSER_EVENT_NAMES)[number];

/** The full product vocabulary: browser-owned ∪ server-owned. */
export const EVENT_NAMES = [...BROWSER_EVENT_NAMES, ...SERVER_EVENT_NAMES] as const;

export type EventName = BrowserEventName | ServerEventName;

/** Marketing CTA identifiers (data-model.md §5), as the landing page carries
 * them after the 2026-10-06 rewrite (paid-test measurement, M4): every
 * self-serve action on the page has its own id. `apps/marketing`'s copy of
 * this union is the one the page compiles against; this one is the reference
 * the dashboards are written to. `hero_secondary` and `hero_docs` went with
 * the buttons they named. */
export type CtaId =
  | 'nav_signup'
  | 'nav_signin'
  | 'nav_docs'
  | 'menu_signup'
  | 'menu_signin'
  | 'hero_primary'
  | 'hero_walkthrough'
  | 'mid_cta'
  | 'byoa_quickstart'
  | 'byoa_github'
  | 'status_connector'
  | 'footer_cta'
  | 'footer_walkthrough'
  | 'footer_github'
  | 'footer_contact'
  | 'cli_repo';

/** Marketing landing-page section identifiers, in page order after the
 * 2026-10-06 rewrite (paid-test measurement, M3). */
export type LandingSection =
  | 'hero'
  | 'problem'
  | 'byoa'
  | 'vetting'
  | 'voyage'
  | 'memory'
  | 'status'
  | 'features'
  | 'builtfor'
  | 'cta';

/** How a person signed up/in (data-model.md §5). */
export type SignupMethod = 'password' | 'magic_link' | 'oauth' | 'invitation';

/** The guided-demo wizard's two connection steps (feature 036's wizard):
 * pointing the customer's own `aws` CLI at the hosted LocalStack sandbox, and
 * joining their own coding agent to the room. A closed enum, not free text, so
 * the property can never carry anything a person typed. */
export type DemoStep = 'localstack' | 'agent';

/** Remediation track kind, mirrored from `@landfall/dual-track`'s
 * `RemediationTrackKind` — deliberately NOT imported (Decision 10); `'other'`
 * covers the feature-007 single-track approval path that predates 027. */
export type RemediationTrackKind = 'fast-stabilization' | 'production-mitigation' | 'other';

/**
 * Per-event allowed property shape for the BROWSER half (data-model.md §5).
 * The chokepoint in each `analytics/client.ts` drops any key not present here
 * before a send ever leaves the browser (FR-004) — this type is the
 * compile-time half of that guarantee; `EVENT_PROPS` (below) is the runtime
 * half, and it covers both halves of the canon.
 */
export interface BrowserEventPropsMap {
  // Campaign codes (paid-test measurement, M2): the five keys of
  // `CAMPAIGN_KEYS`, each validated against `CAMPAIGN_VALUE_PATTERN` before it
  // is sent (browser-posture.ts). `utm_content` and `utm_term` were added on
  // purpose on 2026-10-06 so each ad creative can be read on its own.
  'landing.viewed': {
    route: string;
    referrer_host: string;
    device: 'mobile' | 'tablet' | 'desktop';
  } & CampaignCodes;
  'landing.section_viewed': { section: LandingSection };
  'landing.cta_clicked': { cta: CtaId };
  // The same campaign codes, so a documentation visit (the quickstart, most
  // of all) can be split by the campaign that sent it.
  'docs.page_viewed': { route: string } & CampaignCodes;
  'signup.started': { method: SignupMethod };
  // No properties. The onboarding sequence has exactly ONE step today
  // (create-org), so a `step`/`index` property would be a constant masquerading
  // as a dimension, the exact defect class feature 102 removed (`is_demo:
  // false`, `count: 1`, ...). Re-add `step` when a second step exists and the
  // property can actually vary.
  'onboarding.step_viewed': Record<string, never>;
  // No properties. Fired when a signed-in visitor is routed straight into an
  // existing organization on app load, a returning session, which is all this
  // path ever was (it used to be misnamed `onboarding.skipped`).
  'session.resumed': Record<string, never>;
  'demo.step_completed': { step: DemoStep };
  'demo.completed': Record<string, never>;
  // `steps_completed` is computed from the wizard's actual connection state at
  // the moment of skipping (0, 1 or 2), never a literal.
  'demo.skipped': { steps_completed: number };
  'warroom.opened': { is_demo: boolean };
  // No properties. Whether the incident was synthetic is not available on the
  // postmortem page's own query, and writing `is_demo: false` there would be a
  // call-site literal standing in for something unknown — the exact defect
  // FR-016 forbids. `warroom.opened` carries the accurate flag; segment on that.
  'postmortem.viewed': Record<string, never>;
}

export type EventPropsMap = BrowserEventPropsMap & ServerEventPropsMap;

export type AllowedProps<E extends EventName> = E extends keyof EventPropsMap
  ? EventPropsMap[E]
  : never;

/** Browser half of the runtime allowlist. */
export const BROWSER_EVENT_PROPS: Record<BrowserEventName, readonly string[]> = {
  'landing.viewed': ['route', 'referrer_host', 'device', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'],
  'landing.section_viewed': ['section'],
  'landing.cta_clicked': ['cta'],
  'docs.page_viewed': ['route', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'],
  'signup.started': ['method'],
  'onboarding.step_viewed': [],
  'session.resumed': [],
  'demo.step_completed': ['step'],
  'demo.completed': [],
  'demo.skipped': ['steps_completed'],
  'warroom.opened': ['is_demo'],
  'postmortem.viewed': [],
};

/** Runtime allowlist: the ONLY property keys `redactProps`/`track()`/the
 * server emitter will pass through for a given event. Anything else is dropped
 * (prod) or throws (dev/test) — see redact.ts and contracts/events.md. */
export const EVENT_PROPS: Record<EventName, readonly string[]> = {
  ...BROWSER_EVENT_PROPS,
  ...SERVER_EVENT_PROPS,
};
