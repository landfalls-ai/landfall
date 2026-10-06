// client.ts: apps/marketing's analytics init and the single track()
// chokepoint, under a STRICTLY cookieless configuration (contracts/
// analytics-events.md sections 1 and 2, research.md Decision 6, feature 038).
//
// Config is taken as PARAMETERS rather than reading `import.meta.env`
// internally, for the same reason as apps/web/src/analytics/client.ts:
// `import.meta` syntax is rejected outright by TypeScript for any file
// compiled with `module: "CommonJS"`, which is how this app's Jest tsconfig
// would compile it if it were imported by a test. Keeping `import.meta.env`
// access confined to `main.tsx` (never imported by any test) keeps this
// module unit-testable.
//
// 2026-10-06 (landing review, conversion-01): the SDK itself was found
// sending the full entry URL, the full referrer, every ad click id and the
// raw user agent on its own, beside the allowlisted properties `track()`
// sends. Those come from the SDK's defaults, not from our events, so they are
// turned off at init and scrubbed again in `before_send` (`scrubEvent`), which
// is the last thing the SDK runs before a request leaves the page.
import posthog from 'posthog-js';
import type { CaptureResult } from 'posthog-js';
import { EVENT_PROPS, type AllowedProps, type CampaignProps, type EventName } from './events';
import { UUID_RE, validCampaignEntries } from './campaign';
import { privacyInitOptions, scrubCaptureResult, SCRUBBED_KEYS, SCRUBBED_PREFIXES, URL_PARAMS_TO_MASK } from './posture';

export { parseUtmParams, isValidCampaignValue } from './campaign';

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

/** `lfv_` + 32 hex chars from `crypto.getRandomValues`, held IN MEMORY ONLY,
 * never written to any device storage (FR-013/SC-006). Regenerated every
 * `init()` call, i.e. every visit: this product deliberately does not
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

/** The ad click ids scrubbed before any request leaves the page: the subset of
 * the shared posture's SCRUBBED_KEYS that are click ids (posthog-js copies them
 * from the landing URL onto events and onto the person when allowed). */
export const AD_CLICK_ID_KEYS: readonly string[] = SCRUBBED_KEYS.filter(
  (key) => !key.startsWith('$') && !['ph_keyword', 'gad_source', 'mc_cid'].includes(key),
);

/** True for a property name that must never leave the page (the shared
 * posture's exact keys and prefixes). */
export function isScrubbedProperty(key: string): boolean {
  return SCRUBBED_KEYS.includes(key) || SCRUBBED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * The `before_send` hook: the shared posture's scrub (posture.ts), which removes
 * every scrubbed key from an event's properties, from a `$set` or `$set_once`
 * carried in them, and from `$set` and `$set_once`. `null` stays `null`. Our
 * own allowlisted properties, including the validated `utm_*` tags on
 * `landing.viewed`, are untouched.
 */
export function scrubEvent(event: CaptureResult | null): CaptureResult | null {
  return scrubCaptureResult(event as never) as CaptureResult | null;
}

/** Query parameters masked in any URL the SDK still records. */
export const PERSONAL_DATA_PARAMS: readonly string[] = URL_PARAMS_TO_MASK;

/** Every option passed to `posthog.init`, for `initAnalytics` and its tests.
 * Each one was checked against posthog-js 1.409.5's own `PostHogConfig`. */
export function buildInitOptions(config: AnalyticsConfig, distinctId: string) {
  return {
    api_host: config.host,
    // The one privacy posture every Landfall browser client shares (posture.ts):
    // memory persistence, no autocapture or pageview, no replay, no SDK campaign
    // or referrer capture, no /flags request, no surveys, no device model,
    // masked one-time URL params, and the before_send scrub.
    ...privacyInitOptions(),
    before_send: scrubEvent,
    // The visit id is set as an ANONYMOUS distinct id instead of being
    // `identify()`-ed: apps/web can then merge it into the signed-up person
    // with an ordinary anonymous-to-identified `identify()`, which PostHog
    // supports, rather than an alias of an id that was already identified,
    // which it refuses (landing review, conversion-02).
    bootstrap: { distinctID: distinctId, isIdentifiedID: false },
  };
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

  posthog.init(config.key, buildInitOptions(config, ephemeralId));
  enabled = true;
}

/** The current visit's ephemeral id, or `null` before `initAnalytics()` runs. */
export function getEphemeralId(): string | null {
  return ephemeralId;
}

/** Pure: the host-only portion of a referrer URL (path/query discarded), or
 * `''` for a direct visit or an unparseable referrer: never a full URL. */
export function referrerHost(referrer: string): string {
  if (!referrer) return '';
  try {
    return new URL(referrer).host;
  } catch {
    return '';
  }
}

/** A coarse device bucket from viewport width, never anything more
 * fingerprint-able. */
export function classifyDevice(width: number): 'mobile' | 'tablet' | 'desktop' {
  if (width < 640) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

export interface DecorateOptions {
  /** This visit's campaign tags. Only valid values are appended. */
  campaign?: CampaignProps;
  /** Base for a relative `href`. */
  base?: string;
  /** Append `lf_v` (default true). False for links to sites that do not
   * adopt the visit id, such as the docs. */
  visitId?: boolean;
}

/**
 * Adds `?lf_v=<ephemeralId>` and this visit's valid `utm_*` tags to a CTA
 * href, built with the URL API so existing query parameters (such as
 * `?start=create`) survive in any order. The app adopts `lf_v` on first load
 * to merge the pre-signup visit (data-model.md section 4), and keeps the
 * campaign tags to store with the new account, so a signup can be tied to the
 * campaign server side, where no blocker can drop it (landing review M5).
 *
 * Returns `href` unchanged when there is nothing to add, or when `href` is not
 * a parseable absolute/relative URL.
 */
export function decorateCtaHref(href: string, options: DecorateOptions = {}): string {
  const visitId = options.visitId === false ? null : ephemeralId;
  const tags = validCampaignEntries(options.campaign);
  if (!visitId && tags.length === 0) return href;
  try {
    const url = new URL(href, options.base);
    if (visitId) url.searchParams.set('lf_v', visitId);
    for (const [key, value] of tags) url.searchParams.set(key, value);
    return url.toString();
  } catch {
    return href;
  }
}

export interface TrackOptions {
  /** Skip the SDK's batch queue (about 3 s) and send now. Used for
   * `landing.viewed`, so a visitor who leaves at once is still counted. */
  sendInstantly?: boolean;
}

/**
 * The single send chokepoint (FR-004). Drops any property key not on that
 * event's allowlist and any UUID-shaped value: silently in production,
 * throwing in dev/test. A complete no-op when analytics is disabled.
 */
export function track<E extends EventName>(
  event: E,
  props?: AllowedProps<E>,
  options?: TrackOptions,
): void {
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
        console.error(
          `[analytics] dropped UUID-shaped value for property "${key}" on event "${event}"`,
        );
        throw new Error(`analytics: UUID-shaped value for property "${key}" on event "${event}"`);
      }
      continue;
    }
    clean[key] = value as string | number | boolean;
  }

  if (options?.sendInstantly) {
    posthog.capture(event, clean, { send_instantly: true });
  } else {
    posthog.capture(event, clean);
  }
}

/** Test-only reset: module state must be resettable between `it()` blocks. */
export function __resetForTests(): void {
  enabled = false;
  devMode = false;
  ephemeralId = null;
}
