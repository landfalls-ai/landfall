// client.ts — apps/web's analytics init + the single track() chokepoint
// (contracts/analytics-events.md §1/§2, feature 038).
//
// Deliberately takes its config as PARAMETERS rather than reading
// `import.meta.env` internally: TypeScript rejects `import.meta` syntax
// entirely for files compiled with `module: "CommonJS"` (this app's Jest
// tsconfig), which is exactly the compile target `apps/web/jest.config.ts`
// uses — the same reason `apps/web/src/api/client.ts`'s `import.meta.env`
// usage is "deliberately avoided" by every test in this app (see that file's
// header comment). Keeping `import.meta.env` access confined to `main.tsx`
// (never imported by any test) means this whole module stays unit-testable.
//
// `posthog-js` itself is a normal static import — it does not touch
// `window`/`document` at import time, so it loads fine under Node's `test`
// environment; only `posthog.init(...)` (gated below) actually does anything.
import posthog from 'posthog-js';
import { EVENT_PROPS, type AllowedProps, type EventName } from './events';

export interface AnalyticsConfig {
  /** `VITE_POSTHOG_KEY`. Analytics is a complete no-op (no SDK init, no
   * network) when this is absent — the default in local dev/CI/any build
   * that forgot to set it (contracts/analytics-events.md §1). */
  key?: string;
  /** `VITE_POSTHOG_HOST`, e.g. `https://us.i.posthog.com` (the live project
   * is on PostHog US cloud, confirmed 2026-08-17). */
  host?: string;
  /** dev/test posture: violations of the allowlist/UUID rule THROW instead
   * of silently dropping (contracts/analytics-events.md §2). */
  dev?: boolean;
}

let enabled = false;
let devMode = false;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LF_V_RE = /^lfv_[0-9a-f]{32}$/;

/** Initializes PostHog under the strict cookieless config. A no-op (`enabled`
 * stays false) when `config.key` is absent. */
export function initAnalytics(config: AnalyticsConfig = {}): void {
  devMode = Boolean(config.dev);

  if (!config.key) {
    enabled = false;
    return;
  }

  posthog.init(config.key, {
    api_host: config.host,
    persistence: 'memory', // nothing written to cookies/local/session storage — FR-013
    autocapture: false, // only explicitly enumerated events are sent
    capture_pageview: false, // we emit our own normalized route-PATTERN event
    capture_pageleave: false,
    disable_session_recording: true, // no replay, no heatmaps
    person_profiles: 'identified_only',
    property_denylist: ['$ip', '$current_url', '$referrer', '$initial_referrer', '$initial_current_url'],
  });
  enabled = true;

  adoptAndStripLfV();
}

/** Pure: extracts a well-formed `lf_v` ephemeral visitor id from a query
 * string (`location.search`), or `null` if absent/malformed. A malformed
 * value is never trusted and never echoed anywhere (contracts/
 * analytics-events.md §4). Exported so this rule is testable with no DOM —
 * `URLSearchParams` is a Node global, no jsdom required. */
export function parseLfV(search: string): string | null {
  const raw = new URLSearchParams(search).get('lf_v');
  return raw && LF_V_RE.test(raw) ? raw : null;
}

/** Pure: returns `href` with the `lf_v` query param removed (every other
 * param, path, and hash preserved). `URL` is a Node global too. */
export function stripLfVFromUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('lf_v');
  const query = url.searchParams.toString();
  return url.pathname + (query ? `?${query}` : '') + url.hash;
}

/** The `lfv_…` visit id adopted from `?lf_v=` this page load, if any. Held so
 * the upgrade to the pseudonymous id can explicitly link the two. */
let adoptedVisitId: string | null = null;

/** On first load, adopt a well-formed `?lf_v=` as the distinct id (merging
 * the pre-signup anonymous marketing visit into this session), then strip it
 * from the address bar so it never persists into history/bookmarks/referrers
 * (data-model.md §4). A malformed or absent value is ignored entirely. */
function adoptAndStripLfV(): void {
  if (typeof window === 'undefined' || !window.location || !window.history) return;
  const ephemeralId = parseLfV(window.location.search);
  if (!ephemeralId) return;
  posthog.identify(ephemeralId);
  // Remembered because identifying again later does NOT link these two ids.
  // See `identify()` below for why.
  adoptedVisitId = ephemeralId;
  window.history.replaceState(null, '', stripLfVFromUrl(window.location.href));
}

/**
 * Identifies the current session's distinct id. No-op when analytics is
 * disabled or the id is falsy — never called with a raw id by any call site in
 * this app (useAnalytics.ts only ever passes the server-derived `analyticsId`).
 *
 * ── WHY THERE IS AN alias() CALL HERE ─────────────────────────────────────
 *
 * This function used to be one line, with a comment claiming that calling it
 * "merges the pre-signup `lfv_…` person into the pseudonymous `lf_…` one".
 * **It does not, and never did.**
 *
 * `identify()` merges an ANONYMOUS person into an identified one. It
 * deliberately refuses to merge two ALREADY-IDENTIFIED people, because doing
 * so silently would corrupt data that cannot be un-merged. The marketing site
 * identifies the visitor as `lfv_…`, and `adoptAndStripLfV()` above carries
 * that identification into this app. So by the time the pseudonymous id
 * arrives, the person is already identified, the second `identify()` is
 * refused as a merge, and the session simply switches.
 *
 * The observable consequence: everything before registration stays on
 * `lfv_…`, everything after lands on `lf_…`, and one person's journey is
 * recorded as two unrelated people. The golden-path funnel read **0.00%
 * end-to-end conversion** on a period when registrations demonstrably
 * happened, because no single person completed the ordered chain.
 *
 * `alias()` is the documented instrument for exactly this: it declares that a
 * second id belongs to the same person. It is additive, so it links the prior
 * journey without discarding anything.
 */
export function identify(distinctId: string | null | undefined): void {
  if (!enabled || !distinctId) return;
  // 2026-08-17: the UUID refusal moved INTO the chokepoint (it used to live
  // only in identifyDecision.ts's shouldIdentify, which not every caller goes
  // through: OnboardingFlow now identifies directly from its own /me
  // response). A raw UUID as the PERSON is the exact leak the lf_ pseudonym
  // design exists to prevent, so no caller can be allowed to do it.
  if (UUID_RE.test(distinctId)) return;
  posthog.identify(distinctId);
  // Only meaningful when the two differ: aliasing an id to itself is noise,
  // and re-aliasing on a later call would repeat work already done.
  if (adoptedVisitId && adoptedVisitId !== distinctId) {
    posthog.alias(adoptedVisitId);
    adoptedVisitId = null;
  }
}

/**
 * The single send chokepoint (FR-004). Drops any property key not on that
 * event's allowlist and any UUID-shaped value — silently in production,
 * throwing in dev/test so a violation is caught during development
 * (contracts/analytics-events.md §2). A complete no-op when analytics is
 * disabled: nothing is validated, nothing is sent, no SDK call is made.
 */
export function track<E extends EventName>(event: E, props?: AllowedProps<E>): void {
  if (!enabled) return;

  const allowed = EVENT_PROPS[event] ?? [];
  const clean: Record<string, string | number | boolean> = {};

  for (const [key, value] of Object.entries(props ?? {})) {
    if (!allowed.includes(key)) {
      if (devMode) {
        // eslint-disable-next-line no-console
        console.error(`[analytics] dropped unlisted property "${key}" for event "${event}"`);
        throw new Error(`analytics: unlisted property "${key}" for event "${event}"`);
      }
      continue;
    }
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' && UUID_RE.test(value)) {
      if (devMode) {
        // eslint-disable-next-line no-console
        console.error(`[analytics] dropped UUID-shaped value for property "${key}" on event "${event}"`);
        throw new Error(`analytics: UUID-shaped value for property "${key}" on event "${event}"`);
      }
      continue;
    }
    clean[key] = value as string | number | boolean;
  }

  posthog.capture(event, clean);
}

/** Test-only reset — Jest specs run in one process, so module state (`enabled`/
 * `devMode`) must be resettable between `it()` blocks. Not used by app code. */
export function __resetForTests(): void {
  enabled = false;
  devMode = false;
  adoptedVisitId = null;
}
