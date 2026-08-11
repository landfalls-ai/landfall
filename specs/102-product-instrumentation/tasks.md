# Tasks: Product Instrumentation

**Feature**: 102-product-instrumentation | **Plan**: [plan.md](./plan.md) | **Spec**: [spec.md](./spec.md)

**MVP**: Phases 1 through 3. That answers the operator's standing question (sign-in visibility) and
proves the emitter end to end.

---

## Phase 1: Setup

- [x] T001 Add `posthog-node` to `apps/core-api/package.json` and refresh the lockfile with `pnpm install`
- [x] T002 Add `PRODUCT_ANALYTICS_KEY` and `PRODUCT_ANALYTICS_HOST` (both optional) to `libs/config/src/config.schema.ts`, and expose them as a `productAnalytics` getter in `libs/config/src/app-config.service.ts` alongside the existing `analyticsIdSalt`

---

## Phase 2: Foundational (blocks US1 and US3)

- [x] T003 [P] Create `libs/product-analytics/src/pseudonym.ts` exporting `derivePseudonym(salt, userId)`, moved verbatim from `apps/core-api/src/onboarding/me.service.ts:71-80` with its documentation
- [x] T004 [P] Create `libs/product-analytics/src/duration-band.ts` exporting `durationBand(openedAt, closedAt)` and `isEndedStatus(status)`, the ended-status vocabulary taken from `apps/web/src/lib/incidentEnd.ts` so there is one opinion about what "ended" means
- [x] T005 Create `libs/product-analytics/src/server-events.ts` with the 13 server event names and their per-event property allowlist, following the shape of `apps/web/src/analytics/events.ts`
- [x] T006 Create `libs/product-analytics/src/ownership.ts` with `EVENT_OWNER`, the machine-readable form of research R4
- [x] T007 Change `apps/core-api/src/onboarding/me.service.ts` to call `derivePseudonym` instead of computing the hash inline, leaving the returned value byte-identical
- [x] T008 [P] Create `libs/product-analytics/test/pseudonym.spec.ts` pinning the exact output format so the browser and server can never diverge
- [x] T009 [P] Create `libs/product-analytics/test/ownership.spec.ts` asserting every event has exactly one owner and no name appears in both canons (FR-005, FR-023)
- [x] T010 [P] Create `libs/product-analytics/test/duration-band.spec.ts` covering each band boundary and an unresolved incident
- [x] T011 Create `apps/core-api/src/analytics/posthog.client.ts`, the only file permitted to import `posthog-node`
- [x] T012 Create `apps/core-api/src/analytics/analytics.service.ts` implementing the `contracts/events.md` interface: filters properties through the allowlist, never throws, never blocks, inert when the salt or key is unconfigured
- [x] T013 Create `apps/core-api/src/analytics/analytics.module.ts` as a global module so callers inject the service without wiring it per feature module, and register it in `apps/core-api/src/app.module.ts`
- [x] T014 Create `apps/core-api/src/analytics/analytics.service.spec.ts` proving: an unlisted property is dropped rather than thrown on, an unconfigured emitter sends nothing, a transport failure does not propagate, and no free-text value survives the chokepoint
- [x] T015 Add a structural test to `apps/core-api/src/analytics/` asserting no file outside `posthog.client.ts` imports `posthog-node`

**Checkpoint**: the emitter exists, is provably safe, and emits nothing until configured.

---

## Phase 3: US1 — sign-in visibility (P1)

- [x] T016 [US1] Emit `signin.attempted` and `signin.succeeded` from the login path in `apps/core-api/src/auth/`, carrying the method
- [x] T017 [US1] Emit `signin.failed` with an internal reason class at every refusal branch of the login path, taking care that the reason is never added to the HTTP response
- [x] T018 [US1] Emit `signin.*` for the tenant-OIDC and Keycloak callback paths with the method distinguished
- [x] T019 [US1] Add a test asserting the failure responses for a wrong password and for an unknown organization remain byte-identical after instrumentation, so feature 045's non-enumeration property is preserved

**Checkpoint**: SC-001 is answerable. Independently shippable.

---

## Phase 4: US2 — move authoritative events to the server (P2)

- [x] T020 [US2] Emit `signup.completed` and `signup.failed` from the registration path in `apps/core-api/src/onboarding/`, covering both the direct and invitation routes
- [x] T021 [US2] Emit `org.created` from the organization-creation service
- [x] T022 [US2] Emit `incident.created` from the incident-creation service with a real `source` and a real `is_demo`
- [x] T023 [US2] Emit `invite.sent` from the invitation service with the real recipient count
- [x] T024 [US2] Emit `agent_action.approved` from the approval path with the real dry-run mode and track
- [x] T025 [US2] Delete the moved events from the browser canon in `apps/web/src/analytics/events.ts` and remove their call sites in `RegisterForm.tsx`, `AcceptInvite.tsx`, `CreateOrg.tsx`, `DeclareIncidentButton.tsx`, `LiveIncident.tsx`, `Invitations.tsx` and `messageRenderers.tsx`, in the same commit as T020 through T024
- [x] T026 [US2] Mirror the canon change into `apps/marketing/src/analytics/events.ts` and `libs/product-analytics/src/events.ts` so `event-names.spec.ts` stays green

**Checkpoint**: SC-002 holds. Counts are correct under ad-blockers and are not doubled.

---

## Phase 5: US3 — the incident listener (P3)

- [x] T027 [US3] Create `libs/product-analytics/src/map-timeline-event.ts` exporting the pure `mapTimelineEvent(DomainEvent) => ServerEvent | null`, mapping `chat.message`, `agent.finding`, `agent.widget.rendered` and `status.changed`, returning null for everything else
- [x] T028 [US3] Create `libs/product-analytics/test/map-timeline-event.spec.ts` covering each mapped type, author kinds, an ended and a non-ended status change, and the ignored majority. No bus, no database, no clock
- [x] T029 [US3] Create `apps/core-api/src/analytics/incident-analytics.listener.ts` subscribing to `landfall.events.*.incident.*` in `onModuleInit`, treating a subscribe failure as non-fatal, copying `apps/core-api/src/diagnosis/chat-reaction.service.ts:76-86`
- [x] T030 [US3] Add bounded in-process dedupe on `DomainEvent.id` to the listener, with the cross-replica limitation noted in the file header pointing at research R5
- [x] T031 [US3] Resolve incident synthetic-ness from the existing `demo.marked` projection, memoized per incident in a bounded cache, and attach `is_demo` to every incident-derived event (FR-015)
- [x] T032 [US3] Add `warroom.opened` and `postmortem.viewed` to the browser canon and fire them from the war room and postmortem views, once per incident per tab session (FR-011)
- [x] T033 [US3] Create `apps/core-api/test/integration/product-analytics.integration-spec.ts` running an incident end to end against a real bus and database, asserting the recorded sequence and that a redelivered event is counted once

**Checkpoint**: SC-003 holds. The product's own premise is measurable.

---

## Phase 6: US4 — truthful properties (P4)

- [x] T034 [US4] Remove `onboarding.step_completed` and `onboarding.completed` from all three canon copies and from `apps/web/src/pages/OnboardingFlow.tsx`, keeping `onboarding.step_viewed` and `onboarding.skipped` (FR-017)
- [x] T035 [US4] Audit every remaining browser call site and confirm no property is written as a literal; fix any that are

---

## Phase 7: US5 — documentation site (P5)

- [x] T036 [US5] Create `apps/docs/src/analytics/` by copying `apps/marketing/src/analytics/` verbatim, preserving `persistence: 'memory'`, `autocapture: false`, `disable_session_recording: true`, `person_profiles: 'identified_only'` and the property denylist (FR-019)
- [x] T037 [US5] Fire `docs.page_viewed` from `apps/docs/src/App.tsx` using the resolved `ROUTES` key as the route pattern, never `window.location.href`
- [x] T038 [US5] Add the docs canon copy to `libs/product-analytics/test/event-names.spec.ts` so all four copies are kept in step

---

## Phase 8: US6 — activation definition and review surface (P6)

- [ ] T039 [US6] Confirm `specs/102-product-instrumentation/activation.md` reflects the operator's agreement, amending it if they choose different qualifying actions or a different window
- [x] T040 [US6] Define the saved review surface as a checked-in, idempotent script (`libs/product-analytics/scripts/create-dashboards.mjs`) rather than a hand-built dashboard, so the definition of how we look at the product lives beside the definition of what we record (FR-021)
- [ ] T046 [US6] **OPERATOR** Run that script with a PostHog personal API key to actually create the dashboard

---

## Phase 9: Polish and cross-cutting

- [x] T041 [P] Run `pnpm test` and `pnpm nx run-many -t test:integration` and make them green
- [x] T042 [P] Re-read the published privacy notice against what is now sent and update it in this change if any sentence became false (SC-009)
- [ ] T043 **OPERATOR** Configure `PRODUCT_ANALYTICS_KEY` for the live environment via the targeted SSM apply described in `CLAUDE.md`, not an untargeted `terraform apply`
- [ ] T044 **OPERATOR** Capture a live sample of at least fifty events and inspect the raw payloads for any email, display name, organization slug or incident title (SC-006). This is a look, not an argument
- [x] T045 Record any property that legitimately holds one value today in `quickstart.md` under SC-004 rather than deleting it

---

## Dependencies

```
Phase 1 ──► Phase 2 ──┬──► Phase 3 (US1)  ─────────────┐
                      ├──► Phase 4 (US2)  ─────────────┤
                      └──► Phase 5 (US3)  ─────────────┤
                                                       ├──► Phase 9
Phase 6 (US4) ─── independent, needs Phase 4 for the canon edits
Phase 7 (US5) ─── fully independent of everything above
Phase 8 (US6) ─── needs Phase 5's events to exist before the surface is useful
```

Phase 7 has no dependency on any other phase and can be done at any time by anyone.

## Parallel opportunities

- T003, T004, T008, T009, T010 are separate new files with no shared state
- Phase 7 in its entirety runs alongside Phases 3 through 6
- Within Phase 4, T020 through T024 touch different services, but T025 must land in the same commit as the ones it mirrors

## Operator-gated, not claimed as done

T046, T043 and T044. Each needs credentials or a live environment. They are listed so the runbook
is complete, and they stay unchecked until an operator does them.
