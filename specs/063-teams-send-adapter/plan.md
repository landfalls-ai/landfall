# Implementation Plan: Teams Comms Adapter — Promote Verify-Only to a Real Send Path

**Branch**: `063-teams-send-adapter` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/063-teams-send-adapter/spec.md`

## Summary

`TeamsIntegrationAdapter` (`libs/integrations/src/teams-adapter.ts`) can only `verify()` a Teams
incoming webhook today — no product code ever posts through it, so a Teams-only tenant's approved
pages and status updates never actually reach Teams. This feature promotes Teams to a real send
path using the exact pattern already proven for Slack (feature 028): a new `TeamsIntegrationAdapter.sendMessage()`
operation, a new `TeamsCommsAdapter` (implementing the existing `CommsAdapter` port in
`libs/comms`) that bridges it into the feature-009 draft → approve → send pipeline, and a
registration rule in `CommsService` that prepends `TeamsCommsAdapter` for a tenant **only** when
that tenant has a working Teams webhook configured **and** has explicitly enabled real egress —
otherwise every Teams-targeted send continues to be served by the always-present dry-run
`SimulationCommsAdapter`, unchanged. Untrusted, incident-derived text is neutralized before it is
placed into the Teams card using a Teams-appropriate analogue of `libs/oncall/src/paging.ts`'s
`escapeUntrusted`.

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js (existing monorepo toolchain)
**Primary Dependencies**: None new. Reuses `@landfall/integrations` (`TeamsIntegrationAdapter`,
already present), `@landfall/comms` (`CommsAdapter` port, `SlackCommsAdapter` as the direct
structural precedent), NestJS DI (`IntegrationsService`, `CommsService`).
**Storage**: N/A — no schema change. Teams webhook credentials already persist through the
existing feature-041 `SecretsBackend` / `integration_configs` store (the `teams` provider is
already registered in `IntegrationRegistry`); this feature adds no new table and no new secret
field.
**Testing**: Jest unit tests (`libs/comms/test/`, `libs/integrations/test/`) with an injected fake
`fetch`, matching the existing `slack-comms-adapter.spec.ts` pattern; a `core-api` integration
spec extension exercising `CommsService.send()` end-to-end against a fake webhook.
**Target Platform**: `apps/core-api` (NestJS service) — no new deployable, no new route.
**Project Type**: Library + service change inside the existing monorepo (`libs/integrations`,
`libs/comms`, `apps/core-api/src/comms`, `apps/core-api/src/integrations`).
**Performance Goals**: N/A beyond existing comms-send latency (single outbound HTTP call, same
shape as the existing Slack/mock-http adapters).
**Constraints**: MUST NOT change `SimulationCommsAdapter`'s always-present, always-last default
behavior for any tenant that has not completed both Teams preconditions (spec FR-002/FR-003).
MUST NOT introduce a new real-egress toggle (spec Assumptions — reuses the existing shared
per-tenant flag `isRealEgress`/`getEgressStatus` already gating Slack).
**Scale/Scope**: Single new adapter pair (`TeamsIntegrationAdapter.sendMessage` +
`TeamsCommsAdapter`) plus wiring; no new endpoint, no new migration, no new timeline event type
(sends already ride the existing `comms.message.*` event family).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: PASS. No new infra component; reuses the existing
  `IntegrationAdapter`/`CommsAdapter` ports and the already-adopted `@landfall/integrations`
  registry. Teams' own incoming-webhook mechanism (no SDK) is unchanged from the already-shipped
  verify-only adapter.
- **II. Security & Multi-Tenant Isolation First**: PASS. Credential resolution reuses
  `IntegrationsService.configWithSecrets()` — the single fail-closed funnel every other provider
  (Slack, PagerDuty) already goes through; a missing/partial Teams config resolves to
  `undefined`, never a cross-tenant fallback. No new secret storage path.
- **III. Built for Scale & Statelessness**: PASS. `TeamsCommsAdapter` is stateless (constructed
  per-request in `CommsService.adaptersFor()`, exactly like `SlackCommsAdapter` today); no new
  durable state, no new singleton.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. Sends and failures continue to
  append to the existing `comms.message.sent` / `comms.message.failed` timeline events — no new
  event type.
- **V. Human-in-the-Loop for State-Changing Actions**: PASS. Reuses the unmodified feature-009
  draft → human approval (version-bound) → at-most-once send gate; this feature adds a delivery
  adapter behind that gate, not a new write path.
- **VI. Monorepo & Framework Discipline**: PASS. Changes land inside the existing
  `libs/integrations`, `libs/comms`, and `apps/core-api` NestJS modules; no new service.
- **VII. Spec-Driven, Test-Backed Delivery**: PASS. This plan traces to `spec.md`
  FR-001..FR-011/SC-001..SC-004; unit + integration tests are required deliverables (see tasks.md).

No violations. Complexity Tracking table intentionally omitted (empty).

## Project Structure

### Documentation (this feature)

```text
specs/063-teams-send-adapter/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/             # Phase 1 output
│   └── teams-comms-adapter.md
└── tasks.md               # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/integrations/src/
└── teams-adapter.ts          # MODIFIED — add sendMessage() + a local TeamsSendResult type,
                                 alongside existing verify() (mirrors SlackSendResult, which is
                                 likewise defined in slack-adapter.ts, not in types.ts)

libs/integrations/test/
└── teams-adapter.spec.ts     # MODIFIED — add sendMessage unit tests

libs/comms/src/
├── teams-comms-adapter.ts    # NEW — CommsAdapter implementation, mirrors slack-comms-adapter.ts
├── teams-render.ts           # NEW — untrusted-text escaping + Teams card composition
└── index.ts                  # MODIFIED — export TeamsCommsAdapter (+ helpers used by tests)

libs/comms/test/
├── teams-comms-adapter.spec.ts  # NEW — unit tests mirroring slack-comms-adapter.spec.ts
└── teams-render.spec.ts          # NEW — injection-safety adversarial-input tests

apps/core-api/src/integrations/
└── integrations.service.ts   # MODIFIED — teamsSendPort getter + teamsConfigResolver(), mirrors
                                 the existing slackSendPort/slackConfigResolver

apps/core-api/src/comms/
└── comms.service.ts          # MODIFIED — adaptersFor() prepends TeamsCommsAdapter when the
                                 tenant has Teams configured AND real egress enabled

apps/core-api/test/integration/
└── comms.integration-spec.ts # MODIFIED (or a focused new spec) — end-to-end real-vs-simulated
                                 Teams send matrix (spec SC-001/SC-002)
```

**Structure Decision**: Follows the existing Slack precedent exactly (`libs/integrations` owns
provider I/O, `libs/comms` owns the tenant-agnostic adapter/port + safety rendering, `apps/core-api`
owns per-tenant wiring/DI). No new library, no new app, no new module boundary.

## Complexity Tracking

*No violations — table intentionally empty.*
