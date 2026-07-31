# Contract: Analytics Event Emission

**Feature**: `038-usage-analytics-agent` | **Consumers**: PostHog Cloud EU; the watcher (038 US3)

Authoritative shape of everything the two SPAs send. Changing anything here is a contract change
and must be reflected in `libs/product-analytics/src/events.ts`, both SPA `analytics/events.ts`
copies (the drift test enforces this), and `data-model.md`.

---

## 1. Client initialization

### `apps/marketing` — cookieless, anonymous

```ts
posthog.init(import.meta.env.VITE_POSTHOG_KEY, {
  api_host: import.meta.env.VITE_POSTHOG_HOST,   // https://eu.i.posthog.com
  persistence: 'memory',                          // nothing written to the device — FR-013 / SC-006
  autocapture: false,                             // only enumerated events — FR-013
  capture_pageview: false,                        // we emit our own, with a route PATTERN
  capture_pageleave: false,
  disable_session_recording: true,                // no replay, no heatmaps — FR-013
  person_profiles: 'identified_only',
  property_denylist: ['$ip', '$current_url', '$referrer',
                      '$initial_referrer', '$initial_current_url'],
});
posthog.identify(ephemeralVisitorId);             // lfv_<32 hex>, in memory only
```

### `apps/web` — cookieless, pseudonymous

Identical, except the distinct id is the server-supplied `analyticsId` (or an adopted `lf_v`
before signup completes). `persistence: 'memory'` here too: identity is always supplied
explicitly on load, so no device storage is needed anywhere in the product.

### Initialization is a no-op when unconfigured

If `VITE_POSTHOG_KEY` is absent (local dev, CI, any build that forgot it), `init()` returns without
loading the SDK and `track()` becomes a no-op. **No analytics call may ever throw into, block, or
alter a user-facing code path** (spec Edge Cases).

---

## 2. The `track()` chokepoint

Every send in both SPAs goes through exactly one function. This is the structural enforcement of
FR-004 — not a convention, a gate.

```ts
export function track<E extends EventName>(event: E, props?: AllowedProps<E>): void;
```

Behaviour:

1. Look up the allowlist for `event` (data-model.md §5).
2. Drop every key not on that list. Silently in production; **`console.error` + throw in dev/test**,
   so an unlisted property fails loudly during development and in the unit tests.
3. Assert no value matches a UUID pattern (`/[0-9a-f]{8}-[0-9a-f]{4}-/i`) — dev/test throw,
   production drop.
4. Fire-and-forget. Never awaited, never on a user-visible path.

An event name not in the canon is a **type error** — `EventName` is a union of string literals.

---

## 3. Events

### Marketing

| Event | Trigger | Properties |
|---|---|---|
| `landing.viewed` | once per page load | `route`, `referrer_host`, `device`, `utm_source?`, `utm_medium?`, `utm_campaign?` |
| `landing.section_viewed` | section enters viewport, once per visit | `section`: `hero\|voyage\|features\|cta` |
| `landing.cta_clicked` | primary/secondary CTA clicked | `cta`: `nav_signin\|nav_signup\|hero_primary\|hero_secondary\|footer_cta` |

`referrer_host` is the **host only** (`document.referrer` parsed, path and query discarded); empty
string for direct visits. `route` is a pattern, never a concrete URL.

### App

| Event | Trigger | Properties |
|---|---|---|
| `signup.started` | registration form opened | `method` |
| `signup.completed` | registration succeeded | `method` |
| `org.created` | organization created | `source` |
| `onboarding.step_viewed` | wizard step shown | `step`, `index` |
| `onboarding.step_completed` | wizard step completed | `step`, `index` |
| `onboarding.completed` | wizard finished | `steps_completed` |
| `onboarding.skipped` | wizard dismissed | `steps_completed` |
| `incident.created` | incident created | `source`, `is_demo` |
| `agent_action.approved` | human approves an agent action | `track`, `dry_run` |
| `invite.sent` | invitation(s) sent | `count` |

`is_demo` distinguishes feature 036's seeded first-run demo incident, so seeded activity can be
excluded from funnel analysis rather than inflating it.

---

## 4. Identity contract

### `GET /me` — extended response (the only backend change in this feature)

```jsonc
{
  "displayName": "Ada L.",
  "email": "ada@example.com",
  "analyticsId": "lf_9f2c41ab77e30d16"   // NEW — read-only, derived, never settable
}
```

- Derived as `'lf_' + createHmac('sha256', ANALYTICS_ID_SALT).update('user:' + userId)
  .digest('hex').slice(0, 16)`.
- **Read-only**: `PATCH /me` MUST reject or ignore `analyticsId`. There is nothing to store — it is
  recomputed per request.
- Omitted entirely when `ANALYTICS_ID_SALT` is unset (local dev). The client then stays anonymous.
- The salt MUST NOT appear in any response, log, or client bundle.

### Landing → app handoff

| Step | Behaviour |
|---|---|
| CTA click | `href` becomes `${APP_URL}?lf_v=${ephemeralVisitorId}` |
| App load | if `lf_v` matches `/^lfv_[0-9a-f]{32}$/`, adopt as distinct id; **then `history.replaceState` to strip it** |
| `signup.completed` | `posthog.identify(analyticsId)` — merges the anonymous person into the pseudonymous one |
| Later loads | `posthog.identify(analyticsId)` once per session |

A malformed or absent `lf_v` is ignored — never trusted, never echoed anywhere else.

---

## 5. Never-sent list (normative)

Raw user / organization / tenant / incident / artifact / invitation UUIDs · email addresses ·
display names · initials · organization names or slugs · incident titles, numbers, or descriptions ·
chat message content · agent output or reasoning · artifact names or contents · full URLs ·
query strings (other than the three allowlisted UTM keys) · IP addresses · anything typed by a user.

Verification (SC-003): `redact.spec.ts` asserts the allowlist rejects a representative sample of
each category above.

---

## 6. Verification checklist

| Requirement | Check |
|---|---|
| FR-004 / SC-003 | `redact.spec.ts` — unlisted keys dropped; UUID-shaped values rejected |
| FR-013 / SC-006 | Playwright: after a marketing visit, `document.cookie === ''`, `localStorage.length === 0`, `sessionStorage.length === 0` |
| FR-013 | Config assertion: `autocapture === false`, `disable_session_recording === true` |
| FR-002 | A marketing visit with no account produces `landing.viewed` |
| FR-003 | The `golden-path` funnel resolves all 7 steps across both surfaces |
| Edge case | With `VITE_POSTHOG_KEY` unset, every `track()` is a no-op and no request is made |
