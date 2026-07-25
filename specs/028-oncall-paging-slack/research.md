# Research: On-Call Paging + Slack Incident Room Mirror + On-Call Presence

Phase 0 — decisions and rationale. The spec had **no `[NEEDS CLARIFICATION]` markers**; the open questions here are design choices resolved against the constitution and the existing codebase.

## D1 — Reuse the feature-009 approval-gated egress vs. a new send path

**Decision**: Every paging notification and channel status update is an ordinary feature-009 outbound message (draft → human approval → send-at-most-once), reusing the `CommsAdapter` port and `CommsService` unchanged.
**Rationale**: Constitution V (human-in-the-loop) + I (core-only). The 009 gate already encodes the exact safety property the spec demands (FR-004): version-bound human approval, at-most-once send, and the dry-run `SimulationCommsAdapter` as the only always-registered adapter. Rebuilding it would duplicate the most safety-critical code.
**Alternatives rejected**: A dedicated paging send service — rejected: duplicates the send-gate + adapter and risks divergence in the approval property.

## D2 — Reuse the feature-018 integration framework for provider access

**Decision**: PagerDuty and Slack access goes through the existing `libs/integrations` registry + vault-backed `config-store` + `SlackIntegrationAdapter`/`PagerDutyIntegrationAdapter` + health-check engine. This feature only **adds the two operations** the adapters lack today (they currently implement only `verify()`): PagerDuty `readOnCall(...)` (new `oncall-read` capability) and Slack `sendMessage`/`ensureIncidentChannel` (under the existing `chat` capability).
**Rationale**: Constitution I. 018 already adopted the provider framework, the wizard-driven config schema, and secret storage in the vault with "descriptors never leak secrets" — exactly the credential-gating the spec requires (FR-005/FR-016). Real credentials are user-entered at runtime; the autopilot enters none and calls no real API (018 guardrail carried forward).
**Alternatives rejected**: Hand-rolled provider HTTP clients in core-api — rejected: bypasses the vault/registry, re-implements secret handling, violates I and II.

## D3 — Official provider SDK/API choice (buy-vs-build evidence, Principle I)

**Decision**:
- **Slack**: adopt the official **`@slack/web-api`** Node SDK for `chat.postMessage`, `chat.update` (in-place status refresh), `conversations.create`/`conversations.open` (dedicated channel + DM to a resolved user), and `users.lookupByEmail` (PagerDuty responder → Slack user match). Bot-token (`xoxb`) app, least-privilege scopes: `chat:write`, `channels:manage`/`groups:write`, `users:read`, `users:read.email`.
- **PagerDuty**: adopt the official **PagerDuty REST API v2** (`GET /oncalls` filtered by `escalation_policy_ids[]`/`schedule_ids[]`, and `GET /users/{id}` for contact email) via a thin typed client or the maintained `@pagerduty/pdjs` wrapper. Read-only `oncall-read` capability — no PagerDuty writes in this feature.
**Rationale**: Both are the vendor-supported, widely-adopted clients; adopting them (vs. hand-rolling `fetch`) inherits retry/rate-limit/pagination handling and typed responses, and keeps us on the provider's supported surface. No CNCF equivalent applies (these are SaaS provider clients, not infra). This is the §14.4-style adopt-over-build record for these two providers.
**Alternatives rejected**: Raw `fetch` clients — rejected: re-implements pagination/rate-limit/retry and drifts from provider changes. Incoming webhooks only (no Web API) — rejected: cannot `chat.update` in place (FR-010 de-dupe) nor DM a resolved user (US1).

## D4 — Where the on-call / join-state / mirror logic lives

**Decision**: New pure, framework-free lib `libs/oncall` (types + `projectRoster` + `joinStates` + `buildPagingNotification` + `buildChannelStatus`/`shouldRefresh` + event helpers), unit-tested in isolation.
**Rationale**: Mirrors `libs/scribe`, `libs/edge-consolidation`, `libs/remediation` — pure projections of the timeline are the established pattern (Principle IV, testability VII). Keeps `libs/comms` focused on the egress gate and `libs/integrations` on provider I/O.
**Alternatives rejected**: Logic inside core-api services — rejected: harder to unit-test the projections; violates the repo's pure-lib convention.

## D5 — How "current on-call" is modeled + honesty

**Decision**: Event-sourced. Each on-call lookup appends an `oncall.resolved` event carrying the roster it produced (possibly empty) or a `failed`/`no-oncall` marker with provenance to the PagerDuty query. `projectRoster(events)` folds the timeline to the latest resolution's roster; a refresh appends a new resolution (latest wins), preserving history.
**Rationale**: Principle IV — supersession is an append, never a mutation; full history retained for audit/postmortem. Latest-wins matches the status-widget upsert pattern (026). Honest empty/failed states satisfy FR-002/FR-014 + SC-001 truthfully.
**Alternatives rejected**: A mutable "current on-call" row — rejected: violates event-sourcing and loses provenance/history.

## D6 — Idempotent paging (at-most-once per responder per round)

**Decision**: Each paging notification carries a deterministic idempotency key `{incidentId}:{responderId}:{resolutionSeq}`. Before drafting a page for a responder, the service checks the timeline for an existing paging event with that key (event-sourced, optimistic-concurrency append — same technique as `edge.ticket.redeemed`).
**Rationale**: FR-013/SC-007; refreshes/retries and multi-instance races cannot double-page. A rotation change produces a new `resolutionSeq`, so genuinely newly-on-call responders can be paged without re-paging existing ones.
**Alternatives rejected**: In-memory dedupe — rejected: not multi-instance safe (Principle III); loses idempotency across restarts.

## D7 — Auto-mirrored channel: reuse w-status + refresh-in-place

**Decision**: The channel's status content is built from the same investigation-status projection that drives the `w-status` widget (026). A `channel-mirror.service` reacts to material status changes (the same reactive loop/subject the chat reactor uses), builds the status text via `buildChannelStatus`, and — when it materially differs from the last mirror (`shouldRefresh`) — drafts a gated update that, on send, calls `chat.update` on the pinned channel message (in place) rather than posting anew. Mirroring freezes when the incident is not OPEN.
**Rationale**: FR-009/FR-010 + Principle IV. Reuses the live-status projection and the outbox→realtime fan-out; `chat.update` keeps the channel readable (SC-005, no spam).
**Alternatives rejected**: Post every status delta as a new message — rejected: noisy, fails the de-dupe requirement. A polling loop — rejected: the event bus already delivers status changes (no new infra).

## D8 — Dashboard link + agent-onboarding snippet

**Decision**: The paging notification's dashboard link and onboarding snippet reuse `EdgeShareService.mint(...)` (the incident magic-link/ticket + the FIXED onboarding instruction block). The snippet is generated from the fixed template — no incident title or user text is interpolated into it.
**Rationale**: FR-006/FR-007 + the 021/024 injection-safety design (a room name can never become prompt injection in the pasted block). Reuses the exact join mechanism responders/agents already use.
**Alternatives rejected**: A bespoke deep link + hand-written instructions per page — rejected: duplicates the share/onboarding logic and reopens the injection surface.

## D9 — Join vs not-joined derivation

**Decision**: `joinStates(roster, presence)` joins the on-call roster against `projectPresence` (006/024) by the responder's resolved human identity: `not-joined` (never appears in presence), `joined-present`, or `joined-left`. Roster and general presence stay distinct surfaces (a present non-on-call participant is never labeled on-call).
**Rationale**: FR-011/FR-012 + SC-006; reuses the presence projection and the human-display-name/`initials` conventions (never a raw id). Distinguishing left-vs-never-came satisfies the edge case.
**Alternatives rejected**: A separate "joined" flag written on page-open — rejected: presence is already the source of truth; a second flag could drift.

## Buy-vs-build evidence (Principle I) — summary

| Capability | Decision | Adopted component | Why not build |
|---|---|---|---|
| Approval-gated egress | Reuse | `libs/comms` (009) + `SimulationCommsAdapter` | Safety-critical gate already exists |
| Provider config + secrets + health | Reuse | `libs/integrations` registry + vault config-store (018) | Secret handling + wizard already adopted |
| Slack client | Adopt SDK | `@slack/web-api` (official) | Inherits retry/rate-limit/pagination; supported surface |
| PagerDuty client | Adopt API/wrapper | PagerDuty REST v2 (`/oncalls`) / `@pagerduty/pdjs` | Same; read-only, no PD writes |
| Presence | Reuse | `libs/edge-consolidation` `projectPresence` (006/024) | Source of truth for who's in the room |
| Paging draft | Reuse/extend | `libs/triggers` `buildPageDraft` (011) | Draft shape already exists |
| Incident join + onboarding snippet | Reuse | `EdgeShareService` (021/024) | Injection-safe fixed template |
| Live status content | Reuse | `w-status` projection (024/026) | One source for widget + channel mirror |
| Roster / join-state / mirror-dedupe logic | **Build (core)** | `libs/oncall` (new) | Landfall-differentiated projection logic |

No new infrastructure-shaped component is introduced; the only new code is Landfall-core projection logic and two provider *operations* on already-adopted adapters.
