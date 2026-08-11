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
 * `agent_action.approved` and `invite.sent` OUT of this list and onto the
 * server, and deleted `onboarding.step_completed` / `onboarding.completed`
 * outright — both fired on the same line as `org.created` with a total step
 * count of one, so they were synonyms for it that added a stage to the funnel
 * while carrying no information.
 *
 * `onboarding.step_viewed` and `onboarding.skipped` are deliberately KEPT:
 * reaching the organization-creation step, and abandoning it, are real facts
 * that `org.created` does not express.
 */
export const BROWSER_EVENT_NAMES = [
  // Marketing site (apps/marketing) — anonymous, pre-signup
  'landing.viewed',
  'landing.section_viewed',
  'landing.cta_clicked',
  // Documentation site (apps/docs) — anonymous; the install entry point (080)
  'docs.page_viewed',
  // App (apps/web) — pseudonymous, post-load. Only browser-observable facts:
  // an intent to submit, and two reads that leave no timeline trace.
  'signup.started',
  'onboarding.step_viewed',
  'onboarding.skipped',
  'warroom.opened',
  'postmortem.viewed',
] as const;

export type BrowserEventName = (typeof BROWSER_EVENT_NAMES)[number];

/** The full product vocabulary: browser-owned ∪ server-owned. */
export const EVENT_NAMES = [...BROWSER_EVENT_NAMES, ...SERVER_EVENT_NAMES] as const;

export type EventName = BrowserEventName | ServerEventName;

/** Marketing CTA identifiers (data-model.md §5). */
export type CtaId = 'nav_signin' | 'nav_signup' | 'hero_primary' | 'hero_secondary' | 'hero_docs' | 'footer_cta';

/** Marketing landing-page section identifiers (data-model.md §5). */
export type LandingSection = 'hero' | 'voyage' | 'features' | 'cta';

/** How a person signed up/in (data-model.md §5). */
export type SignupMethod = 'password' | 'magic_link' | 'oauth' | 'invitation';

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

export type EventPropsMap = BrowserEventPropsMap & ServerEventPropsMap;

export type AllowedProps<E extends EventName> = E extends keyof EventPropsMap
  ? EventPropsMap[E]
  : never;

/** Browser half of the runtime allowlist. */
export const BROWSER_EVENT_PROPS: Record<BrowserEventName, readonly string[]> = {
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

/** Runtime allowlist: the ONLY property keys `redactProps`/`track()`/the
 * server emitter will pass through for a given event. Anything else is dropped
 * (prod) or throws (dev/test) — see redact.ts and contracts/events.md. */
export const EVENT_PROPS: Record<EventName, readonly string[]> = {
  ...BROWSER_EVENT_PROPS,
  ...SERVER_EVENT_PROPS,
};
