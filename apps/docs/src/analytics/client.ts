// client.ts — apps/docs's analytics init + the single track() chokepoint.
//
// Feature 102 (FR-018/FR-019, research R9). The documentation site became the
// onboarding entry point when feature 080 put the brew-install guide here, and
// until now it had no analytics of any kind, so the top of the real funnel was
// unmeasured.
//
// THE POSTURE IS SHARED with the other two clients, and that is the point, not
// laziness. The published privacy notice (docs.landfalls.ai/privacy, feature
// 099) states that these sites write nothing to a visitor's device and collect
// no identifier that survives the tab. Inventing a third posture here would
// have quietly made that sentence false, and the notice is the document a
// counsel review is pending on. So: memory-only persistence, no autocapture, no
// session recording, no IP, no full address, no referrer at all.
//
// Deliberately SIMPLER than the marketing client: no ephemeral visitor id and
// no CTA decoration. Those exist to stitch a marketing visit to a later signup.
// Reading documentation is not a conversion step we join to a person, so this
// site identifies nobody at all: it is strictly anonymous.
//
// 2026-10-06 (paid-test measurement, M1/M2): the shared privacy posture now
// lives in posture.ts, mirrored byte for byte from
// libs/product-analytics/src/browser-posture.ts. It also gives this site the
// one piece of UTM handling it has: the visit's campaign codes, validated and
// held in memory, ride on `docs.page_viewed` so a quickstart visit can be split
// by the campaign that sent it. posthog-js's own campaign capture is OFF
// (`save_campaign_params: false`), because it also captured every ad click id
// and unvalidated values.
//
// Config is taken as PARAMETERS rather than reading `import.meta.env`
// internally, for the same reason as the other two copies: `import.meta` syntax
// is rejected outright by TypeScript for any file compiled with
// `module: "CommonJS"`, so keeping that access in `main.tsx` keeps this module
// unit-testable.
import posthog from 'posthog-js';
import { EVENT_PROPS, type AllowedProps, type EventName } from './events';
import { isCampaignKey, isCampaignValue, parseCampaign, privacyInitOptions, type CampaignCodes } from './posture';

export interface AnalyticsConfig {
  /** `VITE_POSTHOG_KEY`. A complete no-op (no SDK init, no network) when absent. */
  key?: string;
  /** `VITE_POSTHOG_HOST`. */
  host?: string;
  /** dev/test posture: allowlist violations THROW instead of dropping. */
  dev?: boolean;
}

let enabled = false;
let devMode = false;
/** The visit's validated campaign codes, read once at init. Memory only. */
let visitCampaign: CampaignCodes = {};

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function initAnalytics(config: AnalyticsConfig = {}): void {
  devMode = Boolean(config.dev);

  if (!config.key) {
    enabled = false;
    return;
  }

  visitCampaign =
    typeof window !== 'undefined' && window.location ? parseCampaign(window.location.search) : {};

  posthog.init(config.key, {
    api_host: config.host,
    // persistence 'memory' (nothing on the device, FR-019), no autocapture, no
    // pageview, no session recording, no IP, no URLs, no referrer, no click
    // ids, no /flags request, no surveys: see posture.ts. person_profiles is
    // 'identified_only' and this site never identifies, so: no person at all.
    ...privacyInitOptions(),
  });
  enabled = true;
  // NOTE: no `identify()` call. Unlike the marketing site there is no ephemeral
  // visitor id here, so documentation readers are counted and never recognised.
}

/** The props `track()` sends for `event`: the caller's, plus, on an event
 * whose allowlist takes campaign codes (`docs.page_viewed`), this visit's
 * codes for any the caller did not set. Pure. A caller-supplied value still
 * goes through the same validation in `track()`. */
export function withVisitCampaign(
  event: EventName,
  props: Record<string, unknown>,
  campaign: CampaignCodes,
): Record<string, unknown> {
  const allowed = EVENT_PROPS[event] ?? [];
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(campaign)) {
    if (allowed.includes(key)) merged[key] = value;
  }
  return { ...merged, ...props };
}

/**
 * The single send chokepoint. Drops any property key not on that event's
 * allowlist and any UUID-shaped value — silently in production, throwing in
 * dev/test. A complete no-op when analytics is disabled.
 */
export function track<E extends EventName>(event: E, props?: AllowedProps<E>): void {
  if (!enabled) return;

  const allowed = EVENT_PROPS[event] ?? [];
  const clean: Record<string, string | number | boolean> = {};

  for (const [key, value] of Object.entries(withVisitCampaign(event, props ?? {}, visitCampaign))) {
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

/** Test-only reset — module state must be resettable between `it()` blocks. */
export function __resetForTests(): void {
  enabled = false;
  devMode = false;
  visitCampaign = {};
}
