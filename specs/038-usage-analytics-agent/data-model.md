# Data Model: Usage Analytics & Automated Drop-off Triage (038)

**Feature**: `038-usage-analytics-agent` | **Date**: 2026-07-31 | **Plan**: [plan.md](./plan.md)

**No database schema changes.** No Prisma model, no migration, no new incident event type, no
projection. Everything below is either an in-flight message shape (analytics events), a compile-time
constant (funnel + thresholds), or an in-memory value (verdicts). The only durable state this
feature owns is **GitHub's own issue list**.

---

## 1. Usage/Engagement Event

The unit of collection. Emitted from the browser, one per tracked step.

| Field | Type | Notes |
|---|---|---|
| `event` | `string` | One of the canonical names in §2. Never free-form. |
| `distinct_id` | `string` | A **Pseudonymous Actor Reference** (§4). Never a raw id. |
| `properties` | `Record<string, string \| number \| boolean>` | **Allowlisted per event** (§5). Anything not on the list is dropped before send. |
| `timestamp` | ISO-8601 | Set by the SDK. |

**Invariants** (enforced by the single `track()` chokepoint, tested in `redact.spec.ts`):

- No property value may be a UUID (regex-rejected in the chokepoint's dev-mode assertion).
- No property may be an email address, display name, initials, org name, org slug, incident title,
  incident number, chat content, artifact name, or agent output.
- `$ip`, `$current_url`, `$referrer`, `$initial_referrer`, `$initial_current_url` are on the SDK
  `property_denylist` and never sent.
- Paths are sent as **route patterns**, never concrete URLs: `/incidents/:id`, not
  `/incidents/8f3c…`.

---

## 2. Canonical event names

Thirteen events, deliberately few. Duplicated in three files and guarded by `event-names.spec.ts`
(plan.md Complexity Tracking). `libs/product-analytics/src/events.ts` is the authority.

### Marketing site (`apps/marketing`) — anonymous

| Event | Emitted when |
|---|---|
| `landing.viewed` | The landing page loads (once per visit). |
| `landing.section_viewed` | A major section scrolls into view (once per section per visit). |
| `landing.cta_clicked` | A primary/secondary call-to-action is clicked. |

### App (`apps/web`)

| Event | Emitted when |
|---|---|
| `signup.started` | The registration form is opened. |
| `signup.completed` | Registration succeeds — **the identity-merge point** (§4). |
| `org.created` | An organization is created. |
| `onboarding.step_viewed` | An onboarding wizard step is shown. |
| `onboarding.step_completed` | An onboarding wizard step is completed. |
| `onboarding.completed` | The wizard is finished. |
| `onboarding.skipped` | The wizard is dismissed/skipped. |
| `incident.created` | An incident is created. |
| `agent_action.approved` | A human approves an agent-proposed action. |
| `invite.sent` | A team invitation is sent. |

---

## 3. Funnel Definition

One funnel, `golden-path`, spanning both surfaces (FR-003). Ordered steps:

| # | Step id | Surface |
|---|---|---|
| 1 | `landing.viewed` | marketing |
| 2 | `landing.cta_clicked` | marketing |
| 3 | `signup.completed` | app |
| 4 | `org.created` | app |
| 5 | `onboarding.completed` | app |
| 6 | `incident.created` | app |
| 7 | `agent_action.approved` | app |

This yields **6 step transitions**, each independently evaluated by the watcher:

`1→2`, `2→3`, `3→4`, `4→5`, `5→6`, `6→7`

**Conversion window**: a person counts as converting `stepFrom → stepTo` if they emit `stepTo`
within **72 hours** of their first `stepFrom` in the measurement window (research.md Decision 11).

**Definition changes reset a baseline.** If a step is renamed, added, or removed, the affected
transition re-enters `insufficient-data` until it accumulates volume again — a definition change can
never itself be reported as a regression (spec Edge Cases).

---

## 4. Pseudonymous Actor Reference

Two forms, joined once.

| Form | Shape | Where produced | Lifetime |
|---|---|---|---|
| **Pseudonym** (signed-in) | `lf_` + first 16 hex chars of `HMAC-SHA256(ANALYTICS_ID_SALT, "user:" + userId)` | **`core-api`**, exposed read-only as `analyticsId` on `GET /me` | Stable for the life of the account (and of the salt) |
| **Ephemeral visitor id** (anonymous) | `lfv_` + 32 random hex chars from `crypto.getRandomValues` | Browser, marketing site | **In memory only, one visit.** Never written to cookies, localStorage, or sessionStorage |

**The join (US2 AS2 / FR-003)**:

1. Marketing page load → generate `lfv_…`, `identify(lfv_…)`, emit `landing.viewed`.
2. CTA click → emit `landing.cta_clicked`; navigate to `APP_URL?lf_v=<lfv_…>`.
3. App first load → if `lf_v` present, adopt it as the distinct id, then **strip the parameter from
   the URL** via `history.replaceState` (so it never persists into history, bookmarks, or referrers).
4. On `signup.completed` → call `identify(analyticsId)` while the distinct id is still `lfv_…`,
   which merges the anonymous pre-signup person into the pseudonymous one.
5. Every later app load → `identify(analyticsId)` from `GET /me`.

**Properties**: irreversible without the salt (which never leaves the server); collision
probability ≈ 2.7 × 10⁻¹⁰ at 10⁵ users; **rotating the salt re-pseudonymizes everyone and severs
funnel continuity** — treat as a permanent per-environment value.

---

## 5. Property allowlist

The chokepoint drops any key not listed for that event.

| Event | Allowed properties |
|---|---|
| `landing.viewed` | `route` (pattern), `referrer_host` (host only), `device` (`mobile\|tablet\|desktop`), `utm_source`, `utm_medium`, `utm_campaign` |
| `landing.section_viewed` | `section` (enum: `hero\|voyage\|features\|cta`) |
| `landing.cta_clicked` | `cta` (enum: `nav_signin\|nav_signup\|hero_primary\|hero_secondary\|footer_cta`) |
| `signup.started` / `signup.completed` | `method` (`password\|magic_link\|oauth`) |
| `org.created` | `source` (`onboarding\|manual`) |
| `onboarding.step_viewed` / `step_completed` | `step` (enum of wizard step ids), `index` (number) |
| `onboarding.completed` / `skipped` | `steps_completed` (number) |
| `incident.created` | `source` (`manual\|trigger\|demo`), `is_demo` (boolean) |
| `agent_action.approved` | `track` (`fast-stabilization\|production-mitigation\|other`), `dry_run` (boolean) |
| `invite.sent` | `count` (number) |

Note what is absent everywhere: no id, no name, no title, no free text.

---

## 6. Threshold configuration

Compile-time defaults in `thresholds.ts`, overridable by environment variables in the operator's local loop environment (research.md Decision 3).

| Key | Default | Env override |
|---|---|---|
| `windowDays` | `7` | `LF_ANALYTICS_WINDOW_DAYS` |
| `sustainedWindows` | `2` | `LF_ANALYTICS_SUSTAINED_WINDOWS` |
| `baselineDays` | `28` | `LF_ANALYTICS_BASELINE_DAYS` |
| `minWindowEntries` | `200` | `LF_ANALYTICS_MIN_WINDOW_ENTRIES` |
| `minBaselineEntries` | `800` | `LF_ANALYTICS_MIN_BASELINE_ENTRIES` |
| `minBaselineConversions` | `20` | `LF_ANALYTICS_MIN_BASELINE_CONVERSIONS` |
| `volumeAnomalyFloor` | `0.50` | `LF_ANALYTICS_VOLUME_FLOOR` |
| `relativeDropMax` | `0.70` (≥30% relative drop) | `LF_ANALYTICS_RELATIVE_DROP` |
| `absoluteDropMin` | `0.05` (5 pp) | `LF_ANALYTICS_ABSOLUTE_DROP` |
| `minZ` | `2.33` (p < 0.01, one-sided) | `LF_ANALYTICS_MIN_Z` |
| `conversionWindowHours` | `72` | `LF_ANALYTICS_CONVERSION_HOURS` |
| `reFileCooldownDays` | `14` | `LF_ANALYTICS_COOLDOWN_DAYS` |

---

## 7. Measurement windows

Computed from `T` = today 00:00 UTC. Only **complete** UTC days are ever included, so re-running on
the same day gives identical windows (SC-007).

| Window | Range |
|---|---|
| `W1` | `[T−7, T−1]` |
| `W2` | `[T−14, T−8]` |
| `BASELINE` | `[T−42, T−15]` |

`BASELINE` overlaps neither window, so a sustained regression cannot contaminate its own baseline.

---

## 8. Step Counts (the read shape)

What `FunnelDataSource` returns per transition per window:

| Field | Type |
|---|---|
| `transition` | `{ funnelId, from, to }` |
| `window` | `{ label: 'W1'\|'W2'\|'BASELINE', startUtc, endUtc }` |
| `entries` | `number` — distinct persons who performed `from` in the window |
| `conversions` | `number` — of those, how many performed `to` within `conversionWindowHours` |

`rate = conversions / entries` (0 when `entries === 0`).

---

## 9. Drop-off Detection (Verdict)

Produced per transition by the pure `detectStep()`.

| Field | Type |
|---|---|
| `transition` | `{ funnelId, from, to }` |
| `verdict` | `'ok' \| 'insufficient-data' \| 'volume-anomaly' \| 'regression'` |
| `perWindow` | `Array<{ label, entries, conversions, rate, gatesPassed, failedGate? }>` |
| `baseline` | `{ entries, conversions, rate }` |
| `relativeDrop` / `absoluteDrop` | `number` — worst across the evaluated windows |
| `z` | `number` |
| `fingerprint` | `string` — `${funnelId}:${from}>${to}` |

**Escalation rule**: an issue is filed **only** when `verdict === 'regression'`, which requires
every gate (G1–G6, research.md Decision 3) to pass **independently in both `W1` and `W2`**.
`insufficient-data` and `volume-anomaly` are logged and never escalate (FR-010).

**State transitions**: none persisted. Each run recomputes from scratch (research.md Decision 4).

---

## 10. Automated Issue Record

Not a row in any database — it *is* the GitHub issue.

| Aspect | Value |
|---|---|
| Identity | The marker `<!-- lf-analytics-regression: {fingerprint} -->` embedded in the issue body |
| Labels | `analytics-regression`, `automated` — deliberately **not** the delivery pipeline's entry label (research.md Decision 9) |
| Title | `Funnel regression: {from} → {to} (−{relativeDrop}%)` |
| Body | Deterministic template: affected transition, both windows with entries/conversions/rate, the baseline, relative and absolute drop, the z value, every threshold applied, and a rule-derived suggested next step — enough to verify without re-deriving (FR-015) |
| Lifecycle | Created by the watcher; **never edited, commented on, or closed by it** (FR-008, US3 AS3). Humans own everything after creation. |

**Duplicate suppression** (FR-009): before filing, list open issues labelled
`analytics-regression` and exact-match the marker. Open match → skip. Closed match within
`reFileCooldownDays` → skip. Otherwise file.

---

## 11. Configuration & credentials

| Name | Type | Location | Secret? |
|---|---|---|---|
| `ANALYTICS_ID_SALT` | 32-byte random | SSM SecureString `/landfall/{env}/ANALYTICS_ID_SALT` → `core-api` | **Yes** |
| `VITE_POSTHOG_KEY` | `phc_…` project key | Build-time env for both SPAs; non-sensitive Terraform var/output | **No — public by design** |
| `VITE_POSTHOG_HOST` | `https://eu.i.posthog.com` | Same | No |
| `POSTHOG_READ_API_KEY` | personal key, `query:read` scope | The operator's local environment | **Yes** |
| `POSTHOG_PROJECT_ID` | numeric | The operator's local environment | No |
| *(GitHub auth)* | none provisioned | The operator's already-authenticated `gh` CLI | Managed by `gh` on the operator's machine |
