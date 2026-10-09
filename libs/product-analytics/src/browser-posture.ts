// browser-posture.ts: the privacy posture every Landfall browser analytics
// client runs under, and the campaign-code rule (paid-test measurement,
// 2026-10-06, items M1, M2 and M5).
//
// THIS FILE IS THE AUTHORITY. The block between the two marker lines below is
// copied byte for byte into `apps/web/src/analytics/posture.ts` and
// `apps/docs/src/analytics/posture.ts`, because no Vite SPA imports a
// `@landfall/*` workspace package (research Decision 10, the same reason the
// event canon is mirrored). `test/browser-posture.spec.ts` reads every copy
// from disk and fails on any difference, and it unit-tests the behaviour here,
// so a copy that passes the drift check is tested by construction.
//
// WHY IT EXISTS. A probe on 2026-10-06 showed posthog-js 1.409.5, under the
// config every client used, still sending: the full entry URL with every ad
// click id in it ($session_entry_url), the full referrer, the raw user agent,
// $initial_current_url and $initial_referrer through $set_once (which
// `property_denylist` does not touch), and a /flags request carrying the same
// values. The published privacy notice said none of that was collected. The
// options below stop the SDK from collecting those values, and `before_send`
// removes whatever it still attaches, from properties, $set and $set_once.
//
// The options alone are not enough, and a second probe the same day (the built
// apps/web, a real browser, every PostHog request decoded) showed where: with
// `save_campaign_params: false` the SDK still puts the address's raw utm_*
// values, plus gad_source and mc_cid, into the $set_once of `$identify` (its
// session-entry person properties). So the scrub also drops gad_source and
// mc_cid, and lets a campaign key through only with a valid code, everywhere.
//
// The server half of the campaign rule (`sanitizeCampaign`, campaign.ts)
// reuses the constants below, so a code that passes in the browser passes in
// core-api and in the database CHECK (migration 0073_signup_campaign).

// ── privacy posture: BEGIN (mirrored byte for byte, see the header) ─────────

/** The only campaign keys any Landfall surface reads, sends or stores. */
export const CAMPAIGN_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

export type CampaignKey = (typeof CAMPAIGN_KEYS)[number];

/** A visit's campaign codes. Never carries a key outside `CAMPAIGN_KEYS`. */
export type CampaignCodes = Partial<Record<CampaignKey, string>>;

/** A campaign value: 1 to 64 lowercase letters, digits, dots, dashes or
 * underscores. Anything else is dropped, never repaired: a value that fails
 * is more likely a pasted URL or a person's name than a typo in a code. */
export const CAMPAIGN_VALUE_PATTERN = /^[a-z0-9._-]{1,64}$/;

export function isCampaignKey(key: string): key is CampaignKey {
  return (CAMPAIGN_KEYS as readonly string[]).includes(key);
}

export function isCampaignValue(value: unknown): value is string {
  return typeof value === 'string' && CAMPAIGN_VALUE_PATTERN.test(value);
}

/** Pure: the valid campaign codes in a query string (`location.search`).
 * Every other parameter is ignored, and an invalid value is dropped. */
export function parseCampaign(search: string): CampaignCodes {
  const params = new URLSearchParams(search);
  const codes: CampaignCodes = {};
  for (const key of CAMPAIGN_KEYS) {
    const value = params.get(key);
    if (isCampaignValue(value)) codes[key] = value;
  }
  return codes;
}

/** Event and person properties no client ever sends. The ad click ids are
 * posthog-js 1.409.5's PERSONAL_DATA_CAMPAIGN_PARAMS; gad_source and mc_cid
 * are the two other campaign parameters it reads from an address. */
export const SCRUBBED_KEYS: readonly string[] = [
  '$current_url',
  '$referrer',
  '$referring_domain',
  '$raw_user_agent',
  '$search_engine',
  'ph_keyword',
  'gad_source',
  'mc_cid',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
  'twclid',
  'li_fat_id',
  'igshid',
  'ttclid',
  'rdt_cid',
  'epik',
  'qclid',
  'sccid',
  'irclid',
  '_kx',
];

/** Every property under these prefixes is dropped: the session entry URL and
 * referrer, and every `$initial_*` person property derived from them. */
export const SCRUBBED_PREFIXES: readonly string[] = ['$session_entry_', '$initial_'];

/** Query parameters posthog-js masks in any URL it still reads. */
export const URL_PARAMS_TO_MASK: readonly string[] = ['token', 'refreshToken', 'ticket', 'invite', 'lf_v'];

function isScrubbed(key: string, extraKeys: readonly string[]): boolean {
  return (
    SCRUBBED_KEYS.includes(key) ||
    extraKeys.includes(key) ||
    SCRUBBED_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

function scrubBag(bag: Record<string, unknown>, extraKeys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(bag)) {
    if (isScrubbed(key, extraKeys)) continue;
    // A campaign key survives only with a valid code. Our own events carry
    // validated codes already; this catches the raw ones the SDK adds itself.
    if (isCampaignKey(key) && !isCampaignValue(value)) continue;
    // $set and $set_once can also ride inside `properties`.
    if ((key === '$set' || key === '$set_once') && value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = scrubBag(value as Record<string, unknown>, extraKeys);
      continue;
    }
    out[key] = value;
  }
  return out;
}

/** The parts of a posthog-js CaptureResult this scrub reads. */
export interface ScrubbableCapture {
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

/** Pure `before_send`: returns a copy of the event with every scrubbed key
 * removed from properties, $set and $set_once. Never drops the event. */
export function scrubCaptureResult<T extends ScrubbableCapture>(
  capture: T | null,
  extraKeys: readonly string[] = [],
): T | null {
  if (!capture) return capture;
  const out: ScrubbableCapture = { ...capture };
  if (capture.properties) out.properties = scrubBag(capture.properties, extraKeys);
  if (capture.$set) out.$set = scrubBag(capture.$set, extraKeys);
  if (capture.$set_once) out.$set_once = scrubBag(capture.$set_once, extraKeys);
  return out as T;
}

/** The posthog.init options every client shares. A fresh object each call. */
export function privacyInitOptions() {
  return {
    persistence: 'memory' as const, // nothing on the device: no cookies, no local or session storage
    autocapture: false, // only explicitly enumerated events are sent
    capture_pageview: false, // each client emits its own route-pattern event
    capture_pageleave: false,
    disable_session_recording: true, // no replay, no heatmaps
    person_profiles: 'identified_only' as const,
    save_campaign_params: false, // campaign codes are read by parseCampaign, validated, never by the SDK
    save_referrer: false,
    advanced_disable_flags: true, // no /flags request; no client reads a feature flag
    disable_surveys: true,
    // No high-entropy client hint (getHighEntropyValues(['model'])): a browser
    // does not tell a website its hardware model unless the site asks.
    disableDeviceModel: true,
    mask_personal_data_properties: true,
    custom_personal_data_properties: [...URL_PARAMS_TO_MASK],
    property_denylist: ['$ip', '$current_url', '$referrer', '$initial_referrer', '$initial_current_url'],
    before_send: <T extends ScrubbableCapture>(capture: T | null): T | null => scrubCaptureResult(capture),
  };
}

// ── privacy posture: END ───────────────────────────────────────────────────
