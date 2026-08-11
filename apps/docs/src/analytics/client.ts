// client.ts — apps/docs's analytics init + the single track() chokepoint.
//
// Feature 102 (FR-018/FR-019, research R9). The documentation site became the
// onboarding entry point when feature 080 put the brew-install guide here, and
// until now it had no analytics of any kind, so the top of the real funnel was
// unmeasured.
//
// THE POSTURE IS COPIED VERBATIM from `apps/marketing/src/analytics/client.ts`
// and that is the point, not laziness. The published privacy notice
// (docs.landfalls.ai/privacy, feature 099) states that these sites write
// nothing to a visitor's device and collect no identifier that survives the
// tab. Inventing a third posture here would have quietly made that sentence
// false, and the notice is the document a counsel review is pending on. So:
// memory-only persistence, no autocapture, no session recording, no IP, no full
// address, no referrer beyond nothing at all.
//
// Deliberately SIMPLER than the marketing client: no ephemeral visitor id, no
// CTA decoration, no UTM parsing. Those exist to stitch a marketing visit to a
// later signup. Reading documentation is not a conversion step we join to a
// person, so this site identifies nobody at all — it is strictly anonymous.
//
// Config is taken as PARAMETERS rather than reading `import.meta.env`
// internally, for the same reason as the other two copies: `import.meta` syntax
// is rejected outright by TypeScript for any file compiled with
// `module: "CommonJS"`, so keeping that access in `main.tsx` keeps this module
// unit-testable.
import posthog from 'posthog-js';
import { EVENT_PROPS, type AllowedProps, type EventName } from './events';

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

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function initAnalytics(config: AnalyticsConfig = {}): void {
  devMode = Boolean(config.dev);

  if (!config.key) {
    enabled = false;
    return;
  }

  posthog.init(config.key, {
    api_host: config.host,
    persistence: 'memory', // nothing written to cookies/local/session storage — FR-019
    autocapture: false, // only explicitly enumerated events are sent
    capture_pageview: false, // we emit our own normalized route-PATTERN event
    capture_pageleave: false,
    disable_session_recording: true, // no replay, no heatmaps
    person_profiles: 'identified_only', // and we never identify, so: none
    property_denylist: ['$ip', '$current_url', '$referrer', '$initial_referrer', '$initial_current_url'],
  });
  enabled = true;
  // NOTE: no `identify()` call. Unlike the marketing site there is no ephemeral
  // visitor id here, so documentation readers are counted and never recognised.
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
}
