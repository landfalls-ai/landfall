---
description: "Dependency-ordered task list for 038-usage-analytics-agent"
---

# Tasks: Usage Analytics & Automated Drop-off Triage

**Input**: Design documents from `/specs/038-usage-analytics-agent/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Test tasks ARE included. Constitution Principle VII requires test-backed delivery, and
FR-014/SC-007 make the detector deterministic specifically so that its unit tests double as the
regression suite (deterministic scenarios as evals).

**Organization**: Grouped by user story. Phases 1–2 are shared; Phases 3–5 map 1:1 onto US1/US2/US3
and correspond to slices B/C/D in plan.md's phasing table.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1 / US2 / US3
- **[OPS]**: An operator action outside the codebase (account/console/secret setup), not code

## Path Conventions

Monorepo: `libs/<name>/src`, `apps/<name>/src`, `deploy/aws/…`. **No `.github/workflows` change** — the watcher is an operator-run local Claude Code loop (research.md Decision 2).
All paths below are repo-relative and exact.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffolding and third-party accounts. Nothing here depends on anything else.

- [X] T001 Create the `libs/product-analytics` library scaffold — `libs/product-analytics/project.json` (name `product-analytics`, `lint`/`typecheck`/`test` targets copied from `libs/oncall/project.json`, plus a `watch` target running `pnpm exec ts-node libs/product-analytics/scripts/watch.ts`), `libs/product-analytics/package.json` (name `@landfall/product-analytics`, private, no runtime deps), `libs/product-analytics/tsconfig.json`, `tsconfig.lib.json`, `tsconfig.spec.json`, and `jest.config.ts` — all mirroring `libs/oncall`
- [X] T002 [P] Add `posthog-js` to the `dependencies` of `apps/web/package.json` and `apps/marketing/package.json`, then run `pnpm install` and commit the lockfile change
- [X] T003 [P] [OPS] Create the PostHog Cloud **EU** account and one project; record the project API key (`phc_…`), the numeric project id, and a `query:read`-scoped personal API key — per quickstart.md §1
      - **COMPLETED 2026-07-31, with one deviation from the task text: the project is US Cloud, not EU.** Project `536427` ("Default project"), token `phc_x8Rc…` (public write-only ingestion key), host `https://us.i.posthog.com`. The operator's existing account was US and they elected to use it rather than stand up an EU project. That is a recorded, reversible deviation — see research.md Decision 1's superseded note — and it puts a GDPR Chapter V transfer assessment back in scope as a fourth hard launch blocker under FR-016(d). Key wired into `deploy/aws/envs/dev/terraform.tfvars` (gitignored) and **deployed to the live dev web app**: verified present in the bundle served from `https://dev.landfalls.ai`, and the SDK confirmed initialising against project 536427 (`us-assets.i.posthog.com/array/phc_…/config.js` → 200).
- [ ] T004 [P] [OPS] Enable PostHog's **authorized-domains allowlist** for `landfalls.ai`, `app.landfalls.ai`, `dev.landfalls.ai` — the only mitigation for the inherently-public client key (research.md Decision 7)
- [ ] T005 [P] [OPS] Create the `analytics-regression` and `automated` GitHub labels, set the `POSTHOG_READ_API_KEY` repository secret and the `POSTHOG_PROJECT_ID` repository variable — commands in quickstart.md §1. **STALE per research.md Decision 2/7 (fixed in quickstart.md §"GitHub" during the 2026-07-31 implementation pass): `POSTHOG_READ_API_KEY`/`POSTHOG_PROJECT_ID` are NOT a repo secret/variable — export them in your own local shell/`.env` instead. Only the two `gh label create` commands are a real repo action.**

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The event canon, the redaction gate, the threshold/window math, and the server-side
pseudonym. **No user story can start until this phase is complete** — US1 and US2 both emit events
through the canon and the chokepoint, and US3 detects over the windows and thresholds.

**⚠️ CRITICAL**: This is plan.md Slice A.

- [X] T006 Define the canonical event names and typed property shapes in `libs/product-analytics/src/events.ts` — all 13 events from data-model.md §2 as a string-literal union `EventName`, plus a per-event `AllowedProps<E>` map derived from the allowlist in data-model.md §5
- [X] T007 [P] Define the `golden-path` funnel in `libs/product-analytics/src/funnels.ts` — the 7 ordered steps and the 6 derived `StepTransition`s from data-model.md §3
- [X] T008 [P] Implement the property allowlist and route-pattern normalization in `libs/product-analytics/src/redact.ts` — `redactProps(event, props)` drops unlisted keys, rejects UUID-shaped values, and `normalizeRoute(path)` maps concrete paths to patterns (`/incidents/:id`)
- [X] T009 [P] Implement `DEFAULT_THRESHOLDS` and env-override parsing in `libs/product-analytics/src/thresholds.ts` — every key and default from data-model.md §6, with each `LF_ANALYTICS_*` override validated and out-of-range values rejected loudly rather than silently coerced
- [X] T010 [P] Implement `computeWindows(now)` in `libs/product-analytics/src/windows.ts` — returns `W1`, `W2`, `BASELINE` as UTC complete-day ranges per data-model.md §7; the current partial day is never included
- [X] T011 [P] Write `libs/product-analytics/test/redact.spec.ts` — asserts unlisted keys are dropped, UUID-shaped values rejected, and that a representative sample of every category in contracts/analytics-events.md §5 (email, display name, org name, incident title, chat content, full URL) is refused (**SC-003**)
- [X] T012 [P] Write `libs/product-analytics/test/thresholds.spec.ts` and `libs/product-analytics/test/windows.spec.ts` — defaults match data-model.md §6 exactly; env overrides parse; `BASELINE` overlaps neither window; windows are stable when `now` moves within the same UTC day (**SC-007**)
- [X] T013 Add the optional `ANALYTICS_ID_SALT` string to the schema in `libs/config/src/config.schema.ts` — optional, so `core-api` boots normally without it
- [X] T014 Derive `analyticsId` in `apps/core-api/src/onboarding/me.service.ts` — `'lf_' + createHmac('sha256', salt).update('user:' + userId).digest('hex').slice(0, 16)`; return `undefined` when the salt is unset; never log the salt (contracts/analytics-events.md §4)
- [X] T015 Expose `analyticsId` read-only on `GET /me` in `apps/core-api/src/onboarding/me.controller.ts`, and ensure `PATCH /me` ignores/rejects it — it is derived per request and never stored
- [X] T016 [P] Write `apps/core-api/test/…/me-analytics-id.spec.ts` — same user yields a stable id across calls, different users differ, no raw user id appears anywhere in the response, and the field is absent when the salt is unset
- [X] T017 [P] Add `ANALYTICS_ID_SALT` to the `secrets` map in `deploy/aws/envs/dev/main.tf` and `deploy/aws/envs/prod/main.tf` (plus the `terraform.tfvars.example` files), so 035's existing secrets module writes it to `/landfall/{env}/ANALYTICS_ID_SALT` — no new module, no new IAM

**Checkpoint**: The canon, the redaction gate, the math, and the pseudonym exist and are tested.
US1, US2, and US3 can now proceed in parallel.

---

## Phase 3: User Story 1 — In-app usage and drop-off visibility (Priority: P1) 🎯 MVP

**Goal**: `apps/web` emits the app half of the golden path, identified by the server-supplied
pseudonym, so per-step conversion and drop-off are visible in PostHog.

**Independent Test**: Run each golden journey once, plus one that is abandoned partway; the
`golden-path` funnel in PostHog shows per-step conversion with a visible drop at the abandoned step.

### Tests for User Story 1

- [X] T018 [P] [US1] Write `apps/web/src/analytics/client.test.ts` — `track()` drops unlisted properties, throws in dev/test on a UUID-shaped value, and is a complete no-op (no SDK load, no network) when `VITE_POSTHOG_KEY` is unset
- [X] T019 [P] [US1] Write `apps/web/src/analytics/useAnalytics.test.ts` — `identify(analyticsId)` is called exactly once per session when `useCurrentUser` resolves, and is never called with a raw id or when `analyticsId` is absent

### Implementation for User Story 1

- [X] T020 [P] [US1] Create `apps/web/src/analytics/events.ts` — the app-side event-name constants, mirroring `libs/product-analytics/src/events.ts` (drift-guarded by T058)
- [X] T021 [US1] Create `apps/web/src/analytics/client.ts` — `initAnalytics()` with the exact cookieless config from contracts/analytics-events.md §1 (`persistence: 'memory'`, `autocapture: false`, `capture_pageview: false`, `disable_session_recording: true`, `person_profiles: 'identified_only'`, the `property_denylist`), plus the single `track()` chokepoint applying the allowlist
- [X] T022 [US1] Create `apps/web/src/analytics/useAnalytics.ts` — reads `analyticsId` from `useCurrentUser` (via `apps/web/src/app/useCurrentUser.ts` and the `getMe` typing in `apps/web/src/api/`) and calls `identify()` once per session
- [X] T023 [US1] Call `initAnalytics()` once at app startup in `apps/web/src/main.tsx`, before the router mounts
- [X] T024 [P] [US1] Emit `org.created` in `apps/web/src/onboarding/CreateOrg.tsx` on successful creation
- [X] T025 [P] [US1] Emit `onboarding.step_viewed`, `onboarding.step_completed`, `onboarding.completed`, and `onboarding.skipped` in `apps/web/src/pages/OnboardingFlow.tsx`
- [X] T026 [P] [US1] Emit `invite.sent` in `apps/web/src/members/Invitations.tsx` with the `count` property
- [X] T027 [P] [US1] Emit `incident.created` (with `source` and `is_demo`, so feature 036's seeded demo incident can be excluded from analysis) at the incident-creation call site under `apps/web/src/incidents/`
- [X] T028 [P] [US1] Emit `agent_action.approved` (with `track` and `dry_run`) at the approval call site under `apps/web/src/features/warroom/`
- [X] T029 [P] [US1] Emit `signup.started` and `signup.completed` (with `method`) at the registration call sites in `apps/web/src/` — the merge point for US2's handoff
- [ ] T030 [US1] [OPS] Build the `golden-path` funnel insight in PostHog over the 7 steps in data-model.md §3 and save it to a shared dashboard — this dashboard **is** the FR-005 deliverable; record its URL in quickstart.md

**Checkpoint**: US1 independently verifiable — journeys produce a per-step funnel with a visible
drop-off, and no event carries a raw identifier.

---

## Phase 4: User Story 2 — Pre-signup drop-off on the public landing page (Priority: P1)

**Goal**: `apps/marketing` emits the pre-signup half of the golden path under a strictly cookieless
configuration, and hands its anonymous visitor id to the app so the two halves are one funnel.

**Independent Test**: A visit that never converts appears as a landing-stage drop-off; a visit that
does convert resolves to one person spanning both surfaces; devtools shows zero cookies and zero
storage entries after the visit.

### Tests for User Story 2

- [X] T031 [P] [US2] Write `apps/marketing/src/analytics/client.test.ts` — the ephemeral id matches `/^lfv_[0-9a-f]{32}$/`, is regenerated per `init()`, and `track()` no-ops when `VITE_POSTHOG_KEY` is unset
- [X] T032 [P] [US2] Write the cookieless end-to-end assertion in `apps/marketing/test/e2e/analytics-cookieless.spec.ts` — after loading the marketing site and clicking a CTA, assert `document.cookie === ''`, `localStorage.length === 0`, and `sessionStorage.length === 0` (**SC-006 / FR-013**). Requires creating `apps/marketing/playwright.config.ts` (mirror `apps/web/playwright.config.ts`: `testDir: './test/e2e'`, its own Vite `webServer`) and adding a `test:e2e` target to `apps/marketing/project.json`, copied from `apps/web/project.json` — `apps/marketing` has no Playwright setup today
- [X] T033 [P] [US2] Write a test for the `lf_v` handoff in `apps/web/src/analytics/` — a well-formed `?lf_v=` is adopted as the distinct id and then stripped from the URL via `history.replaceState`; a malformed value is ignored entirely and never echoed

### Implementation for User Story 2

- [X] T034 [P] [US2] Create `apps/marketing/src/analytics/events.ts` — the marketing-side event-name constants (drift-guarded by T058)
- [X] T035 [US2] Create `apps/marketing/src/analytics/client.ts` — the same cookieless `init()` config as T021, plus `crypto.getRandomValues`-based ephemeral `lfv_…` id generation held **in memory only**, `identify(ephemeralId)`, the `track()` chokepoint, and `decorateCtaHref(href)` appending `?lf_v=<id>`
- [X] T036 [US2] Call `initAnalytics()` at startup in `apps/marketing/src/main.tsx`
- [X] T037 [US2] Emit `landing.viewed` (with `route`, host-only `referrer_host`, `device`, and the three allowlisted UTM keys) on load in `apps/marketing/src/App.tsx`
- [X] T038 [US2] Emit `landing.section_viewed` once per section per visit via an `IntersectionObserver` over the `hero`/`voyage`/`features`/`cta` sections in `apps/marketing/src/App.tsx`
- [X] T039 [US2] Emit `landing.cta_clicked` and route every `APP_URL` link through `decorateCtaHref()` in `apps/marketing/src/App.tsx` — all five CTAs (`nav_signin`, `nav_signup`, `hero_primary`, `hero_secondary`, `footer_cta`)
- [X] T040 [US2] Adopt and strip `lf_v` on first load in `apps/web/src/analytics/client.ts`, and call `identify(analyticsId)` on `signup.completed` so the anonymous person merges into the pseudonymous one (contracts/analytics-events.md §4)
- [X] T041 [P] [US2] Add non-sensitive `posthog_project_key` and `posthog_host` Terraform variables and outputs to `deploy/aws/envs/dev/` and `deploy/aws/envs/prod/` — deliberately **not** in the SSM secrets map (research.md Decision 7)
- [X] T042 [P] [US2] Update the static-site build step in `deploy/aws/README.md` to list `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` alongside the existing `VITE_API_BASE`/`VITE_SANDBOX_BASE`, with the explicit warning that omitting them silently ships a build with analytics disabled

**Checkpoint**: US1 and US2 both work; the golden path resolves end-to-end across both surfaces and
nothing is stored on any visitor's device.

---

## Phase 5: User Story 3 — Proactive regression issues, not dashboard-polling (Priority: P2)

**Goal**: A daily scheduled job detects sustained funnel regressions deterministically and files one
labelled GitHub issue per distinct regression, changing nothing else.

**Independent Test**: Run against a fixture seeded with a sustained regression → exactly one issue
with the correct evidence; re-run with that issue open → zero issues; low-volume fixture →
`insufficient-data` and zero issues.

### Tests for User Story 3

- [X] T043 [P] [US3] Create the fixture set in `libs/product-analytics/test/fixtures/` — `ok`, `regressed`, `low-volume`, `outage` (upstream volume halved), `recovered`, and `query-failure`, each as canned `StepCounts[]` per data-model.md §8
- [X] T044 [P] [US3] Write `libs/product-analytics/test/ztest.spec.ts` and `libs/product-analytics/test/detect.spec.ts` — the z value matches hand-computed references; each fixture yields its expected verdict; **every gate G1–G6 has a passing and a failing case**; and running `detectAll` twice over identical input deep-equals (**FR-010, FR-014, SC-007**)
- [X] T045 [P] [US3] Write `libs/product-analytics/test/fingerprint.spec.ts` and `libs/product-analytics/test/issue.spec.ts` — the fingerprint is magnitude-independent; the marker round-trips through render/parse; the rendered body contains both windows, the baseline, relative and absolute drop, z, and every threshold (**FR-015**); two renders of the same verdict are byte-identical
- [X] T046 [US3] Write `libs/product-analytics/test/watch.spec.ts` against the fake ports — one issue for `regressed`; **zero** when a matching open issue exists (**FR-009**); zero within the 14-day post-close cooldown; zero for `low-volume` and `outage`; zero for `recovered`; non-zero exit and zero `create()` calls for `query-failure`; and no test can call a mutate/close method because none exists (**FR-008, US3 AS3**)

### Implementation for User Story 3

- [X] T047 [P] [US3] Implement the one-sided two-proportion z-test in `libs/product-analytics/src/ztest.ts` — pure arithmetic, no dependency
- [X] T048 [US3] Define the `FunnelDataSource` and `IssueTracker` ports in `libs/product-analytics/src/ports.ts` exactly as in contracts/watcher-issue.md §1 — `IssueTracker` MUST expose only `listAutomated` and `create`, with **no** update/comment/close method (FR-008 enforced structurally)
- [X] T049 [US3] Implement `detectStep` / `detectAll` in `libs/product-analytics/src/detect.ts` — gates G1–G6 from research.md Decision 3, evaluated independently in `W1` and `W2`, returning the `Verdict` shape from data-model.md §9
- [X] T050 [P] [US3] Implement `fingerprint()` plus marker render/parse in `libs/product-analytics/src/fingerprint.ts`
- [X] T051 [P] [US3] Implement `renderIssueTitle` / `renderIssueBody` in `libs/product-analytics/src/issue.ts` — the deterministic template from contracts/watcher-issue.md §5, including the six fixed, human-written per-transition "suggested next step" hints (**no model call** — FR-014)
- [X] T052 [US3] Implement the PostHog `FunnelDataSource` in `libs/product-analytics/src/posthog-source.ts` — HogQL over `POST /api/projects/{id}/query/` using Node 22 `fetch`, honoring `conversionWindowHours`; non-2xx/timeout/malformed responses throw so the run exits non-zero rather than filing anything
- [X] T053 [US3] Implement the `gh`-CLI `IssueTracker` in `libs/product-analytics/src/gh-issue-tracker.ts` — `listAutomated(state)` via `gh issue list --label analytics-regression --json number,body,closedAt`, `create()` via `gh issue create` with the `analytics-regression` and `automated` labels **only** (research.md Decision 9)
- [X] T054 [US3] Implement `runWatch(deps)` in `libs/product-analytics/src/watch.ts` — compute windows, fetch counts, detect, apply open-issue and cooldown suppression, file, and log every verdict including `insufficient-data` and `volume-anomaly`; fully injectable (`now`, ports, thresholds, logger)
- [X] T055 [US3] Create the CLI entrypoint `libs/product-analytics/scripts/watch.ts` — wires the real ports from env, supports `--dry-run` (print verdicts and the rendered body, file nothing), and exits non-zero on a data-source failure
- [X] T056 [US3] Make the detector CLI loop-friendly and document the operator loop. The CLI must: read `POSTHOG_READ_API_KEY`/`POSTHOG_PROJECT_ID` from the environment and **log and exit 0** (never non-zero) when either is absent, so a loop iteration degrades quietly; support `--dry-run` (evaluate + print, file nothing); and print a machine-readable verdict line the loop can act on. Then document the operator loop invocation in `quickstart.md` — the `/loop` prompt that runs the CLI and, on a `regression` verdict, files the issue via the operator's authenticated `gh`. **No workflow file is created** (research.md Decision 2)
- [X] T057 [P] [US3] Export the public surface from `libs/product-analytics/src/index.ts`

**Checkpoint**: All three stories independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T058 Write the event-name drift guard `libs/product-analytics/test/event-names.spec.ts` — reads `libs/product-analytics/src/events.ts`, `apps/web/src/analytics/events.ts`, and `apps/marketing/src/analytics/events.ts` from disk and asserts the three name sets are identical (plan.md Complexity Tracking row 2). **Depends on T006, T020, T034.**
- [X] T059 [P] Verify `pnpm test`, `pnpm typecheck`, and `pnpm build` pass — `product-analytics` is picked up automatically by `nx run-many`, so no `ci.yml` change should be needed; if one is, make it here
- [X] T060 [P] Record the saved PostHog funnel/dashboard URL and any operator deviations in `specs/038-usage-analytics-agent/quickstart.md`
- [X] T061 Walk quickstart.md §3 end-to-end (all four slice verifications) and fix whatever it surfaces
- [ ] T062 [OPS] Close out the launch blockers in quickstart.md §0 — human confirmation of the privacy posture, the PostHog DPA, and the `landfalls.ai` privacy-notice update. **This feature must not go live with real traffic until these are done.**
- [X] T063 Add a global-aggregation assertion to `libs/product-analytics/test/watch.spec.ts` and `libs/product-analytics/test/detect.spec.ts` — no query, transition, verdict, or issue body may carry an organization or tenant dimension, and the funnel definition exposes no per-tenant grouping (**FR-012**, the one requirement otherwise verified only by inspection)
- [ ] T064 [OPS] Record the free-tier cost verification in `specs/038-usage-analytics-agent/quickstart.md` — confirm the PostHog project is on the free plan **with no payment method on file** (so exhausting the quota stops ingestion rather than billing) and confirm the watcher consumes **no CI minutes at all**, since it runs on the operator's own machine (**FR-011 / SC-005**)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)** — no dependencies; T003–T005 are operator actions that can proceed in parallel with T001–T002
- **Phase 2 (Foundational)** — needs T001; **blocks all user stories**
- **Phase 3 (US1)**, **Phase 4 (US2)**, **Phase 5 (US3)** — all depend only on Phase 2
- **Phase 6 (Polish)** — T058 needs T006/T020/T034; T063 needs T046/T049; the rest need their stories complete

### User Story Dependencies

- **US1 (P1)** — after Phase 2. Fully independent.
- **US2 (P1)** — after Phase 2. Independently testable, but **T040 touches `apps/web/src/analytics/client.ts`, created by T021 (US1)** — the only cross-story file dependency. If US2 must ship first, T021 moves into Phase 2.
- **US3 (P2)** — after Phase 2. Its *logic* is fully testable against fixtures with no dependency on US1/US2; only its *real* run needs their data in PostHog. This is why T043–T057 can proceed in parallel with Phases 3–4.

### Within Each Story

- Tests before implementation (T018–T019 before T020–T029; T031–T033 before T034–T042; T043–T046 before T047–T057)
- Ports and pure functions before the adapters that use them (T047–T051 before T052–T054)
- `client.ts` before the call sites that call `track()`

### Parallel Opportunities

- **Phase 1**: T002–T005 all parallel
- **Phase 2**: T007–T012 parallel after T006; T013–T017 parallel with them (different subtree)
- **Phase 3**: T024–T029 are six independent call sites — fully parallel after T021
- **Phase 5**: T043–T045, T047, T050, T051, T057 parallel
- **Across stories**: with three people, US1 / US2 / US3 run concurrently after Phase 2 (mind T040)

---

## Parallel Example: User Story 1 call sites

```bash
# After T021 (the client) lands, all six emit sites are independent files:
Task: "Emit org.created in apps/web/src/onboarding/CreateOrg.tsx"
Task: "Emit onboarding.* in apps/web/src/pages/OnboardingFlow.tsx"
Task: "Emit invite.sent in apps/web/src/members/Invitations.tsx"
Task: "Emit incident.created under apps/web/src/incidents/"
Task: "Emit agent_action.approved under apps/web/src/features/warroom/"
Task: "Emit signup.started/completed at the registration call sites"
```

---

## Implementation Strategy

### MVP (US1 only)

Phase 1 → Phase 2 → Phase 3, then **stop and validate**: run the golden journeys, confirm the
PostHog funnel shows per-step conversion and a drop at the abandoned step, and confirm no event
carries a raw identifier. That alone answers the original "I want to know how the app is used".

### Incremental delivery

1. Setup + Foundational → the canon, the redaction gate, and the pseudonym exist
2. **+ US1** → in-app funnel visible (MVP)
3. **+ US2** → the landing stage joins on, one continuous golden path
4. **+ US3** → regressions arrive as issues without anyone watching a dashboard

Each slice is independently valuable and independently revertible (quickstart.md §6).

### A note on expectations for US3

At current traffic, the watcher will legitimately report `insufficient-data` for most or every
transition for a long time (research.md Decision 3). **That is the feature working, not failing.**
Do not tune the thresholds down to make it fire during acceptance testing — validate it against the
fixtures, which is exactly what T043–T046 are for.

---

## Notes

- **64 tasks**: 5 setup · 12 foundational · 13 US1 · 12 US2 · 15 US3 · 7 polish
- 6 tasks are `[OPS]` operator actions (PostHog account, domains allowlist, GitHub secrets/labels,
  the saved funnel, the launch blockers, the free-tier cost verification) and cannot be completed by
  an implementing agent
- **No database migration, no new event type, no new deployable service** — if any task seems to
  need one, stop: something has drifted from the plan
- The watcher must never gain an issue update/comment/close path (FR-008); T048 makes that
  structural rather than a review comment
- Commit after each task or logical group
