# Tasks: Public Status Page + Subscribers

**Input**: Design documents from `/specs/072-public-status-page/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Integration tests are part of each story's own deliverable, not a
separate optional layer — spec.md's acceptance scenarios and success
criteria are directly testable and each story's task list includes them.

**Known real bug to guard against, not assume away (data-model.md)**:
`CommsService.approve()` has no guard against being called twice for the
same message. T015 MUST implement its own first-approval check; do not
assume idempotency exists elsewhere.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [ ] T001 Add migration `libs/persistence/prisma/migrations/0031_public_status_page/`:
  `Organization.publicStatusPageEnabled` (boolean, default false) and the new
  tenant-scoped, `FORCE ROW LEVEL SECURITY` `StatusPageSubscriber` model
  (`@@unique([tenantId, email])`, per data-model.md) in
  `libs/persistence/prisma/schema.prisma`. Run `prisma generate` and confirm
  the migration applies cleanly against a fresh Testcontainers Postgres.
- [ ] T002 [P] Scaffold `apps/core-api/src/public-status/public-status.module.ts`
  (empty providers/controllers arrays for now) and register it in the root
  `AppModule` — the shared prerequisite every story's controllers attach to.

**Checkpoint**: Schema + module shell exist; all three user stories can now
proceed, in any order or in parallel.

---

## Phase 2: User Story 1 - A visitor reads an org's public status without an account (Priority: P1) 🎯 MVP

**Goal**: An unauthenticated visitor can load an opted-in org's approved
public updates, and get a byte-identical 404 for any org that hasn't opted
in or doesn't exist.

**Independent Test**: `GET /public/o/:slug/status` against a scratch org with
`publicStatusPageEnabled` set directly via Prisma (US2's real admin toggle
isn't required to test this story in isolation — see T007's note) and a
public-status-channel comms message in various approval states.

### Implementation for User Story 1

- [ ] T003 [P] [US1] `apps/core-api/src/public-status/public-status.service.ts`:
  read comms events across an org's incidents, filter to `channel ===
  'public-status' && state === 'approved'` (reusing `@landfall/comms`'s
  `reduceMessage`/`reduceAll` — no library change), project to exactly
  `{postedAt, kind, body}` per contracts/public-status-read-api.md, capped at
  the 50 most recent, reverse-chronological.
- [ ] T004 [US1] `apps/core-api/src/public-status/public-status-read.controller.ts`:
  `GET /public/o/:slug/status`, no auth guard, `@Throttle` (research.md
  Decision 5), `Cache-Control: public, max-age=30` header on every response
  including the 404 case, and the byte-identical-404 discipline (unknown org
  === disabled org, per contracts/public-status-read-api.md). Depends on
  T003.
- [ ] T005 [P] [US1] `apps/web/src/pages/PublicStatusPage.tsx` (or wherever
  `apps/web`'s existing unauthenticated pages live, per research.md Decision
  4) + route registration in `apps/web/src/app/routes.ts`, rendering the feed
  from T004's endpoint. No sign-in anywhere in this page's path.
- [ ] T006 [US1] Integration tests covering spec.md US1's four acceptance
  scenarios: drafted-not-approved is absent; approved appears with only
  `postedAt`/`kind`/`body`; unknown-vs-disabled-org 404 is byte-identical
  (SC-004); a rate-limit burst returns 429 while a normal single request
  still succeeds (SC-005). For the enabled/disabled org states, seed
  `Organization.publicStatusPageEnabled` directly via Prisma in this task —
  US2 (T009) later re-exercises the disabled-state scenario through the real
  admin endpoint instead of a direct seed, so both the mechanism and the real
  admin surface are covered.

**Checkpoint**: User Story 1 fully functional and independently testable.

---

## Phase 3: User Story 2 - An admin opts in and marks updates public (Priority: P1)

**Goal**: Only an admin can turn the public status page on/off per org, and
a drafting participant can mark a specific comms message as intended for
public visibility without touching any other message's behavior.

**Independent Test**: A non-admin member request to the toggle endpoint is
rejected; an admin's toggle persists and is reflected on read; disabling
after being on makes the org indistinguishable from never-enabled (re-run of
US1's T006 scenario, now through this story's real endpoint).

### Implementation for User Story 2

- [ ] T007 [P] [US2] `apps/core-api/src/organizations/organizations.service.ts`:
  add `getPublicStatusPage(slug)` / `setPublicStatusPage(slug, enabled)`,
  mirroring `getGuestJoin`/`setGuestJoin` exactly (same tenant resolution,
  same audit posture — the existing global `AuditInterceptor` covers this
  automatically, no new audit code needed).
- [ ] T008 [US2] `apps/core-api/src/organizations/public-status-page-admin.controller.ts`:
  `GET`/`PUT /o/:slug/public-status-page`, `SessionAuthGuard` +
  `PoliciesGuard` + `RequirePermission('admin', ...)`, mirroring
  `guest-join.controller.ts`'s shape line-for-line where reasonable. Depends
  on T007.
- [ ] T009 [US2] Integration tests: a non-admin member's `PUT` is rejected
  (403); an admin's `PUT` persists and `GET` reflects it; after disabling, a
  request to `GET /public/o/:slug/status` (T004) returns the same
  byte-identical 404 as an org that never enabled it — this is the same
  assertion T006 already made via direct Prisma seeding, now proven through
  the real admin endpoint end-to-end.
- [ ] T010 [US2] Verification task (expect no code change; fix minimally if
  wrong): confirm `CommsService.draft()` with `channel: 'public-status'`
  round-trips unchanged through `reduceMessage`/`reduceAll` — no validation
  anywhere in the existing comms pipeline rejects or special-cases an unknown
  channel string. Add a unit test proving this if one doesn't already exist
  incidentally.

**Checkpoint**: User Stories 1 and 2 both independently functional — the
page is now safe to point real traffic at (opt-in enforced).

---

## Phase 4: User Story 3 - A subscriber gets emailed on new approved updates (Priority: P2)

**Goal**: Email subscribe/confirm/unsubscribe with at-most-once notification
per newly-approved public update, and correct behavior against the known
double-approve bug.

**Independent Test**: Subscribe → confirm → approve a public-status message
→ exactly one email; retry-approve the same message → no second email;
unsubscribe → no further email.

### Implementation for User Story 3

- [ ] T011 [P] [US3] `libs/email-templates/src/templates/status-page-confirm.ts`
  and `status-page-update.ts`, registered in `libs/email-templates/src/index.ts`,
  following the existing templates' shape (e.g. `password-reset.ts` as the
  closest precedent for a confirm-link email).
- [ ] T012 [US3] `apps/core-api/src/public-status/subscriber.service.ts`:
  `subscribe(slug, email)` (idempotent create/refresh of a pending row per
  the `@@unique([tenantId, email])` constraint — data-model.md's "at most
  one active subscription" guarantee), `confirm(token)`, `unsubscribe(token)`
  — hashed tokens throughout (never store raw), uniform outward behavior
  regardless of validity (FR-009), per contracts/subscriber-lifecycle-api.md.
- [ ] T013 [US3] `apps/core-api/src/public-status/subscriber.controller.ts`:
  `POST /public/o/:slug/status/subscribers`, `GET .../confirm`,
  `GET .../unsubscribe` — no auth, `@Throttle`, byte-identical `202`/generic
  response regardless of whether the underlying org/email/token was valid
  (extends the org-existence-oracle discipline to the write side). Depends
  on T012.
- [ ] T014 [US3] Modify `apps/core-api/src/comms/comms.service.ts`'s
  `approve()`: when the approved message's `channel === 'public-status'` AND
  the org has `publicStatusPageEnabled`, dispatch a `status-page-update`
  email (T011) to every confirmed, non-unsubscribed subscriber — **but only
  if this is the FIRST `approved` event for this `messageId`**, checked
  against the event list `approve()` already fetches before appending the
  new event (data-model.md's correction; do not assume `approve()` is
  naturally idempotent, it is not).
- [ ] T015 [US3] Integration tests covering spec.md US3's four acceptance
  scenarios, plus SC-003's explicit regression case: approve the same
  message twice (simulating a retry) and assert exactly one email was sent,
  not two. Also cover two edge cases named in spec.md's Edge Cases but not
  among the four numbered acceptance scenarios: (a) FR-011 — approving a
  public-status message while the org's `publicStatusPageEnabled` is
  currently false sends no notification, even to already-confirmed
  subscribers; (b) subscribing against an unknown or disabled-status-page
  org returns the same generic `202` response as a real, opted-in org
  (extends FR-003's discipline to the write side, per
  contracts/subscriber-lifecycle-api.md).

**Checkpoint**: All three user stories independently functional — story
#241's full acceptance criteria are now satisfied.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T016 [P] Structural test asserting `apps/core-api/src/public-status/`'s
  controllers and services never reach any Prisma model beyond
  `Organization`, `StatusPageSubscriber`, and the existing comms
  timeline-read path — no incident-scoped raw model (severity, entity,
  participant, raw event payload beyond what `reduceMessage` already
  projects) is reachable from this module (SC-002).
- [ ] T017 Walk `quickstart.md` end-to-end against a scratch organization;
  correct any drifted step in the relevant task's files before closing this
  task.
- [ ] T018 [P] Confirm `@Throttle` limits are set and integration-tested on
  all four public endpoints (status read, subscribe, confirm, unsubscribe) —
  not just the read endpoint T006 already covers (SC-005).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001-T002)**: No dependencies — BLOCKS all three user stories.
- **User Story 1 (T003-T006)**: Depends on Setup only. Independently
  mergeable (uses direct Prisma seeding for the enabled-flag test until US2
  lands, explicitly noted in T006).
- **User Story 2 (T007-T010)**: Depends on Setup only — independent of US1's
  implementation, though T009 re-exercises a scenario T006 already covered
  by a different mechanism (real endpoint vs. direct seed), which is
  intentional overlap, not duplication of intent.
- **User Story 3 (T011-T015)**: Depends on Setup (T001's `StatusPageSubscriber`
  table) and, for T014 specifically, on the existing `CommsService.approve()`
  method (unmodified by US1/US2) — no dependency on US1's or US2's own new
  code.
- **Polish (T016-T018)**: Depends on all three user stories being complete.

### Parallel Opportunities

- T001 and T002 can run in parallel (schema change vs. module scaffold).
- Once Setup completes, US1, US2, and US3 can all proceed in parallel by
  different implementers — they touch disjoint files except that T014 (US3)
  and T009/T010 (US2) both read `CommsService`, so sequence those two if
  worked by the same person to avoid merge conflicts in one PR.

---

## Implementation Strategy

### MVP First (User Story 1 + 2 together)

US1 alone is not safe to ship without US2's opt-in gate (a page with no way
to turn it on/off is not deployable), so the realistic MVP is US1 + US2
together: a visitor can see approved public updates, and only an admin who
explicitly opted in made that possible. US3 (subscribers) is additive value
on top.

### Incremental Delivery

1. T001-T002 (Setup) → schema + module shell ready.
2. T003-T006 (US1) + T007-T010 (US2), in parallel → the public page is real
   and admin-gated. **Ship here** if subscriber email isn't needed yet.
3. T011-T015 (US3) → subscriber notifications land on top, independently.
4. T016-T018 (Polish) → structural/coverage hardening.
