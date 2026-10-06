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

/** Ad click ids. The SDK copies these from the landing URL onto events and
 * onto the person when it is allowed to; none of them is ever sent from here. */
export const AD_CLICK_ID_KEYS = [
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'li_fat_id',
  'rdt_cid',
  'ttclid',
  'twclid',
  'msclkid',
  'dclid',
  'igshid',
  'gclsrc',
] as const;

/** Exact property names `scrubEvent` removes. The click ids are listed both
 * bare and with a `$` prefix, so neither spelling can slip through. */
const SCRUBBED_KEYS: ReadonlySet<string> = new Set<string>([
  '$current_url',
  '$referrer',
  '$referring_domain',
  '$raw_user_agent',
  ...AD_CLICK_ID_KEYS,
  ...AD_CLICK_ID_KEYS.map((k) => `$${k}`),
]);

/** Property-name prefixes `scrubEvent` removes: the SDK's first-touch copies
 * (`$initial_current_url`, `$initial_utm_source`, `$initial_gclid`,
 * `$initial_person_info`, ...) and its per-session entry copies
 * (`$session_entry_url`, `$session_entry_referrer`, ...). */
const SCRUBBED_PREFIXES = ['$initial_', '$session_entry_'] as const;

/** True for a property name that must never leave the page. */
export function isScrubbedProperty(key: string): boolean {
  return SCRUBBED_KEYS.has(key) || SCRUBBED_PREFIXES.some((p) => key.startsWith(p));
}

/** Pure: a copy of `props` without any scrubbed key. */
function scrubProperties<T extends Record<string, unknown> | undefined>(props: T): T {
  if (!props) return props;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!isScrubbedProperty(key)) out[key] = value;
  }
  return out as T;
}

/** True for a plain object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `scrubProperties`, plus the same scrub one level down inside a `$set` or
 * `$set_once` object carried IN the properties. posthog-js puts them there
 * itself for a `$set` event (`setPersonProperties` captures
 * `'$set', { $set, $set_once }`), so the top-level fields alone are not the
 * whole surface. Nothing on this site calls that, but apps/web mirrors this
 * file and does identify people. */
function scrubEventProperties<T extends Record<string, unknown> | undefined>(props: T): T {
  const out = scrubProperties(props);
  if (!out) return out;
  const record = out as Record<string, unknown>;
  for (const nested of ['$set', '$set_once'] as const) {
    const value = record[nested];
    if (isRecord(value)) record[nested] = scrubProperties(value);
  }
  return out;
}

/**
 * The `before_send` hook: removes every scrubbed key from an event's
 * properties (including a `$set` or `$set_once` nested in them), `$set` and
 * `$set_once`. Returns a new object; `null` (an event an earlier hook dropped)
 * stays `null`. Our own allowlisted properties, including the validated
 * `utm_*` tags on `landing.viewed`, are untouched.
 */
export function scrubEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  const next: CaptureResult = { ...event, properties: scrubEventProperties(event.properties) };
  if (event.$set) next.$set = scrubProperties(event.$set);
  if (event.$set_once) next.$set_once = scrubProperties(event.$set_once);
  return next;
}

/** Query parameters masked in any URL the SDK still records: the app's own
 * one-time secrets and the visit id. (`$current_url` itself is scrubbed, so
 * this is the second line, not the first.) */
export const PERSONAL_DATA_PARAMS = ['token', 'refreshToken', 'ticket', 'invite', 'lf_v'] as const;

/** Every option passed to `posthog.init`, for `initAnalytics` and its tests.
 * Each one was checked against posthog-js 1.409.5's own `PostHogConfig`. */
export function buildInitOptions(config: AnalyticsConfig, distinctId: string) {
  return {
    api_host: config.host,
    persistence: 'memory' as const, // nothing written to cookies/local/session storage (FR-013)
    autocapture: false, // only explicitly enumerated events are sent
    capture_pageview: false, // we emit our own normalized route-PATTERN event
    capture_pageleave: false,
    disable_session_recording: true, // no replay, no heatmaps
    person_profiles: 'identified_only' as const,
    property_denylist: [
      '$ip',
      '$current_url',
      '$referrer',
      '$initial_referrer',
      '$initial_current_url',
    ],
    // The SDK's own campaign and referrer capture. Off: `landing.viewed`
    // carries the validated campaign tags and the referrer's host itself.
    save_campaign_params: false,
    save_referrer: false,
    // No /flags request, so no remote config and no feature flags (none are
    // used), and no surveys script.
    advanced_disable_flags: true,
    disable_surveys: true,
    mask_personal_data_properties: true,
    custom_personal_data_properties: [...PERSONAL_DATA_PARAMS],
    // The visit id is set as an ANONYMOUS distinct id instead of being
    // `identify()`-ed: apps/web can then merge it into the signed-up person
    // with an ordinary anonymous-to-identified `identify()`, which PostHog
    // supports, rather than an alias of an id that was already identified,
    // which it refuses (landing review, conversion-02).
    bootstrap: { distinctID: distinctId, isIdentifiedID: false },
    before_send: scrubEvent,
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
