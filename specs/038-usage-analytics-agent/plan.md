# Implementation Plan: Usage Analytics & Automated Drop-off Triage

**Branch**: `038-usage-analytics-agent` | **Date**: 2026-07-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/038-usage-analytics-agent/spec.md`

## Summary

Give Landfall product-usage visibility it has never had, and close the loop on it automatically.
Three thin slices, in priority order:

1. **In-app funnel instrumentation (US1)** — `apps/web` emits a small, enumerated set of product
   events for the golden journeys (signup, org creation, onboarding steps, incident creation,
   agent-action approval, invite sent), identified by a **non-reversible salted-hash pseudonym**
   minted server-side and handed to the SPA on the existing `GET /me`. No raw UUID, email, org
   name, or incident content ever leaves the browser.
2. **Landing-page funnel instrumentation (US2)** — `apps/marketing` emits page/section/CTA events
   under a **strictly cookieless** configuration (nothing written to the visitor's device, no
   autocapture, no session replay, no IP, EU region). A random per-visit id is handed to the app on
   CTA click and merged into the pseudonym at signup, so landing-page-visit → first-agent-action is
   **one continuous funnel** rather than two datasets.
3. **The watcher (US3)** — a **daily scheduled GitHub Actions workflow** runs a **deterministic**
   detector (no model call anywhere in the path) over funnel counts read from PostHog's Query API,
   and files **one** labelled GitHub issue per distinct regression, with the evidence inline.

Nearly all the "product" of this feature is bought, not built: **PostHog Cloud (EU, free tier)**
provides collection, storage, and the funnel UI a product owner actually looks at — no bespoke
analytics screen is built in `apps/web`. What we build is only the parts that are ours: the event
canon, the redaction chokepoint, the pseudonymization, and the detection rules.

Two things are deliberately *not* here: this touches nothing in `libs/observability` (operational
telemetry is a different concern with a different tool), and no tenant data, tenant schema, or
tenant-facing surface changes at all. The single `core-api` change is one derived, read-only field
on an endpoint that already exists.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm 10 + Nx monorepo)
**Primary Dependencies**: `posthog-js` (new, MIT — the only new runtime dependency, added to the two
Vite SPAs); PostHog Cloud EU (SaaS, free tier); Node 22 built-in `fetch` and the `gh` CLI on the
Actions runner (no `@octokit/*`, no PostHog Node SDK — research.md Decision 12). Existing: React 18
+ Vite (both SPAs), NestJS 11 (`core-api`, one existing controller extended), Jest, GitHub Actions.
**Storage**: **None new.** No Prisma migration, no table, no event type, no projection. Funnel data
lives in PostHog. The watcher's only durable state is GitHub's own issue list (research.md
Decisions 4 and 8). One new SSM SecureString parameter (`ANALYTICS_ID_SALT`) via 035's existing
secrets module.
**Testing**: Jest unit tests for the pure lib (`libs/product-analytics`) covering thresholds,
detection verdicts, fingerprinting, issue rendering, and redaction — the fixture-backed
`FunnelDataSource` fake means **zero network calls in CI**. Jest tests in `apps/web` for the
redaction chokepoint and the `lf_v` handoff. One Playwright assertion that a marketing visit writes
no cookie or storage entry (SC-006).
**Target Platform**: Two static SPAs on S3+CloudFront (035); `core-api` on the single EC2 instance;
the watcher on a GitHub-hosted `ubuntu-latest` runner.
**Project Type**: Web application — React SPAs + NestJS backend in one monorepo, plus one
operator-internal scheduled job.
**Performance Goals**: Analytics must never block a user action — all sends are fire-and-forget and
a collector failure or ad-blocker is a no-op for the user (spec Edge Cases). The watcher completes
well inside a 5-minute runner budget.
**Constraints**: **$0 new recurring spend** (FR-011/SC-005) — PostHog free tier plus ~30–60
GitHub Actions minutes/month inside the free 2,000. No raw identifier or tenant-identifying data in
any event (FR-004/SC-003). Nothing written to any visitor's device (FR-013/SC-006). Deterministic
detection (FR-014/SC-007). Propose-only — no code, config, or product behaviour changed by the
watcher (FR-008).
**Scale/Scope**: Well under PostHog's 1M events/month free allowance at any plausible near-term
traffic. Roughly 12 event types, 1 funnel definition, 6 step transitions evaluated daily.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — verdict unchanged.*

- **I. Buy/Adopt Over Build — Core-Only**: **PASS**, and this is the principle doing the most work
  here. Collection, storage, person-merging, retention, and the funnel UI are all delegated to
  PostHog; the spec's Clarifications explicitly rule out building an in-app analytics screen.
  research.md Decision 1 records the evaluation (PostHog EU vs PostHog US vs self-hosted vs
  Plausible/Umami vs reusing `libs/observability`) and why each alternative was rejected. Decision
  12 records why no further SDK is added. What remains built is only Landfall-specific: which
  events matter, what must never be sent, how a person is pseudonymized, and what counts as a
  regression.
- **II. Security & Multi-Tenant Isolation First**: **PASS**. FR-004 is enforced structurally, not
  by convention: every send passes through one `track()` chokepoint that **allowlists** property
  keys, so a new property is dropped unless explicitly permitted. Person identity is a salted,
  non-reversible HMAC computed server-side — the salt never reaches a browser, so PostHog cannot
  map a pseudonym back to an account. Funnels are **globally aggregated only** (FR-012); there is
  no per-tenant view and therefore no cross-tenant read path to get wrong. Credential placement is
  least-privilege by design (research.md Decision 7): the GitHub write credential is the workflow's
  auto-minted job-scoped `GITHUB_TOKEN`, the PostHog read key is an Actions secret, and
  **`core-api` is deliberately given neither** — a decisive reason the watcher does not live inside
  the product (Decision 2).
- **III. Built for Scale & Statelessness From Day One**: **PASS**. Nothing stateful is added.
  Browser sends are fire-and-forget and never on a correctness path. The watcher is stateless by
  construction (Decision 4) — correct on its first run, immune to missed runs, and safe to run
  twice concurrently (worst case: an issue is filed once, because the duplicate check is a read of
  GitHub's own list).
- **IV. Event-Sourced Truth & Immutable Auditability**: **PASS / N/A by design**. Analytics events
  are a lossy, best-effort observational side-channel and are explicitly **not** a source of truth —
  the incident timeline remains authoritative and is untouched. The one place provenance genuinely
  matters is the automated issue, and FR-015 requires each one to carry the metric, both windows,
  the magnitude, and the sample sizes so a human can verify the claim without re-deriving it. There
  is no unsourced assertion because there is no model in the path (FR-014).
- **V. Human-in-the-Loop for State-Changing Actions**: **PASS**. The watcher's only external effect
  is opening an issue for a human to read. It changes no code, config, infrastructure, or product
  behaviour (FR-008), and never auto-closes an issue on a single recovered check (US3 AS3).
  research.md Decision 9 goes further: filed issues deliberately **do not** carry the entry label
  that this repo's autonomous build pipeline consumes, so a statistical artifact cannot cause code
  to be written and merged without a human — that opt-in is left to the operator.
- **VI. Monorepo & Framework Discipline (NestJS)**: **PARTIAL — one justified deviation.** All code
  lives in the monorepo, and all the *logic* lives in a normal library (`libs/product-analytics`)
  tested like every other lib. But the recurring check runs as a scheduled **GitHub Actions
  workflow** rather than a NestJS `@Cron` inside `core-api`, which is the established in-repo
  pattern (`SloEvaluatorService`, feature 032). See **Complexity Tracking** below.
- **VII. Spec-Driven, Test-Backed Delivery**: **PASS**. specify → clarify → plan → tasks → analyze
  → implement. Every threshold is a number, and every requirement has a testable criterion.
  Crucially, FR-014/SC-007 make the detector **deterministic**, so its unit tests *are* the
  regression suite this principle asks for — fixture in, verdict out, no flake, no network.

**Result: PASS with one documented deviation** (Principle VI, scheduling location), justified below.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| **Principle VI** — the recurring check runs in a GitHub Actions workflow, not as a NestJS `@Cron` inside `core-api` (the existing pattern: `SloEvaluatorService`, feature 032) | The job's only output is *a GitHub issue in this repository*. Running it inside Actions gives it an auto-minted, job-scoped `GITHUB_TOKEN` with `issues: write` — no PAT, nothing stored, nothing to rotate. It also keeps running when 035's AWS Budget Action stops the EC2 instance, which is exactly when a monitoring check must not go dark. | The in-`core-api` alternative would require storing a **long-lived GitHub write credential inside a multi-tenant, internet-facing service that holds customer incident data**, granting it the ability to write to Landfall's own source repository. That is a real privilege escalation against Principle II for no benefit. **The deviation is mitigated, not waived**: all thresholds, detection, fingerprinting, and issue rendering live in `libs/product-analytics`, a normal Jest-tested monorepo library; the workflow contributes only a cron trigger and ~30 lines of glue. The `@Cron` precedent remains correct for anything running *inside* the product *for tenants* — this runs *outside* it *for the operator*. (research.md Decision 2) |
| **Deliberate duplication** of event-name constants across `libs/product-analytics` and the two SPAs' local analytics modules | Neither Vite SPA imports any `@landfall/*` workspace package today. Introducing workspace-lib resolution into the Vite builds would touch the 035 static-site deploy path — real build risk, no feature value. | Making the lib browser-importable drags Node-only detection code toward the browser bundle and risks the deploy path. Drift is made un-mergeable instead: one Jest test reads all three files from disk and asserts the event-name sets are identical. This follows the precedent already set (and commented) in `apps/web/src/widgets/types.ts`. (research.md Decision 10) |

## Decisions needing human review

Everything in this plan was decided by an agent. These four change the security or legal posture
and should be read before implementation starts:

1. **Consent posture (research.md Decision 6)** — no consent banner; strict data minimization
   instead (nothing stored on any device, no autocapture, no session replay, no IP, EU region).
   **This is a legal judgement made by an agent, not by counsel.** A DPA with PostHog and a privacy-
   notice update are operator obligations outside this repo and are listed as launch blockers.
2. **The client-side PostHog key is public** (research.md Decision 7) — it ships in both SPA
   bundles and is readable by anyone viewing source. It is a write-only ingestion key (cannot read,
   query, or administer), so the whole abuse surface is quota-burning junk events. Accepted;
   mitigated by enabling PostHog's authorized-domains allowlist (a console setting, in quickstart).
3. **Scheduling outside NestJS** (Complexity Tracking row 1) — the one constitutional deviation.
4. **Filed issues stay out of the autonomous build pipeline** (research.md Decision 9) — the entry
   label is deliberately withheld so a statistical artifact cannot trigger an autonomous build.

## Project Structure

### Documentation (this feature)

```text
specs/038-usage-analytics-agent/
├── spec.md              # Input (clarified 2026-07-31)
├── plan.md              # This file
├── research.md          # Phase 0 — 12 decisions incl. thresholds, scheduling, privacy, keys
├── data-model.md        # Phase 1 — event canon, funnel definition, verdicts, redaction rules
├── quickstart.md        # Phase 1 — PostHog + GitHub setup, local verification, launch blockers
├── contracts/
│   ├── analytics-events.md    # The event contract: names, properties, allowlist, identity
│   └── watcher-issue.md       # Query contract + the automated-issue body contract + fingerprint
├── checklists/
│   └── requirements.md  # Spec quality checklist (all pass)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/product-analytics/                   # NEW — pure, framework-free, Node-only (mirrors libs/oncall)
├── src/
│   ├── events.ts                         # Canonical event names + typed property shapes
│   ├── funnels.ts                        # GOLDEN_PATH definition: ordered steps + step transitions
│   ├── redact.ts                         # Property allowlist + route-pattern normalization
│   ├── thresholds.ts                     # DEFAULT_THRESHOLDS + env override parsing (research Decision 3)
│   ├── windows.ts                        # computeWindows(today) → W1 / W2 / BASELINE (UTC, complete days)
│   ├── ztest.ts                          # One-sided two-proportion z (pure arithmetic, no dependency)
│   ├── detect.ts                         # detectStep(counts, thresholds) → Verdict; detectAll(...)
│   ├── fingerprint.ts                    # fingerprint(funnelId, from, to) + marker parse/render
│   ├── issue.ts                          # renderIssueTitle/Body — deterministic template (FR-015)
│   ├── ports.ts                          # FunnelDataSource + IssueTracker ports (test seams)
│   ├── posthog-source.ts                 # FunnelDataSource impl — HogQL over the Query API
│   ├── gh-issue-tracker.ts               # IssueTracker impl — `gh` CLI (list open/closed, create)
│   ├── watch.ts                          # runWatch(deps) — the orchestration, fully injectable
│   └── index.ts
├── scripts/
│   └── watch.ts                          # Thin CLI entrypoint (mirrors libs/observability/scripts/)
├── test/                                 # Jest unit gate tests + fixtures (NO network)
│   ├── fixtures/                         # Canned funnel counts: ok / regressed / low-volume / outage
│   ├── thresholds.spec.ts  windows.spec.ts  ztest.spec.ts  detect.spec.ts
│   ├── fingerprint.spec.ts  issue.spec.ts  redact.spec.ts  watch.spec.ts
│   └── event-names.spec.ts               # Drift guard across the three event-name copies
├── project.json  package.json  jest.config.ts  tsconfig*.json

apps/marketing/src/analytics/             # NEW — small, self-contained (cookieless config)
├── events.ts                             # Event-name constants (mirrored; drift-tested)
└── client.ts                             # init() + track() chokepoint + ephemeral lf_v + CTA decoration

apps/web/src/analytics/                   # NEW — small, self-contained
├── events.ts                             # Event-name constants (mirrored; drift-tested)
├── client.ts                             # init() + track() chokepoint + lf_v adoption/strip + identify()
└── useAnalytics.ts                       # Hook: resolves analyticsId from useCurrentUser, identifies once

apps/web/src/                             # EXTEND — call sites only (one track() call each)
├── onboarding/CreateOrg.tsx              #   org.created
├── pages/OnboardingFlow.tsx              #   onboarding.step_viewed / step_completed / completed / skipped
├── members/Invitations.tsx               #   invite.sent
├── features/warroom/…                    #   agent_action.approved
├── incidents/…                           #   incident.created
└── app/useCurrentUser.ts                 #   reads the new analyticsId field (no behaviour change)

apps/marketing/src/App.tsx                # EXTEND — landing.viewed / section_viewed / cta_clicked + CTA decoration
apps/marketing/playwright.config.ts       # NEW — mirrors apps/web's; marketing has no e2e setup today
apps/marketing/test/e2e/analytics-cookieless.spec.ts   # NEW — SC-006: zero cookies, zero storage after a visit

apps/core-api/src/onboarding/             # EXTEND — the ONLY backend change in this feature
├── me.service.ts                         #   derive analyticsId = lf_<HMAC(salt,'user:'+userId)[0..16]>
└── me.controller.ts                      #   expose it read-only on GET /me (never settable via PATCH)

libs/config/src/config.schema.ts          # EXTEND — optional ANALYTICS_ID_SALT

.github/workflows/analytics-watch.yml     # NEW — cron '0 6 * * *', permissions {issues: write, contents: read}

deploy/aws/envs/{dev,prod}/               # EXTEND — ANALYTICS_ID_SALT into the secrets map;
│                                         #   posthog_project_key / posthog_host as NON-sensitive vars+outputs
deploy/aws/README.md                      # EXTEND — VITE_POSTHOG_KEY/HOST in the static-site build step
```

**Structure Decision**: Web-application layout, matching every prior feature. All decision logic
goes into one new framework-free library (`libs/product-analytics`) so it is unit-testable in
isolation exactly like `libs/oncall` and `libs/scribe`; the browser side is two deliberately small,
self-contained modules inside the SPAs (research.md Decision 10 explains why they do not import the
lib); and the backend footprint is one derived field on an endpoint that already exists. **No new
deployable service, no database change, no new event type, no tenant-facing surface.**

## Implementation Phasing

The three user stories are independently shippable and map cleanly onto slices:

| Slice | Story | Ships | Independently verifiable by |
|---|---|---|---|
| **A — Foundation** | — | `libs/product-analytics` event canon + redaction + `analyticsId` on `GET /me` + salt plumbing | Unit tests; `GET /me` returns a stable `lf_…` value and no raw id |
| **B — In-app funnel** | US1 (P1) | `apps/web` instrumentation, PostHog project + saved funnel | Run each journey (one abandoned); the PostHog funnel shows the drop-off |
| **C — Landing funnel** | US2 (P1) | `apps/marketing` instrumentation, cookieless config, `lf_v` handoff | A non-converting visit appears as a landing-stage drop-off; devtools shows zero cookies/storage |
| **D — Watcher** | US3 (P2) | Detection lib + workflow + issue filing | Feed the fixture with a seeded regression → exactly one issue, correct evidence, no second issue on re-run |

Slice A blocks B/C/D. B and C are parallelizable. D depends on the funnel from B+C existing in
PostHog but its *logic* is testable against fixtures from day one.
