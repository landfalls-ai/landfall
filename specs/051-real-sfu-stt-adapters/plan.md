# Implementation Plan: Real SFU + STT adapters for voice (020 production wiring)

**Branch**: `autopilot/slot-1` (spec id `051-real-sfu-stt-adapters`) | **Date**: 2026-08-07
**Spec**: [`spec.md`](./spec.md) | **Issue**: pickjonathan/landfall#125

## Summary

Feature 020 shipped war-room voice with a token that says `sim.` and an STT engine that has never
seen audio. This feature builds the two real adapters and the per-organization credential path that
feeds them: **LiveKit** behind the existing `MediaServerAdapter` port, and an **OpenAI-compatible
Whisper endpoint** behind a **new** `AudioSttAdapter` port, with credentials supplied by a human
through the existing 018/041/046 integrations wizard and resolved per organization at request time.

The load-bearing shape of the design is that **nothing becomes real until an organization configures
it**, and the two surfaces answer "nothing is configured" differently on purpose: a media token
degrades to the existing self-announcing simulated token, while an audio transcription request is
**refused**, because the only alternative would be to invent transcript text and put it on an
immutable timeline. Ambiguity (two unnamed connections) and a deleted named connection are refused
on both surfaces, inheriting feature 046's rule verbatim — silently joining the wrong LiveKit
deployment and silently reading the wrong AWS account are the same mistake.

The scope is bounded by an honest reading of the ports as shipped. `SttAdapter` is synchronous and
takes text, so a real engine *cannot* implement it; a new port is added beside it, exactly as
feature 048 added `StreamingSttAdapter` beside it. `StreamingSttAdapter` has the same problem and a
much larger fix (a duplex audio transport from the browser), so **real-time streaming audio is
explicitly out of scope** — which is also what keeps feature 048's `streaming-mock-only.spec.ts`
guardrail passing **unmodified**, promoted here to SC-008.

**Zero migrations, zero new timeline event types, zero schema change.** Connections ride
`integration_configs` (migration `0022`); transcripts ride `voice.segment`; uploaded audio is
transcribed in-request and stored nowhere.

## Technical Context

**Language/Version**: TypeScript 5.6, Node ≥ 22 (so `fetch`, `FormData`, `Blob` are built in)
**Primary Dependencies**: NestJS 11; existing `@landfall/voice`, `@landfall/integrations`,
`@landfall/persistence`. **One new runtime dependency proposed**: `livekit-server-sdk` (Apache-2.0),
used **only** for the pure, I/O-free token mint — with a pre-decided `node:crypto` fallback if it
cannot load under this repo's CommonJS toolchain (research R1). No STT SDK: plain `fetch`.
**Storage**: none added. Existing `integration_configs` + `SecretsBackend` + the incident timeline.
**Testing**: Jest unit tests with **in-process simulated provider servers** (`node:http`, port 0) —
no Docker, so every acceptance test runs inside the autopilot's green gate; plus one optional
Testcontainers-free core-api integration spec for the HTTP surface.
**Target Platform**: Linux containers (core-api), same as today.
**Project Type**: monorepo libraries + one NestJS app module.
**Performance Goals**: token mint is local and sub-millisecond; transcription latency is the
provider's, bounded by the 5 MiB payload cap.
**Constraints**: no real credential may enter the repository or the environment (GR-001/FR-017);
existing voice behaviour must be byte-identical when nothing is configured (SC-001).
**Scale/Scope**: 2 new library files per library, 2 wizard adapters, 1 new endpoint, 1 resolver
method, ~6 new test files. No UI.

## Constitution Check

*GATE: must pass before Phase 0 and re-checked after Phase 1. Result: **PASS**, no deviations.*

### I. Buy/Adopt Over Build — Core-Only Engineering — **PASS**

This feature is almost entirely an adoption exercise, and the evaluations are recorded in
[`research.md`](./research.md) D1–D3:

- **SFU**: LiveKit chosen over mediasoup (a library, not a server — adopting it would mean *building*
  the server, precisely what this principle forbids), Janus/Jitsi (viable, weaker self-host/cloud
  auth symmetry), and Twilio/Daily/Agora (hosted-only; unusable for customers who must keep media
  inside their own boundary).
- **Token minting**: the vendor's `livekit-server-sdk` is **adopted** rather than hand-rolling an
  HS256 JWT — even though hand-rolling would have added zero dependencies — because the claim format
  is a vendor contract we do not own and hand-rolled auth-token construction is the highest-
  consequence category this principle targets. Feature 042 set the precedent by adopting the MCP SDK
  for protocol machinery.
- **STT**: the *de-facto-standard OpenAI-compatible transcription REST contract* is adopted rather
  than a vendor SDK, so one adapter serves self-hosted `faster-whisper-server` / `whisper.cpp` /
  `speaches` / vLLM **and** hosted OpenAI / Groq. Bundling a Whisper model into the container was
  rejected (multi-GB image, GPU question, and it would make Landfall the host of customer audio).
- **Nothing infra-shaped is built here.** Config storage, secret storage, health checking,
  staleness, and connection resolution are all reused unchanged from 018/019d/041/046.

### II. Security & Multi-Tenant Isolation First — **PASS**

- Both routes keep the existing default-deny guard chain (`SessionAuthGuard` + `PoliciesGuard` +
  `member` on the organization from `:slug`).
- Credentials live **only** in the existing `SecretsBackend`, never in source, never in a database
  column, never in an environment variable (FR-017), and are never returned by a read API (FR-018).
- Isolation is a property of the **key**, not of a check: resolution is keyed
  `(tenantId, integrationId, connectionId)` through `ConfigStore`, which reads inside `withTenant`,
  and the secret name embeds the tenant id (041). SC-003 asserts a token minted for organization A
  fails verification against organization B's secret.
- **Least privilege on the token itself**: a participant token carries join/publish/subscribe and
  **no** administrative grant; the admin token used by the health check is separate, 60-second, and
  `roomList`-only, and is never returned to a client.
- The uploader's identity always comes from the verified session subject, never the body (FR-013) —
  otherwise a member could attribute words to a colleague on an immutable timeline.
- Audio bytes are never persisted or logged (FR-014), which is the strongest available PII posture
  and is also what keeps this feature migration-free.

### III. Built for Scale & Statelessness From Day One — **PASS**

No new in-process state of any kind — deliberately no credential cache (research D7), so there is
nothing for a replica to hold and nothing to invalidate. Consent is re-derived from the timeline on
every call, so the gate holds on whichever replica the request lands on. Tokens are minted per
request and stored nowhere.

### IV. Event-Sourced Truth & Immutable Auditability — **PASS**

The only durable output is the existing `voice.segment` event, appended through
`IncidentsService` — the one audited, event-sourced append path — with provenance naming the real
engine and `mode: 'batch'` (FR-016), so a reader can always distinguish a real transcript from a
mock one. A failed or unreachable provider appends **zero** events (SC-006): a partial or fabricated
transcript never reaches the log. Configuration changes are audited by the existing global audit
interceptor on the integrations routes.

### V. Human-in-the-Loop for State-Changing Actions — **PASS**, and it is the point of the issue

The issue is labelled HUMAN-GATED and this plan keeps the gate structural rather than procedural:
there is **no code path** by which a credential can arrive except a human entering it in the wizard
(FR-017), asserted statically by GR-004. Recording remains consent-gated, and the new endpoint
inherits that gate from birth (FR-022). Transcript text stays untrusted DATA that can never trigger
an action (FR-015).

### VI. Monorepo & Framework Discipline (NestJS) — **PASS**

Everything lands in the existing monorepo: two files in `libs/voice`, two in `libs/integrations`,
one endpoint on the existing `VoiceController`, one method on the existing `VoiceService`, one
method on the existing `IntegrationsService`. Framework building blocks are reused as-is (Guards,
`@Throttle`, the audit interceptor, `@nestjs/config`). No new service, no new module beyond wiring
`IntegrationsModule` into `VoiceModule`.

### VII. Spec-Driven, Test-Backed Delivery — **PASS**

Spec → research → data model → contracts → tasks, in that order, with every acceptance scenario
mapped to a test in [`tasks.md`](./tasks.md). Every acceptance test runs in the **unit** gate
(in-process simulated providers, no Docker), so the autopilot's `typecheck` + `test` gate genuinely
covers the feature rather than deferring it to a `workflow_dispatch`-only integration run.

**No Complexity Tracking entries. No principle is deviated from.**

## Project Structure

### Documentation (this feature)

```text
specs/051-real-sfu-stt-adapters/
├── spec.md
├── plan.md              # this file
├── research.md          # D1–D11 + risk R1 with a pre-decided fallback
├── data-model.md
├── quickstart.md        # the operator's enablement runbook (US3)
├── contracts/
│   └── voice-provider-api.md
└── tasks.md
```

### Source code

```text
libs/voice/src/
├── media.ts                      # MODIFIED: issueToken return type widened (additive)
├── stt.ts                        # MODIFIED: + AudioSttAdapter port, + AudioSttRequest (additive)
├── livekit.ts                    # NEW: LiveKitMediaServerAdapter + the pure token mint
├── whisper.ts                    # NEW: WhisperAudioSttAdapter (plain fetch, no SDK)
└── index.ts                      # MODIFIED: exports

libs/voice/test/
├── livekit.spec.ts               # NEW: claims, least privilege, TTL, signature
└── whisper.spec.ts               # NEW: verbose_json mapping, verbatim text, failure paths

libs/integrations/src/
├── types.ts                      # MODIFIED: Capability += 'media' | 'transcription'
├── livekit-adapter.ts            # NEW: wizard schema + verify()
├── whisper-adapter.ts            # NEW: wizard schema + verify()
└── index.ts                      # MODIFIED: exports

libs/integrations/test/
└── voice-provider-adapters.spec.ts   # NEW: schema shape, secret fields, verify() outcomes

apps/core-api/src/integrations/
├── integrations.service.ts       # MODIFIED: + resolveIntegrationConfig; configWithSecrets
│                                 #           becomes a collapsing wrapper (no behaviour change)
└── integrations.module.ts        # unchanged (IntegrationsService is already exported)

apps/core-api/src/voice/
├── voice.controller.ts           # MODIFIED: + POST transcribe-audio (throttled)
├── voice.service.ts              # MODIFIED: token resolution + transcribeAudio
├── voice.module.ts               # MODIFIED: imports IntegrationsModule
├── voice-providers.spec.ts       # NEW: resolution table, fail-closed, tenant isolation
└── no-voice-credentials.spec.ts  # NEW: GR-004 static guardrail
```

**Untouched on purpose**: `libs/persistence/prisma/schema.prisma`, `apps/core-api/src/main.ts`,
`apps/core-api/src/voice/streaming-mock-only.spec.ts`, `libs/voice/src/stream.ts`, `apps/web`.

## Phases

| Phase | Content | Gate |
|---|---|---|
| **Setup** | Add `livekit-server-sdk` (or take research R1's `node:crypto` fallback). | `typecheck` green |
| **Foundational** | Port changes (`AudioSttAdapter`, widened `issueToken`), `Capability` widening, `resolveIntegrationConfig`. Blocking for both stories. | existing suites green **unmodified** |
| **US1 (P1)** | LiveKit adapter + wizard adapter + token resolution + simulated-LiveKit tests. | SC-002/003/004 |
| **US2 (P2)** | Whisper adapter + wizard adapter + `transcribe-audio` + simulated-Whisper tests. | SC-005/006 |
| **US3 (P3)** | Guardrail spec + `quickstart.md` runbook. | SC-008/009/011 |
| **Polish** | Full `typecheck` + `test`; decisions log. | green gate |

US1 is independently shippable: it delivers working voice for a configured organization with no
transcription work in existence.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| `livekit-server-sdk` is ESM-only and will not load under the repo's CJS toolchain | Setup phase blocks | **Pre-decided** in research R1: fall back to a documented `node:crypto` HS256 mint after one reasonable attempt. Not a blocker; record the choice. |
| The engine's `verbose_json` shape differs slightly between Whisper implementations | Segment mapping is wrong for some servers | Map defensively: missing `segments[]` → one segment spanning the reported `duration`; missing `duration` → a single segment with `startMs: 0`. Tested both ways. |
| Nobody can verify against a *real* LiveKit server in this environment | Our JWT could be subtly wrong | The in-process simulated server **verifies the signature with the same algorithm and asserts the claims**, which is the substance of the risk. A Testcontainers test against `livekit/livekit-server --dev` is written up as a follow-up. |
| Scope creep toward streaming/Egress | Half-built duplex transport; guardrail spec weakened | Both are explicit non-goals in the spec, and SC-008 makes the guardrail's unmodified pass an acceptance criterion. |
