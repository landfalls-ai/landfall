// client.ts — apps/marketing's analytics init + the single track() chokepoint
// under a STRICTLY cookieless configuration (contracts/analytics-events.md
// §1/§2, research.md Decision 6, feature 038).
//
// Config is taken as PARAMETERS rather than reading `import.meta.env`
// internally, for the same reason as apps/web/src/analytics/client.ts:
// `import.meta` syntax is rejected outright by TypeScript for any file
// compiled with `module: "CommonJS"`, which is how this app's Jest tsconfig
// would compile it if it were imported by a test. Keeping `import.meta.env`
// access confined to `main.tsx` (never imported by any test) keeps this
// module unit-testable.
import posthog from 'posthog-js';
import { EVENT_PROPS, type AllowedProps, type EventName } from './events';

export interface AnalyticsConfig {
  /** `VITE_POSTHOG_KEY`. A complete no-op (no SDK init, no network) when absent. */
  key?: string;
  /** `VITE_POSTHOG_HOST`, e.g. `https://us.i.posthog.com`. */
  host?: string;
  /** dev/test posture: allowlist/UUID violations THROW instead of dropping. */
  dev?: boolean;
}

let enabled = false;
let devMode = false;
let ephemeralId: string | null = null;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** `lfv_` + 32 hex chars from `crypto.getRandomValues` — held IN MEMORY ONLY,
 * never written to any device storage (FR-013/SC-006). Regenerated every
 * `init()` call, i.e. every visit — this product deliberately does not
 * recognize a returning anonymous visitor (research.md Decision 6's accepted
 * limitation). */
function generateEphemeralId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `lfv_${hex}`;
}

/** Initializes PostHog under the strict cookieless config and mints a fresh
 * ephemeral visitor id. The id is minted even if `config.key` is absent (so
 * `decorateCtaHref` always has something to append), but no SDK call is ever
 * made in that case. */
export function initAnalytics(config: AnalyticsConfig = {}): void {
  devMode = Boolean(config.dev);
  ephemeralId = generateEphemeralId();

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
  posthog.identify(ephemeralId);
}

/** The current visit's ephemeral id, or `null` before `initAnalytics()` runs. */
export function getEphemeralId(): string | null {
  return ephemeralId;
}

const ALLOWED_UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'] as const;

/** Pure: pulls only the three allowlisted UTM keys out of a query string —
 * nothing else in the query string is ever sent (data-model.md §5). */
export function parseUtmParams(search: string): Partial<Record<(typeof ALLOWED_UTM_KEYS)[number], string>> {
  const params = new URLSearchParams(search);
  const result: Partial<Record<(typeof ALLOWED_UTM_KEYS)[number], string>> = {};
  for (const key of ALLOWED_UTM_KEYS) {
    const value = params.get(key);
    if (value) result[key] = value;
  }
  return result;
}

/** Pure: the host-only portion of a referrer URL (path/query discarded), or
 * `''` for a direct visit or an unparseable referrer — never a full URL. */
export function referrerHost(referrer: string): string {
  if (!referrer) return '';
  try {
    return new URL(referrer).host;
  } catch {
    return '';
  }
}

/** A coarse device bucket from viewport width — never anything more
 * fingerprint-able (no user agent string is ever sent). */
export function classifyDevice(width: number): 'mobile' | 'tablet' | 'desktop' {
  if (width < 640) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

/**
 * Appends `?lf_v=<ephemeralId>` to a CTA href so the app can adopt it on
 * first load and merge the pre-signup visit into the pseudonymous person on
 * `signup.completed` (data-model.md §4). Returns `href` unchanged if no
 * ephemeral id exists yet, or if `href` isn't a parseable absolute/relative URL.
 */
export function decorateCtaHref(href: string, baseForRelative?: string): string {
  if (!ephemeralId) return href;
  try {
    const url = new URL(href, baseForRelative);
    url.searchParams.set('lf_v', ephemeralId);
    return url.toString();
  } catch {
    return href;
  }
}

/**
 * The single send chokepoint (FR-004). Drops any property key not on that
 * event's allowlist and any UUID-shaped value — silently in production,
 * throwing in dev/test. A complete no-op when analytics is disabled.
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

/** Test-only reset — module state must be resettable between `it()` blocks. */
export function __resetForTests(): void {
  enabled = false;
  devMode = false;
  ephemeralId = null;
}
