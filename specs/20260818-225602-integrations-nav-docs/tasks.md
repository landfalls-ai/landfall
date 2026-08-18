# Tasks: Integrations — data-source vs trigger navigation + docs linking

**Input**: Design documents from `specs/20260818-225602-integrations-nav-docs/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and revised per the constitution v1.3.0 senior design review (see plan.md's Senior Design Review section)

**Tests**: Included where they exist in this codebase's own convention — a unit test for the new pure `groupIntegrations()` function (User Story 1). `apps/docs` has no component-test suite today (research.md R6); its stories are verified by build + the sitemap floor + the quickstart.md manual walkthrough, matching how the existing AWS/Coralogix guides were verified.

**Organization**: Tasks are grouped by user story. US1 and US3 are both P1 (independent of each other); US2 is P2; US4 is P3.

## Path Conventions

Existing monorepo apps/libs — no new project. `apps/web/src/features/integrations/`, `apps/docs/src/`, `libs/integrations/src/`.

---

## Phase 1: Setup

No new dependencies, scaffolding, or tooling required (constitution Principle I — reuses existing framework/patterns end to end). No tasks.

---

## Phase 2: Foundational

No blocking prerequisite shared by all four stories — each is independently implementable and the constitution's per-story independence goal holds cleanly here. No tasks.

---

## Phase 3: User Story 1 - An admin can tell what each connected system is for, at a glance (Priority: P1) 🎯 MVP

**Goal**: Group the app's Integrations catalog by capability shape (context-source / paging / chat / source-control) instead of one flat grid.

**Independent Test**: Open the app's Integrations tab as an org member; providers render under labeled groups; selecting any provider still opens its normal detail panel.

### Tests for User Story 1

- [ ] T001 [P] [US1] Unit test `groupIntegrations()` in `apps/web/src/features/integrations/integrationGroups.test.ts` — covers: each capability-shape mapping (telemetry/cloud/source-control → context-source, paging/oncall-read → paging, chat → chat); a provider with capabilities spanning two groups appears in both; every input provider appears in at least one output group (the FR-002/edge-case invariant); output group order is fixed (context-source, paging, chat, source-control) regardless of input order; a group with zero matching providers is omitted from the output.

### Implementation for User Story 1

- [ ] T002 [US1] Create `groupIntegrations(providers: Provider[]): IntegrationGroup[]` in `apps/web/src/features/integrations/integrationGroups.ts` per the exact contract in `contracts/integration-groups.md` and the mapping table in `data-model.md` — pure function, no side effects, never throws.
- [ ] T003 [US1] Modify `apps/web/src/features/integrations/IntegrationsPanel.tsx`: replace the single `.integ-grid` over `providers.map(...)` with `groupIntegrations(providers)`, rendering one labeled sub-heading + `.integ-grid` per returned group (labels: "Context sources", "Paging & on-call", "Chat", "Source control"). Keep `CatalogCard`, selection state, and the `ProviderDetail` panel wiring unchanged — only the grouping/rendering of the catalog list changes.
- [ ] T004 [US1] Add CSS for the new group sub-headings in `apps/web/src/features/integrations/integrations.css`, matching the existing `.integ-*` naming/visual convention (no new design system component).

**Checkpoint**: User Story 1 is fully functional and independently testable — the Integrations tab shows grouped providers, `integrationGroups.test.ts` passes, nothing else in the app changed.

---

## Phase 4: User Story 3 - Every configured integration links straight to its own setup guide (Priority: P1)

**Goal**: Fix the AWS/Datadog/PagerDuty `docsPath` bug — their guides are already published, only the one-line field was missing.

**Independent Test**: Open AWS, Datadog, and PagerDuty in the app's Integrations tab; each now shows a working "Setup docs" link (`ProviderDetail.tsx`'s existing, unconditional render — no code change needed there per research.md R2).

### Implementation for User Story 3

- [ ] T005 [P] [US3] Add `readonly docsPath = 'integrations/aws';` to `libs/integrations/src/aws-adapter.ts`.
- [ ] T006 [P] [US3] Add `readonly docsPath = 'integrations/datadog';` to `libs/integrations/src/datadog-adapter.ts`.
- [ ] T007 [P] [US3] Add `readonly docsPath = 'integrations/pagerduty';` to `libs/integrations/src/pagerduty-adapter.ts`.

**Checkpoint**: User Stories 1 and 3 both work independently. AWS/Datadog/PagerDuty each show a working "Setup docs" link in the app.

---

## Phase 5: User Story 2 - A prospective customer reading docs can find the setup guide for the connection type they need (Priority: P2)

**Goal**: Move the two pre-existing trigger-mechanism docs pages (CloudWatch alerts, Datadog/Coralogix alert webhooks) into the docs site's existing `Triggering integrations` section, reordered so prev/next stays consistent with the sidebar (FR-006, research.md R8/M5).

**Independent Test**: Load the docs site; CloudWatch alerts and the Datadog/Coralogix alert-webhooks guide appear under "Triggering integrations" in the sidebar, alongside the existing GitHub triggering guide; walking prev/next from either page lands on another `Triggering integrations` page, not back into `Integrations`; both pages' URLs are unchanged.

### Implementation for User Story 2

- [ ] T008 [US2] In `apps/docs/src/nav.ts`: change the `CloudWatch alerts` (`/integrations/cloudwatch-alerts`) and `Datadog & Coralogix alerts` (`/integrations/alert-webhooks`) entries' `section` from `'Integrations'` to `'Triggering integrations'`, **and** physically move both entries in the `PAGES` array to sit adjacent to the `/triggering/github` entry (see data-model.md's "Target array order" for the exact position) — do not change either entry's `path`, `label`, `title`, or `description`.

**Checkpoint**: User Stories 1, 3, and 2 all work independently. Docs sidebar and prev/next agree; no URL changed.

---

## Phase 6: User Story 4 - Every remaining integration has a real setup guide to link to (Priority: P3)

**Goal**: Write the six missing setup guides (Azure, GCP, Opsgenie, Slack, Teams, Telegram), wire their `docsPath`, register them in both `nav.ts` and `App.tsx`'s `ROUTES` (the second, previously-unlisted routing map found by senior review — FR-008), give each a `DocsIndex` card, and update the `/architecture/integrations` summary table honestly (FR-014/FR-015).

**Independent Test, per provider**: Write one guide → wire `nav.ts` + `App.tsx` + `docsPath` → confirm the page renders at its real URL (not the homepage — the specific failure mode a missing `ROUTES` entry produces) → confirm it's reachable from the docs sidebar and the app's provider detail panel. Each of T010–T015 (below) is independently shippable; T009 and T016–T019 are shared across all six and land once.

### Implementation for User Story 4

- [ ] T009 [US4] Raise `EXPECTED_MIN` from `12` to `21` in `apps/docs/scripts/gen-sitemap.mjs` (15 real pages today + 6 new = 21) — mechanical floor-check update, not a new mechanism (research.md R6).
- [ ] T010 [P] [US4] Write `apps/docs/src/pages/integrations/Azure.tsx` following the `Aws.tsx`/`Coralogix.tsx` pattern: what Azure integration is for, how to connect it (matching `azure-adapter.ts`'s real `configSchema` fields), what Landfall does with the connection, an annotated-screenshot walkthrough (`<figure><img src="/images/azure/..."><figcaption>`, real assets — see T020), and a closing link to `/architecture/integrations`.
- [ ] T011 [P] [US4] Write `apps/docs/src/pages/integrations/Gcp.tsx`, same pattern, against `gcp-adapter.ts`'s real `configSchema`.
- [ ] T012 [P] [US4] Write `apps/docs/src/pages/integrations/Opsgenie.tsx`, same pattern, against `opsgenie-adapter.ts`'s real `configSchema` — **this guide additionally narrates Opsgenie's already-shipped trigger webhook** (`POST /triggers/opsgenie`, feature 052) in the same page (PagerDuty's existing combined-page shape), per spec.md's Assumptions — do not split into a separate `/triggering/opsgenie` page in this feature.
- [ ] T013 [P] [US4] Write `apps/docs/src/pages/integrations/Slack.tsx`, same pattern, against `slack-adapter.ts`'s real `configSchema`.
- [ ] T014 [P] [US4] Write `apps/docs/src/pages/integrations/Teams.tsx`, same pattern, against `teams-adapter.ts`'s real `configSchema`.
- [ ] T015 [P] [US4] Write `apps/docs/src/pages/integrations/Telegram.tsx`, same pattern, against `telegram-adapter.ts`'s real `configSchema`.
- [ ] T016 [US4] In `apps/docs/src/nav.ts`: add six `PAGES` entries (`path`, `label`, `section: 'Integrations'`, `title`, `description`), positioned within the `Integrations` run per data-model.md's target array order (Azure/GCP next to AWS; Opsgenie next to PagerDuty; Slack/Teams/Telegram together). Depends on T010–T015 existing (component names needed for T017).
- [ ] T017 [US4] In `apps/docs/src/App.tsx`: add six imports + six `ROUTES` entries, one per new page from T010–T015 — the required second registry (FR-008, research.md R7). Depends on T010–T015.
- [ ] T018 [US4] Add six cards to `apps/docs/src/pages/DocsIndex.tsx` for the new guides, consistent with the existing integration cards; drive-by fix while touching this file — also add the still-missing card for the pre-existing `/triggering/github` page (noted but not required by any FR; small, same-file consistency fix).
- [ ] T019 [US4] Update `apps/docs/src/pages/architecture/Integrations.tsx`'s per-integration summary table: add six new rows (Azure, GCP, Opsgenie, Slack, Teams, Telegram) with **honest, per-provider** trigger status — Opsgenie "Yes" (`POST /triggers/opsgenie`, feature 052), the other five "No" — per FR-014; add a fourth column (or footnote) for agent-read/dynamic-discovery access per FR-015, applied honestly to all rows including the pre-existing five (only AWS/Datadog/Coralogix/GitHub are actually registered in `libs/signals/src/proxy/proxy.ts`'s plugin registry — PagerDuty's existing row does not get agent-read "yes" either).

**Known manual-verification gap** (recorded, not silently glossed over — same class as prior features' honest gaps): T020 (screenshot capture) needs a real configured dev/staging org per provider and is not automatable in this pass; each guide (T010–T015) should ship with the `<figure>` markup in place and a clearly-marked placeholder `src` until real screenshots are captured, rather than blocking the guide's text/structure/links on asset capture.

- [ ] T020 [US4] Capture real annotated screenshots for Azure/GCP/Opsgenie/Slack/Teams/Telegram (configure each in a dev/staging org, capture the wizard + "Configured" state, following the existing `/images/<provider>/*.jpg` convention under `apps/docs/public/images/`) and wire the real `src` into T010–T015's `<figure>` markup. Depends on T010–T015.
- [ ] T021 [P] [US4] Add `readonly docsPath = 'integrations/azure';` to `libs/integrations/src/azure-adapter.ts`.
- [ ] T022 [P] [US4] Add `readonly docsPath = 'integrations/gcp';` to `libs/integrations/src/gcp-adapter.ts`.
- [ ] T023 [P] [US4] Add `readonly docsPath = 'integrations/opsgenie';` to `libs/integrations/src/opsgenie-adapter.ts`.
- [ ] T024 [P] [US4] Add `readonly docsPath = 'integrations/slack';` to `libs/integrations/src/slack-adapter.ts`.
- [ ] T025 [P] [US4] Add `readonly docsPath = 'integrations/teams';` to `libs/integrations/src/teams-adapter.ts`.
- [ ] T026 [P] [US4] Add `readonly docsPath = 'integrations/telegram';` to `libs/integrations/src/telegram-adapter.ts`.

**Checkpoint**: All four user stories independently functional. `EXPECTED_MIN` (T009) should land before or alongside T016 so the sitemap floor never goes stale mid-story.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [ ] T027 Run `pnpm nx build docs` and confirm a clean build with the sitemap floor (21) passing.
- [ ] T028 Run `pnpm nx test web` and confirm `integrationGroups.test.ts` (T001) is green alongside the existing suite (no regression).
- [ ] T029 Walk `quickstart.md` end to end against a local dev server: app-side grouping (US1), AWS/Datadog/PagerDuty docs links (US3), docs re-sectioning + prev/next (US2), all six new guides + architecture table (US4).
- [ ] T030 Route-list diff: confirm zero existing docs page URLs changed (SC-005) and that both `nav.ts`'s `PAGES` and `App.tsx`'s `ROUTES` gained exactly the same six new paths (SC-004, FR-008) — the check this feature's senior review exists to make automatic-by-habit rather than assumed.

---

## Dependencies & Execution Order

### Phase Dependencies

- No Setup or Foundational blockers — all four user story phases can start immediately and in parallel if staffed.
- Polish (Phase 7) depends on whichever stories are in scope for a given delivery being complete.

### User Story Dependencies

- **US1 (P1)**: No dependencies on other stories.
- **US3 (P1)**: No dependencies on other stories. Independent of US1 (different files: `libs/integrations` adapters vs. `apps/web` panel).
- **US2 (P2)**: No dependencies on other stories. Independent of US1/US3 (docs-only, `nav.ts`).
- **US4 (P3)**: No dependencies on US1/US2/US3 for its own docs-page work, but its `docsPath` tasks (T021–T026) follow the same one-line pattern US3 establishes for AWS/Datadog/PagerDuty — natural to implement US3 first as the reference, not a hard blocker.

### Within US4

- T010–T015 (page components) before T016 (nav.ts entries reference their component names) and T017 (App.tsx imports the components).
- T016 and T017 can run in parallel with each other once T010–T015 exist (different files).
- T009 (sitemap floor) has no file dependency on T010–T019 but should land in the same change so the floor is never transiently wrong.
- T020 (screenshots) depends on T010–T015 existing (needs the `<figure>` markup to wire into) but is the one task in this feature not fully automatable in this pass (recorded gap, not blocking the rest of US4 from shipping with placeholder assets).

### Parallel Opportunities

- T001 (test) and T002 (implementation) — write the test first per this repo's convention, but they're listed together since both are US1-scoped and touch different files (`.test.ts` vs `.ts`).
- T005, T006, T007 (US3) — three different adapter files, fully parallel.
- T010–T015 (US4 page components) — six different files, fully parallel.
- T021–T026 (US4 docsPath wiring) — six different adapter files, fully parallel, and parallel with T010–T019 (different directories: `libs/integrations` vs `apps/docs`).

---

## Parallel Example: User Story 4

```bash
# Six independent guide-writing tasks:
Task: "Write apps/docs/src/pages/integrations/Azure.tsx"
Task: "Write apps/docs/src/pages/integrations/Gcp.tsx"
Task: "Write apps/docs/src/pages/integrations/Opsgenie.tsx"
Task: "Write apps/docs/src/pages/integrations/Slack.tsx"
Task: "Write apps/docs/src/pages/integrations/Teams.tsx"
Task: "Write apps/docs/src/pages/integrations/Telegram.tsx"

# Six independent docsPath one-liners, parallel with the above:
Task: "Add docsPath to libs/integrations/src/azure-adapter.ts"
Task: "Add docsPath to libs/integrations/src/gcp-adapter.ts"
Task: "Add docsPath to libs/integrations/src/opsgenie-adapter.ts"
Task: "Add docsPath to libs/integrations/src/slack-adapter.ts"
Task: "Add docsPath to libs/integrations/src/teams-adapter.ts"
Task: "Add docsPath to libs/integrations/src/telegram-adapter.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. T001–T004 (US1). Deploy/demo: the Integrations tab now groups providers by capability shape.

### Incremental Delivery

1. US1 → capability-shape grouping ships (MVP).
2. US3 → the AWS/Datadog/PagerDuty docsPath bug fix ships (3 one-line changes, near-zero risk).
3. US2 → docs re-sectioning + reordering ships.
4. US4 → six new guides ship, ideally provider-by-provider (each of T010–T015 is independently shippable once its matching T016/T017/T02x entries land), with T020's screenshot capture as the one deliberately-manual trailing step.

### Suggested single-PR grouping

Given this feature's small total surface (no schema/API change, ~30 tasks across 4 independent stories), shipping all four stories in one PR — as the concurrently-merged Grandbo and GitHub-integration features both did — is reasonable; splitting into 2 PRs (US1+US3 first, US2+US4 second) is the fallback if review size becomes a concern.

## Notes

- [P] tasks = different files, no dependencies.
- [Story] label maps task to specific user story for traceability back to spec.md.
- T020 (screenshot capture) is the one honest, recorded manual-verification gap — matching the class of gap the Grandbo and GitHub-integration features before this one recorded rather than glossed over.
- Commit after each user story phase, matching the repo's established one-feature-one-branch, incremental-commit convention already used for this feature's spec/plan/research commits.
