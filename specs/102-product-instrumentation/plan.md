# Implementation Plan: Product Instrumentation

**Branch**: `102-product-instrumentation` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/102-product-instrumentation/spec.md`

## Summary

Landfall's analytics measures how people arrive and records nothing about what they do once
inside. This feature moves the authoritative product events to the server, adds the sign-in and
war-room facts that are currently invisible, corrects properties that are hardcoded constants,
instruments the documentation site, and writes down one definition of an activated organization.

The design turned out **substantially smaller than the review that prompted it proposed**, because
of one finding (research R1): the war-room facts worth measuring are already timeline events
flowing over the existing NATS bus, and `DomainEvent` already carries `actorType`, which is the
single most valuable property in the feature. So war-room analytics is **one listener** reading
events that already exist, not a scattering of `track()` calls through the UI. No war-room
component changes at all.

The governing rule for correctness is a written **ownership table** (research R4): the server owns
every fact it can observe, the browser keeps only what the server cannot see (marketing pages,
documentation pages, a room being opened, a postmortem being read). Every event moved to the server
is deleted from the browser in the same change, and a structural test asserts no event name appears
in both canons, so double counting is prevented by construction rather than by care.

**Zero migrations. Zero new timeline event types. Zero new feature flags. One new dependency**
(`posthog-node`, justified in research R2). The published privacy notice remains accurate without
amendment, which is an explicit success criterion rather than an assumption.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 20 (NestJS backend, React 18 SPAs via Vite)
**Primary Dependencies**: NestJS, `@landfall/events` (NATS bus), `posthog-node` (new, server),
`posthog-js` (existing, browsers)
**Storage**: None. No migration, no new table, no new column. Existing timeline events are read,
never written.
**Testing**: Jest unit tests (`pnpm test`); Testcontainers integration suite
(`pnpm nx run-many -t test:integration`) for the listener against a real bus and database
**Target Platform**: Linux server (core-api), evergreen browsers (web, marketing, docs)
**Project Type**: Web application, existing monorepo
**Performance Goals**: Emission must be invisible. No product request may gain measurable latency
(SC-007). The listener is off the request path entirely.
**Constraints**: Emission may never fail, delay or alter a product request (FR-006); must be a
complete no-op with no credential configured (FR-007); no free text, email, display name or
organization name may ever be recorded (FR-009, SC-006)
**Scale/Scope**: Four real people, ten organizations of which seven are demo or automation, 29
incidents. The feature explicitly builds history rather than claiming conclusions at this volume.

## Constitution Check

*GATE: checked before Phase 0, re-checked after Phase 1 design. Result: **PASS**, no deviations.*

| Principle | Assessment |
|---|---|
| **I. Buy/Adopt Over Build** | PASS. `posthog-node` is adopted rather than hand-rolled; research R2 records the alternative considered (a `fetch` emitter, zero dependencies) and why it was rejected: its failure mode, dropping queued events at shutdown, is the exact undercount this feature exists to remove. |
| **II. Security & Multi-Tenant Isolation** | PASS, and strengthened. The allowlist chokepoint that today exists only in the browser is extended to the server, so an unlisted property cannot be sent from either side. No free text, email, name or organization identifier is recordable. The listener reads the bus and performs no cross-tenant query. |
| **III. Scale & Statelessness** | PASS with one recorded limitation. The listener holds only a bounded in-process dedupe set, so replicas remain interchangeable and stateless. Research R5 records honestly that this does not deduplicate across replicas or restarts, why that is acceptable here, and what the fix is if it stops being acceptable. |
| **IV. Event-Sourced Truth** | PASS, and this feature is an argument for the principle. It adds no event type and writes no state; it consumes the existing timeline, which is precisely the reuse the principle predicts. |
| **V. Human-in-the-Loop** | PASS. Nothing here proposes, decides or executes anything. It observes. |
| **VI. Monorepo & Framework Discipline** | PASS. A NestJS module in `apps/core-api`, shared vocabulary in `libs/product-analytics`, no new deployable service. |
| **VII. Spec-Driven, Test-Backed** | PASS. Full artifact set; the ownership table and the redaction guarantee are enforced by structural tests rather than by review. |

**No Complexity Tracking entries.** This feature introduces no deviation requiring justification.

## Project Structure

### Documentation (this feature)

```text
specs/102-product-instrumentation/
├── plan.md              # This file
├── spec.md              # Feature specification
├── research.md          # Phase 0: ten decisions, each checked against source
├── data-model.md        # Phase 1: event canon, ownership map, property allowlist
├── quickstart.md        # Phase 1: how to verify each success criterion by hand
├── activation.md        # Phase 1: the written activation definition (FR-020)
├── contracts/
│   └── events.md        # The server event canon and its property contract
├── checklists/
│   └── requirements.md  # Spec quality checklist
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/product-analytics/src/
├── events.ts                    # MODIFIED: canon gains server events; ownership map added
├── server-events.ts             # NEW: server-owned canon + per-event property allowlist
├── ownership.ts                 # NEW: which side owns each event (FR-005)
├── pseudonym.ts                 # NEW: the one derivation, extracted from MeService (R3)
└── duration-band.ts             # NEW: pure open-duration banding (R8)

apps/core-api/src/analytics/
├── analytics.module.ts          # NEW
├── analytics.service.ts         # NEW: the emitter. Allowlist chokepoint, never throws.
├── posthog.client.ts            # NEW: the only file that imports posthog-node
└── incident-analytics.listener.ts  # NEW: bus subscriber, the whole of US3

apps/core-api/src/onboarding/me.service.ts       # MODIFIED: calls the extracted pseudonym fn
apps/core-api/src/auth/...                       # MODIFIED: emits signin.* (US1)
apps/core-api/src/incidents/...                  # MODIFIED: emits incident.created truthfully
apps/core-api/src/invitations/...                # MODIFIED: emits signup.* and invite.sent
apps/core-api/src/remediation/...                # MODIFIED: emits agent_action.approved

apps/web/src/analytics/events.ts                 # MODIFIED: moved events deleted from canon
apps/web/src/features/auth/RegisterForm.tsx      # MODIFIED: signup tracking removed (server owns)
apps/web/src/invitations/AcceptInvite.tsx        # MODIFIED: same
apps/web/src/features/warroom/...                # MODIFIED: warroom.opened only (browser-only fact)

apps/docs/src/analytics/                         # NEW: copied posture from apps/marketing
apps/docs/src/App.tsx                            # MODIFIED: records the ROUTES key

libs/product-analytics/test/
├── event-names.spec.ts          # MODIFIED: now also asserts canons do not overlap (FR-023)
├── ownership.spec.ts            # NEW: every event has exactly one owner
└── pseudonym.spec.ts            # NEW: server derivation matches the documented format

apps/core-api/test/integration/
└── product-analytics.integration-spec.ts        # NEW: listener against a real bus
```

**Structure Decision**: existing monorepo layout, unchanged. Shared vocabulary goes in
`libs/product-analytics` (the library feature 038 created for exactly this), the emitter and
listener are a NestJS module in `apps/core-api` following the established module shape, and the
documentation site copies the marketing site's analytics directory rather than inventing a third
posture.

## Phased delivery

The spec's six stories map onto seven phases. Phase 2 is foundational because both US1 and US3
ride the emitter.

| Phase | Content | Delivers |
|---|---|---|
| 1 | Setup: dependency, config, module skeleton | Nothing user-visible |
| 2 | **Foundational**: pseudonym extraction, emitter, allowlist chokepoint, ownership map | The substrate US1 and US3 need |
| 3 | **US1** sign-in visibility | The standing unanswered question |
| 4 | **US2** move signup, org, incident, approval, invite to the server | Correct counts under ad-blockers |
| 5 | **US3** the incident listener | Whether the product is used at all |
| 6 | **US4** truthful properties, **US5** docs | Removes misleading data; measures the funnel top |
| 7 | **US6** activation definition and saved review surface | One agreed number |

MVP is phases 1 through 3: it answers the operator's own recurring question and proves the
emitter end to end.

## Risks and how each is handled

| Risk | Handling |
|---|---|
| Double counting during the move | Every moved event is deleted from the browser in the same commit that adds it to the server, and a structural test forbids overlap (FR-023) |
| The pseudonym diverges, splitting one person in two | One extracted function, used by both `MeService` and the emitter, with a test pinning the format (R3) |
| Free text leaks into a property | The allowlist chokepoint is extended to the server; SC-006 is verified against a live sample, not asserted |
| Emission failure breaks a product request | The emitter never throws; the listener treats a subscribe failure as non-fatal, copying `ChatReactionService` exactly (FR-006) |
| Redelivery double counts | Dedupe on `DomainEvent.id`; the cross-replica limitation is recorded in R5 rather than hidden |
| Demo and automation records pollute every count | Synthetic marking is a requirement (FR-015) and a success criterion (SC-005), not a filter applied later by hand |
| The privacy notice becomes inaccurate | SC-009 makes notice accuracy a gate; the docs site copies the existing posture exactly so no amendment is triggered |
