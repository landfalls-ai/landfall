// events.ts — the BROWSER half of the usage-analytics event canon, MIRRORED
// from `libs/product-analytics/src/events.ts` (feature 038, narrowed by 102).
//
// Deliberately duplicated, not imported: `apps/docs` doesn't import any
// `@landfall/*` workspace package today. Introducing workspace-lib resolution
// into the Vite build is a real build-system risk for zero feature value
// (plan.md Complexity Tracking; research.md Decision 10). Drift across this
// file, `apps/web/src/analytics/events.ts`, `apps/marketing/src/analytics/events.ts`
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
// deleted as duplicates of `org.created`. This site emits exactly one of the
// names below, `docs.page_viewed`; the rest are carried so the shared
// `EventName` union never diverges across the four copies. See
// `libs/product-analytics/src/ownership.ts`, enforced by a test.

import type { CampaignCodes } from './posture';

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

/** Per-event allowed property shape — the compile-time half of the redaction
 * guarantee; `EVENT_PROPS` below is the runtime half. */
export interface EventPropsMap {
  // Campaign codes (paid-test measurement, 2026-10-06, M2): the five keys of
  // `CAMPAIGN_KEYS` in posture.ts, each validated before it is sent.
  'landing.viewed': {
    route: string;
    referrer_host: string;
    device: 'mobile' | 'tablet' | 'desktop';
  } & CampaignCodes;
  // Section and CTA ids as the landing page carries them after the
  // 2026-10-06 rewrite (M3, M4). Emitted by apps/marketing only; carried here
  // so the shared shape never diverges.
  'landing.section_viewed': {
    section: 'hero' | 'problem' | 'byoa' | 'vetting' | 'voyage' | 'memory' | 'status' | 'features' | 'builtfor' | 'cta';
  };
  'landing.cta_clicked': {
    cta:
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
  };
  // The visit's campaign codes, so a documentation visit can be split by the
  // campaign that sent it.
  'docs.page_viewed': { route: string } & CampaignCodes;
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
