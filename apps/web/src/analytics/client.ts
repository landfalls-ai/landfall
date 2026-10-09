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
import { isCampaignKey, isCampaignValue, privacyInitOptions, scrubCaptureResult, type ScrubbableCapture } from './posture';
import { rememberVisitCampaign } from './campaign';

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

/**
 * Properties this app drops on top of the shared scrub (posture.ts).
 *
 * `$pathname`: posthog-js attaches the page path to every event, and in this
 * app a path can name the organization and the incident (`/o/<slug>`,
 * `/o/<slug>/incidents/<id>/share/redeem`, app/routes.ts). Every other page
 * carries them in the query string, which goes with `$current_url` in the
 * shared scrub. An org slug is usually the customer's name and an incident id
 * is exactly the raw identifier the event canon never sends, and no event here
 * needs the path (each says what happened in its own name and properties), so
 * the real path is dropped.
 */
export const APP_SCRUBBED_KEYS: readonly string[] = ['$pathname'];

/** This app's `before_send`: the shared scrub plus `APP_SCRUBBED_KEYS`. */
export function scrubForApp<T extends ScrubbableCapture>(capture: T | null): T | null {
  return scrubCaptureResult(capture, APP_SCRUBBED_KEYS);
}

/**
 * Initializes PostHog under the strict cookieless config (posture.ts). A no-op
 * for PostHog (`enabled` stays false) when `config.key` is absent.
 *
 * Two things happen on every load whether or not PostHog is configured:
 *   - the visit's campaign codes are read into memory (campaign.ts), because
 *     they ride the registration request to core-api, not PostHog;
 *   - a `?lf_v=` visit id is removed from the address bar, so it never
 *     persists into history, bookmarks or a referrer.
 *
 * ── HOW THE MARKETING VISIT JOINS THE ACCOUNT (2026-10-06) ─────────────────
 *
 * A well-formed `lf_v` is handed to posthog-js as a BOOTSTRAPPED, ANONYMOUS
 * distinct id (`bootstrap: { distinctID, isIdentifiedID: false }`), not passed
 * to `identify()`. Events before sign-in (`signup.started`) therefore go out
 * under the same `lfv_` id as the marketing visit. When the account resolves,
 * `identify(lf_)` (below) is PostHog's ordinary anonymous-to-identified merge:
 * its `$identify` event names `lfv_` as `$anon_distinct_id`, and PostHog links
 * that id to the `lf_` person. As long as `lfv_` was never identified, the
 * merge does not depend on whether the browser's `$identify` or the server's
 * `signup.completed` (which creates the `lf_` person) is ingested first. That
 * holds only when the marketing site bootstraps `lfv_` the same way instead of
 * calling `identify()` on it (apps/marketing/src/analytics/client.ts). The old
 * design identified `lfv_` and then called `alias()`, which PostHog's merge
 * refuses (`cannot_merge_already_identified`) whenever the server's event
 * created `lf_` first, and which never ran at all behind an ad blocker.
 *
 * The paid-test read does not depend on this join: core-api stores the
 * campaign codes with the account and stamps them on `signup.completed` and
 * `org.created`, which no browser setting can drop.
 */
export function initAnalytics(config: AnalyticsConfig = {}): void {
  devMode = Boolean(config.dev);
  rememberVisitCampaign();
  const visitId = takeLfVFromAddress();

  if (!config.key) {
    enabled = false;
    return;
  }

  posthog.init(config.key, {
    api_host: config.host,
    ...privacyInitOptions(),
    before_send: scrubForApp,
    ...(visitId ? { bootstrap: { distinctID: visitId, isIdentifiedID: false } } : {}),
  });
  enabled = true;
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

/** Reads a well-formed `?lf_v=` visit id, then strips it from the address
 * bar (every other parameter, the path and the hash preserved) so it never
 * persists into history/bookmarks/referrers (data-model.md §4). A malformed or
 * absent value is ignored entirely and leaves the address untouched. */
function takeLfVFromAddress(): string | null {
  if (typeof window === 'undefined' || !window.location || !window.history) return null;
  const visitId = parseLfV(window.location.search);
  if (!visitId) return null;
  window.history.replaceState(null, '', stripLfVFromUrl(window.location.href));
  return visitId;
}

/**
 * Identifies the current session's distinct id. No-op when analytics is
 * disabled or the id is falsy — never called with a raw id by any call site in
 * this app (useAnalytics.ts only ever passes the server-derived `analyticsId`).
 *
 * When the visit came from the marketing site, the current distinct id is the
 * bootstrapped, still-anonymous `lfv_` id (see `initAnalytics`), so this call
 * is PostHog's supported anonymous-to-identified merge and links the visit to
 * the person. There is deliberately no `alias()` here any more: it was added
 * when the marketing site identified `lfv_`, which made this merge impossible,
 * and PostHog refuses an alias onto a person the server already created.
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
    // A campaign code comes from a URL a stranger wrote, so an invalid one is
    // dropped in dev too: it is not a developer error.
    if (isCampaignKey(key) && !isCampaignValue(value)) continue;
    clean[key] = value as string | number | boolean;
  }

  posthog.capture(event, clean);
}

/** Test-only reset — Jest specs run in one process, so module state (`enabled`/
 * `devMode`) must be resettable between `it()` blocks. Not used by app code. */
export function __resetForTests(): void {
  enabled = false;
  devMode = false;
}
