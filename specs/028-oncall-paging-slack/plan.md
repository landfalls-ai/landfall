# Implementation Plan: On-Call Paging + Slack Incident Room Mirror + On-Call Presence

**Branch**: `028-oncall-paging-slack` | **Date**: 2026-07-25 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/028-oncall-paging-slack/spec.md`

## Summary

Complete the Slack + PagerDuty integrations end-to-end while keeping every external call approval-gated and credential-gated. On incident open, an **on-call resolution** reads the current on-call responder(s) for the affected service from PagerDuty (via the existing `libs/integrations` PagerDuty adapter), records them as event-sourced roster events with provenance, and drafts a **targeted Slack paging notification** per responder — incident notice + a dedicated incident-dashboard link + a paste-ready **edge-agent onboarding snippet** (reusing `EdgeShareService`) — through the feature-009 approval-gated egress. A **dedicated Slack channel** is bound to the incident and **auto-mirrored** with the live investigation status (reusing the `w-status` projection + the 026 reactive loop, refresh-in-place, freeze on close). The **live status page** gains an **on-call panel** showing each responder's joined/joined-left/not-joined state, derived by joining the on-call roster against the existing `libs/edge-consolidation` presence projection.

Almost everything is reuse: the approval gate + `CommsAdapter` port + dry-run `SimulationCommsAdapter` (009), the integration registry + vault-backed config-store + Slack/PagerDuty adapters + health checks (018), the paging-draft shape (011), the edge join + onboarding snippet (006/021/024), presence (006/024), and the live-status-widget mechanics (026). New code is a pure lib `libs/oncall` (roster / join-state / paging-notification / channel-mirror projections + builders) plus thin NestJS wiring in an `OnCallModule` and small extensions to the Slack/PagerDuty adapters to add the two *operations* the adapters don't have yet (read on-call; send message / ensure channel). No new real-write capability is enabled by default: real egress stays behind the 018 wizard + per-tenant vault credentials + an explicit, audited enablement, with the dry-run simulation as the always-available default.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (core-api: new `OnCallModule`, existing `CommsModule`/`EdgeModule`/`DiagnosisModule`); existing `libs/comms` (egress gate + `CommsAdapter` port + `SimulationCommsAdapter`), `libs/integrations` (adapter registry + config-store/vault + `SlackIntegrationAdapter`/`PagerDutyIntegrationAdapter` + health checks), `libs/edge-consolidation` (`projectPresence`), `libs/triggers` (`buildPageDraft`), `libs/events`/`libs/persistence` (event-sourced timeline + outbox), the incident realtime bus (NATS/Redis fan-out); React 18 web renderer. Official provider SDKs/APIs (`@slack/web-api`, PagerDuty REST API) evaluated in research.md.
**Storage**: PostgreSQL event store (append-only incident timeline) + read-model projections. No new tenant-data tables — new event *types* only. Provider secrets live in the 018 vault-backed config-store (never in the event store or plaintext config).
**Testing**: Jest unit specs (pure `libs/oncall` — TDD gate tests mirroring `libs/remediation`/`libs/scribe`); contract tests + fixtures for the extended adapter operations (mirrors 018's contract-test posture — no real API calls in CI); core-api Testcontainers integration (mirrors `comms.integration-spec.ts` + `chat-reaction.integration-spec.ts`).
**Target Platform**: Linux containers (Fly.io/K8s), multi-instance behind the Redis-adapter realtime + NATS outbox.
**Project Type**: Web application — NestJS backend services + React SPA in one monorepo.
**Performance Goals**: On-call resolved + paging notification drafted within 60s of incident open (SC-002); channel mirror reflects a material status change within 10s (SC-005); status-page join indicator flips within 5s (SC-006).
**Constraints**: 0 real external sends without human approval AND per-tenant enablement (SC-004); dry-run simulation by default (SC-008); credentials never exposed (SC-009); idempotent paging (SC-007); injection-safe untrusted content; event-sourced + tenant-isolated + audited; on-call/identity treated as PII.
**Scale/Scope**: Per-incident, small event volume; a handful of on-call responders per incident; reuses existing multi-instance realtime fan-out.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. No new infrastructure. PagerDuty/Slack access reuses the adopted **official provider APIs/SDKs** behind the existing `libs/integrations` registry + vault-backed config-store + health-check engine (018); egress reuses `libs/comms`; presence reuses `libs/edge-consolidation`. The only new code is Landfall-core logic (the on-call roster / join-state / paging-notification / channel-mirror projections) + two adapter *operations*. research.md records the Slack (`@slack/web-api`) and PagerDuty (REST on-calls API) evaluation and why we adopt rather than hand-roll HTTP clients.
- **II. Security & Multi-Tenant Isolation**: PASS — central to this feature. Real egress is **default-deny**: off unless a tenant admin has configured credentials into the vault and explicitly enabled it (audited). Credentials never leave the vault / never appear in descriptors, read APIs, source, or the event store (018 guarantee, re-asserted by FR-016/SC-009). All reads/writes stay incident-scoped + tenant-isolated; a send never falls back to another tenant's credentials (FR-018). On-call PII is least-privilege and per-tenant (FR-017).
- **III. Scale & Statelessness**: PASS. Roster, join-state, paging-notification, and channel-mirror state are all pure projections of the event timeline — any instance can serve any viewer; refresh rides the existing outbox→NATS→realtime fan-out. Provider calls are the only I/O and are performed on approval, not on a hot path.
- **IV. Event-Sourced Truth & Immutable Audit**: PASS. On-call resolutions, channel bindings, paging drafts/approvals/sends/failures, and status mirrors are all appended immutably; the roster and mirror are reconstructable projections. Each on-call claim carries provenance to the PagerDuty lookup; the "no one on-call / lookup failed" case is recorded honestly, never fabricated.
- **V. Human-in-the-Loop**: PASS — the crux. Every paging notification and channel status update routes through feature-009's approval gate (draft → explicit human approval → send-at-most-once). Agents never send unattended; paging/mirroring is driven by incident *state*, not by agent chatter (loop-safe, per 026). The only always-registered adapter is the dry-run `SimulationCommsAdapter`.
- **VI. Monorepo & NestJS Discipline**: PASS. New pure logic in a monorepo lib (`libs/oncall`); wiring in a NestJS `OnCallModule` reusing established patterns (guards, event append with optimistic concurrency, config service). No new deployable service.
- **VII. Spec-Driven, Test-Backed**: PASS. specify→plan→tasks→analyze→implement; pure lib gets unit gate tests; adapter operations get contract tests + fixtures (no real API in CI); wiring gets a Testcontainers integration test. Deterministic simulation scenarios double as evals.

**Result: PASS — no violations, Complexity Tracking not required.** (This feature *does* introduce real external egress; the check above documents that it stays approval-gated + credential-gated + default-deny + reuses `libs/comms` and `libs/integrations`, so no principle is deviated from.)

## Project Structure

### Documentation (this feature)

```text
specs/028-oncall-paging-slack/
├── plan.md              # This file
├── research.md          # Phase 0 output (decisions + buy-vs-build evidence)
├── data-model.md        # Phase 1 output (projections + event payloads)
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output (on-call read, Slack send/channel, paging/onboarding, presence/HTTP, events)
│   └── oncall-paging-slack.md
├── checklists/
│   └── requirements.md  # Spec quality checklist (all pass)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/oncall/                           # NEW — pure, framework-free (mirrors libs/scribe / libs/edge-consolidation)
├── src/
│   ├── types.ts                       # OnCallResponder, OnCallResolution, PagingNotification, ChannelMirrorState, JoinState, enums
│   ├── events.ts                      # ONCALL_EVENT_TYPES + payload builders/guards (resolution, channel binding, paging, mirror)
│   ├── roster.ts                      # projectRoster(events) → current on-call responders (latest resolution wins, honest empty/failed)
│   ├── join-state.ts                  # joinStates(roster, presence) → per-responder not-joined | joined-present | joined-left
│   ├── paging.ts                      # buildPagingNotification(responder, incident, dashboardUrl, onboarding) → 009 draft input; idempotency key per responder/round
│   ├── channel-mirror.ts             # buildChannelStatus(status) + shouldRefresh(prev,next) (de-dupe / freeze-on-close)
│   └── index.ts
├── test/                              # Jest unit gate tests (TDD)
└── jest.config.ts / tsconfig*.json

libs/integrations/src/                 # EXTEND — add the two operations the adapters lack (still user-cred, contract-tested)
├── pagerduty-adapter.ts               #   + readOnCall(config, {escalationPolicyId|serviceId}) → responders (adds 'oncall-read' capability)
└── slack-adapter.ts                  #   + sendMessage / ensureIncidentChannel (adds message/channel ops behind 'chat' capability)

libs/comms/src/                        # EXTEND minimally — real adapters that bridge integrations into the egress gate
├── slack-comms-adapter.ts            # NEW — CommsAdapter backed by SlackIntegrationAdapter (used ONLY when creds+enablement present)
└── (SimulationCommsAdapter stays the default/always-registered)

apps/core-api/src/oncall/              # NEW — NestJS wiring
├── oncall.module.ts
├── oncall.service.ts                  # resolve on-call (PagerDuty), append resolution events, draft pages via CommsService, ensure/bind channel
├── oncall.controller.ts               # GET roster + join-state; POST resolve/refresh; page drafts reuse comms approve/send
├── channel-mirror.service.ts          # reactive: on material status change, refresh the channel status update (draft→gated send), freeze on close
└── oncall-presence.ts                # helper mapping incident participants ↔ roster for join-state

apps/core-api/src/comms/               # EXTEND — register the real Slack adapter only when the tenant has enabled it
└── comms.service.ts                   #   adapter selection already tenant-aware; add integrations-backed adapter behind config/vault

apps/web/src/…                         # EXTEND — status page on-call panel (joined/not-joined badges) + paging/channel review UI
                                        #   reuses the live-status projection + existing Comms panel approve/send controls

apps/core-api/test/integration/        # NEW — oncall-paging-slack.integration-spec.ts (Testcontainers)
```

**Structure Decision**: Web-application layout. Pure decision logic lives in a new framework-free lib `libs/oncall` (unit-testable in isolation, exactly like `libs/scribe`/`libs/edge-consolidation`), while all NestJS wiring goes in a new `OnCallModule` plus minimal extensions to `CommsService` and the two `libs/integrations` adapters. This honors reuse (Principle I — the egress gate, integration registry/vault, presence, and paging draft are all reused unchanged) and NestJS discipline (Principle VI — no new deployable service).

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
