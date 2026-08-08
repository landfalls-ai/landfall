# Implementation Plan: Telegram Comms Adapter — Promote Verify-Only to a Real Send Path

**Branch**: `064-telegram-send-adapter` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/064-telegram-send-adapter/spec.md`

## Summary

`TelegramIntegrationAdapter` (`libs/integrations/src/telegram-adapter.ts`) can only `verify()` a bot token today (a `getMe` call) — no product code ever sends through it, so a Telegram-only tenant's approved pages and status updates never actually reach Telegram. This feature promotes Telegram to a real send path using the exact pattern already proven for Slack (feature 028) and Teams (sibling story #219, `specs/063-teams-send-adapter/`): a new `TelegramIntegrationAdapter.sendMessage()` operation (Telegram Bot API `sendMessage`, chat id + plain text, no `parse_mode`), a new `TelegramCommsAdapter` (implementing the existing `CommsAdapter` port in `libs/comms`) bridging it into the feature-009 draft → approve → send pipeline, and a registration rule in `CommsService` that prepends `TelegramCommsAdapter` for a tenant only when it has a working bot token **and** a configured chat id **and** has explicitly enabled real egress. The one Telegram-specific wrinkle: `chatId` is currently an *optional* config field (used only at verify-time); this feature makes it load-bearing for sends, so a bot-token-only tenant must get a distinguishable, honest "not configured" outcome (FR-004) rather than either a broken API call or silence.

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js (existing monorepo toolchain)
**Primary Dependencies**: None new. Reuses `@landfall/integrations` (`TelegramIntegrationAdapter`,
already present), `@landfall/comms` (`CommsAdapter` port; `SlackCommsAdapter` and sibling story
#219's `TeamsCommsAdapter` as direct structural precedents), NestJS DI (`IntegrationsService`,
`CommsService`).
**Storage**: N/A — no schema change. Telegram bot token + chat id already persist through the
existing feature-041 `SecretsBackend` / `integration_configs` store (the `telegram` provider is
already registered in `IntegrationRegistry`); this feature adds no new table and no new secret
field.
**Testing**: Jest unit tests (`libs/comms/test/`, `libs/integrations/test/`) with an injected fake
`fetch`, matching the existing `telegram-adapter.spec.ts` / `slack-comms-adapter.spec.ts` pattern;
a `core-api` integration spec extension exercising `CommsService.send()` end-to-end against a fake
Telegram Bot API double.
**Target Platform**: `apps/core-api` (NestJS service) — no new deployable, no new route.
**Project Type**: Library + service change inside the existing monorepo (`libs/integrations`,
`libs/comms`, `apps/core-api/src/comms`, `apps/core-api/src/integrations`).
**Performance Goals**: N/A beyond existing comms-send latency (single outbound HTTP call).
**Constraints**: MUST NOT change `SimulationCommsAdapter`'s always-present, always-last default
behavior for any tenant that has not completed all three Telegram preconditions (spec
FR-002/FR-003). MUST NOT introduce a new real-egress toggle (spec Assumptions — reuses the
existing shared per-tenant flag `isRealEgress`/`getEgressStatus`, same as Slack/Teams). MUST
distinguish "bot token but no chat id" from "nothing configured" in the recorded outcome
(FR-004/SC-003) — the one requirement with no Slack/Teams precedent to copy directly.
**Scale/Scope**: Single new adapter pair (`TelegramIntegrationAdapter.sendMessage` +
`TelegramCommsAdapter`) plus wiring; no new endpoint, no new migration, no new timeline event
type (sends already ride the existing `comms.message.*` event family).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: PASS. No new infra component; reuses the existing
  `IntegrationAdapter`/`CommsAdapter` ports and the already-adopted `@landfall/integrations`
  registry. Telegram's own Bot API (plain HTTPS, no SDK) is unchanged from the already-shipped
  verify-only adapter.
- **II. Security & Multi-Tenant Isolation First**: PASS. Credential resolution reuses
  `IntegrationsService.configWithSecrets()` — the single fail-closed funnel every other provider
  already goes through; a missing/partial Telegram config resolves to `undefined`, never a
  cross-tenant fallback. No new secret storage path.
- **III. Built for Scale & Statelessness**: PASS. `TelegramCommsAdapter` is stateless
  (constructed per-request in `CommsService.adaptersFor()`, exactly like `SlackCommsAdapter`/
  `TeamsCommsAdapter` today); no new durable state, no new singleton.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. Sends and failures continue to
  append to the existing `comms.message.sent` / `comms.message.failed` timeline events; the
  "not configured due to missing chat id" outcome is recorded via the existing `failed`/rejected
  shape (FR-004) — no new event type.
- **V. Human-in-the-Loop for State-Changing Actions**: PASS. Reuses the unmodified feature-009
  draft → human approval (version-bound) → at-most-once send gate.
- **VI. Monorepo & Framework Discipline**: PASS. Changes land inside the existing
  `libs/integrations`, `libs/comms`, and `apps/core-api` NestJS modules; no new service.
- **VII. Spec-Driven, Test-Backed Delivery**: PASS. This plan traces to `spec.md`
  FR-001..FR-012/SC-001..SC-004; unit + integration tests are required deliverables (tasks.md).

No violations. Complexity Tracking table intentionally omitted (empty).

## Project Structure

### Documentation (this feature)

```text
specs/064-telegram-send-adapter/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/             # Phase 1 output
│   └── telegram-comms-adapter.md
└── tasks.md               # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/integrations/src/
└── telegram-adapter.ts       # MODIFIED — add sendMessage() + a local TelegramSendResult type,
                                 alongside existing verify() (mirrors SlackSendResult/
                                 TeamsSendResult, each defined alongside its own adapter)

libs/integrations/test/
└── telegram-adapter.spec.ts  # MODIFIED — add sendMessage unit tests

libs/comms/src/
├── telegram-comms-adapter.ts # NEW — CommsAdapter implementation, mirrors teams-comms-adapter.ts
└── index.ts                  # MODIFIED — export TelegramCommsAdapter

libs/comms/test/
└── telegram-comms-adapter.spec.ts  # NEW — unit tests mirroring teams-comms-adapter.spec.ts

apps/core-api/src/integrations/
└── integrations.service.ts   # MODIFIED — telegramSendPort getter + telegramConfigResolver() +
                                 hasTelegramFullyConfigured(), mirrors the Teams-sibling additions

apps/core-api/src/comms/
└── comms.service.ts          # MODIFIED — adaptersFor() prepends TelegramCommsAdapter when the
                                 tenant is fully configured AND real egress enabled

apps/core-api/test/integration/
└── comms.integration-spec.ts # MODIFIED (or a focused new spec) — real-vs-simulated-vs-not-
                                 configured Telegram send matrix (spec SC-001/SC-002/SC-003)
```

**Structure Decision**: Follows the Slack/Teams precedent exactly (`libs/integrations` owns
provider I/O, `libs/comms` owns the tenant-agnostic adapter/port, `apps/core-api` owns per-tenant
wiring/DI). No new library, no new app, no new module boundary. Unlike Teams, no dedicated
`*-render.ts` untrusted-text escaper file is introduced — see research.md R3 for why Telegram's
default plain-text behavior makes that unnecessary here, with the safety guarantee instead
enforced structurally (no `parse_mode` argument exists on the send call at all).

## Complexity Tracking

*No violations — table intentionally empty.*
