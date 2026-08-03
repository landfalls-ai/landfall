# Implementation Plan: Audio Recording Egress + Retention for Voice (feature 051)

**Branch**: spec authored on `autopilot/slot-1` (implementation branch to be cut from it) | **Date**: 2026-08-03 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/051-voice-recording-retention/spec.md` (GitHub issue #124)

## Summary

Feature 020b shipped the consent-gated recording *lifecycle* and stores no audio. This makes the storage
contract true — before there is anything real to store, and before the human-gated media adapter starts
producing bytes with no home, no access rule and no expiry.

Three commitments, and everything else follows from them:

1. **A ledger row exists before any byte does.** `recording/start` mints a `recordingId`, writes a
   tenant-scoped, RLS-protected `voice_recordings` row with a **non-null** `expires_at`, and stamps the
   consented terms into `voice.recording_started`. Every upload advances the ledger atomically *first* and
   writes the object second, so the ledger can never under-count what exists.
2. **Bytes are proxied, never signed.** Playback goes through the same member gate that protects the
   incident. No presigned URL, no public object, no bucket name in any response — for a recording of
   people's voices, a forwardable bearer credential that outlives the session is not a trade worth having
   in the codebase at all.
3. **Expiry is decided at consent time and only ever descends.** A retention window resolved per
   organization inside a platform ceiling is written into the immutable log at the moment consent is given.
   An hourly, idempotent sweep deletes bytes, then marks the ledger, then appends `voice.recording_expired`
   — an order chosen so a crash never claims audio is gone while it still exists.

The issue's "reuse the 025 object-store path" guardrail is honoured literally: the `ObjectStore` port moves
out of `ArtifactsModule` into a shared `ObjectStoreModule` and gains exactly one method (idempotent
`delete`), because 025's own comment says deletion was deferred as "a deploy-time concern per the spec's
scope boundary" — and this feature is the change of that boundary.

**One migration. One new timeline event type. No new runtime dependency. No real media or STT credential.
Ships default-OFF.**

Deliberately out of scope (spec §Out of scope): browser capture and playback UI, real SFU/STT adapters,
transcribing stored audio, range requests, a separate audio bucket, org-deletion key sweeping, and
per-participant consent withdrawal.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: **No new package.** Existing `libs/voice` (pure, jest); NestJS 11 (`VoiceModule`,
`IncidentsModule`, `SessionAuthGuard`, `PoliciesGuard`); the existing `@aws-sdk/client-s3` adapter behind
025's `ObjectStore` port; `@nestjs/schedule` (already used by `SloEvaluatorService`, `McpSweepService`,
`DomainClaimService`); `@nestjs/throttler` (already globally registered); the existing Redis connection for
a best-effort single-flight lock; Prisma + `withTenant` from `@landfall/persistence`.
**Storage**: one migration — `0027_voice_recordings`: the `voice_recordings` table (tenant-scoped,
`FORCE ROW LEVEL SECURITY`), an additive nullable `organizations.voice_retention_days`, and a
`SECURITY DEFINER` tenant-id-only discovery routine mirroring `landfall_list_slo_tenant_ids` (0012). Audio
bytes go to the **existing** artifacts bucket under a distinct key prefix.
**Testing**: Jest unit specs in `libs/voice` for the pure recording model (allow-list, caps, key layout,
retention clamping, monotone-descending expiry, expiry evaluation) with zero I/O and an injected clock; a
structural guardrail spec (no signing API, no bytes on a logger, one object-store binding, no media/STT
credential); a Testcontainers integration spec `apps/core-api/test/integration/voice-recording.integration-spec.ts`
covering capture, cross-tenant refusal, sweep, idempotent re-sweep, 410-after-expiry, retention clamping and
descend-only, admin gating, and a simulated store failure. `voice.integration-spec.ts` and
`voice-streaming.integration-spec.ts` must pass **unmodified** (SC-010).
**Target Platform**: Linux containers (AWS `dev`/`prod` via 035, Fly.io, K8s), **multi-instance** — the
sweep is safe on N replicas by construction, with the lock as an optimization only.
**Project Type**: Web application — NestJS backend + React SPA in one monorepo. **No `apps/web` work in this
feature** (spec §Out of scope 1).
**Performance Goals**: no wall-clock SLA is asserted; timing assertions on shared CI runners prove nothing.
The gating claims are structural and state-based (bytes absent, ledger terminal, event present, exactly one).
**Constraints**: 1 migration; default-OFF; 0 new runtime dependencies; 0 real credentials (GR-003); 0 changes
to `voice.segment` payloads (GR-005); existing voice unit + integration specs unmodified (SC-010); no
presigned URL anywhere (SC-007); no representable "keep forever" value (SC-008).
**Scale/Scope**: caps of 8 MiB/chunk and 512 MiB/recording; hourly sweep over one partial index
(`expires_at WHERE deleted_at IS NULL`); upload throttled at 120/60 s per caller.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — still passing.*

- **I. Buy/Adopt Over Build — Core-Only**: **PASS.** research.md §1 records the evaluation per capability
  area with what was rejected and why. **Nothing infra-shaped is built**: byte storage is the already-adopted
  S3-compatible store behind 025's port (LocalStack in dev/CI); scheduling is `@nestjs/schedule`; the
  single-flight lock is the existing Redis with the exact `SloBurnRateCache.acquireTick` shape; tenant
  isolation is Postgres RLS; rate limiting is `@nestjs/throttler`; the cross-tenant discovery routine copies
  an existing migration. **Rejected with reasons**: Postgres `bytea` for media; a second S3 client (the
  issue's guardrail forbids it); a media SaaS (a new processor for the most sensitive artifact — GR-003);
  Temporal/BullMQ/K8s `CronJob` for one idempotent hourly delete loop; **S3 Object Lifecycle rules as the
  enforcement mechanism** (research §3 — per-tenant windows don't fit prefix rules, LocalStack's expiration
  is undependable so the guarantee would be untestable, and a lifecycle rule can't let the API answer
  "expired" rather than "missing"; retained as a documented deploy-time backstop at the platform ceiling);
  a magic-byte sniffing library; reusing `libs/artifacts`' `checkUploadPolicy` (widening it would silently
  admit audio through the *artifact* endpoint, which has no consent gate — the port is shared, the policy is
  not). What is built is the Landfall-specific rule set: consent-time retention that only descends, and
  ledger-before-bytes ordering.
- **II. Security & Multi-Tenant Isolation First**: **PASS**, and this is the principle the feature exists to
  serve. Ships **default-OFF** with the routes *unregistered* rather than guarded (research §9, feature 040
  precedent). Every route sits on the existing `SessionAuthGuard` + `PoliciesGuard` chain — member for
  capture and playback, **admin** for retention configuration and immediate expiry — with the actor always
  taken from the verified session, never a body. The ledger is `FORCE ROW LEVEL SECURITY` with the standard
  tenant policy; the object key carries tenant and incident and is derived **entirely** from server-side
  values, so no client string reaches it (FR-009). Content types are deny-by-default; caps **refuse rather
  than truncate**. A cross-tenant request gets a **byte-identical** not-found and causes no object-store read
  (FR-015 — the enumeration-oracle rule feature 043 established). No presigned URL, no public object, no
  bucket policy change, no bucket name in any response (FR-013/SC-007). Consent is the unchanged 020b gate,
  re-derived from the timeline on every call. No new secret is introduced, read, or required.
- **III. Built for Scale & Statelessness From Day One**: **PASS.** The feature holds **no in-process state at
  all** — the ledger is the state, so any replica handles any request identically and there is no session
  affinity to lose. The sweep is idempotent by construction (delete is idempotent; the ledger transition is
  conditional on `deleted_at IS NULL`), so N replicas converge; the Redis lock reduces duplicated work and
  is **never relied on for correctness**, degrading to "run anyway" on a Redis outage exactly as the SLO
  evaluator does. Uploads are chunked, so no request buffers a whole recording. The sweep scans one partial
  index rather than folding timelines — deliberately avoiding the O(n) full-tenant scan feature 047 removed.
  The cross-tenant enumeration goes through a `SECURITY DEFINER` tenant-id-only routine because a bare
  cross-tenant read under the least-privilege `landfall_app` role returns **zero rows, not all rows** — the
  exact bug migration 0012 was written to fix, and one that would here manifest as a retention policy that
  silently never runs (research §5).
- **IV. Event-Sourced Truth & Immutable Auditability**: **PASS.** Consent, the retention terms consented to,
  and the eventual disposal are all on the incident timeline: two additive payload extensions and one new
  event type, appended through `IncidentsService.appendEvent` / `appendSystemEvent` — the one audited,
  optimistic-concurrency path — so actor, ordering and audit are unchanged. The ledger is explicitly **not**
  claimed as truth: the timeline remains the record of what happened and under what terms, and the ledger is
  authoritative only for "do these bytes still exist", which is an observed fact about an external store
  that no append-only log can answer (research §4). Nothing about the incident's history lives only in the
  ledger. Audio bytes never enter a timeline payload (GR-004).
- **V. Human-in-the-Loop for State-Changing Actions**: **PASS.** No agent proposes or executes anything here;
  audio is **data** and is never interpreted, transcribed, or placed on an agent's input path (GR-001) —
  auto-transcription is explicitly out of scope because it needs the human-gated STT adapter and a second
  consent story. The one automatic state change is *deletion*, and gating it on human approval would invert
  the guardrail: the automatic direction is the safe one, it was consented to at capture time with the
  window stated, and requiring a click means audio accumulates whenever nobody clicks — the precise failure
  the issue names. What **is** human-gated is the unsafe direction: lengthening retention is
  administrator-only and cannot exceed a platform ceiling, and no input represents "keep forever".
- **VI. Monorepo & Framework Discipline (NestJS)**: **PASS.** Pure, I/O-free, clock-injected model in
  `libs/voice/src/recording.ts` (the same shape as `stream.ts` and `media.ts`); orchestration in the existing
  `apps/core-api/src/voice/` module; the object-store seam promoted to a shared `ObjectStoreModule` rather
  than duplicated. Framework building blocks used rather than reinvented — Guards for authz, `@Throttle` for
  rate limiting, `@Cron` for the sweep, Prisma + `withTenant` for tenancy, `@nestjs/config` for settings. No
  new Nx project, no new app.
- **VII. Spec-Driven, Test-Backed Delivery**: **PASS.** spec → clarify (9 recorded decisions, none escalated)
  → plan → tasks, with 13 measurable success criteria. Contracts are published in [contracts/](./contracts/)
  per Principle VII's "published contracts are authoritative". The hard guarantees are asserted against real
  infrastructure (Testcontainers) rather than mocks, because the two that matter most — RLS isolation and
  "the bytes are actually gone" — are precisely the ones a mock would report as passing. The dev
  `DATABASE_URL` is a superuser and RLS is inert there, which is why isolation is asserted in the
  Testcontainers suite and not on dev.

**Complexity Tracking**: two additions warrant justification and neither is a principle deviation.

| Addition | Why it is necessary | Simpler alternative rejected because |
|---|---|---|
| A new table (`voice_recordings`) | The sweep's question is cross-tenant and the "do the bytes exist" question is not answerable from an append-only log | Projecting from the timeline means folding every incident in every tenant hourly (the O(n) scan 047 removed), and cannot represent a partially-completed deletion (research §4) |
| A new timeline event type (`voice.recording_expired`) | "The audio for this incident no longer exists" is a fact about the incident with no other home; a postmortem reader should see it rather than infer it from silence | Silence, or ledger-only state — leaves the incident record claiming audio exists when it does not. Feature 048 avoided new event types for a different reason (partials are *not* facts); a completed disposal is |

## Project Structure

### Documentation (this feature)

```
specs/051-voice-recording-retention/
├── spec.md              # feature specification (issue #124)
├── plan.md              # this file
├── research.md          # decisions + rejected alternatives + Principle I evidence
├── data-model.md        # table, column, routine, key layout, payload deltas, pure model
├── quickstart.md        # drive capture → playback → expiry locally against LocalStack
├── contracts/
│   ├── voice-recording-api.md         # capture + playback
│   └── voice-retention-admin-api.md   # retention config + immediate expiry
└── tasks.md             # dependency-ordered tasks
```

### Source Code (repository root)

```
libs/voice/src/
├── recording.ts         # NEW: audio allow-list, chunk policy, object key, retention math
├── events.ts            # MODIFIED: + VOICE_EVENT_TYPES.RECORDING_EXPIRED; recording payload builders
├── types.ts             # MODIFIED: + VoiceRecording / RetentionLimits shapes
├── media.ts             # UNCHANGED (consent gate untouched — GR-002)
├── stt.ts               # UNCHANGED
├── stream.ts            # UNCHANGED (GR-005)
├── correlate.ts         # UNCHANGED
└── index.ts             # MODIFIED: export ./recording

libs/voice/test/
├── recording.spec.ts            # NEW: pure model, adversarial inputs, injected clock
├── recording-guardrails.spec.ts # NEW: structural — no signing API, no bytes logged, mock-only
└── voice.spec.ts, stt.spec.ts, media.spec.ts, stream*.spec.ts   # UNCHANGED (must pass as-is)

libs/config/src/
├── config.schema.ts     # MODIFIED: + VOICE_AUDIO_ENABLED + 4 retention/cap settings
└── app-config.service.ts# MODIFIED: + voiceAudio getter (shape mirrors `artifacts`)

libs/persistence/prisma/
├── schema.prisma        # MODIFIED: + VoiceRecording model; Organization.voiceRetentionDays
└── migrations/0027_voice_recordings/migration.sql   # NEW

apps/core-api/src/
├── object-store/object-store.port.ts   # MOVED from artifacts/ + `delete(key)`
├── object-store/s3-object-store.ts     # MOVED from artifacts/ + DeleteObjectCommand
├── object-store/object-store.module.ts # NEW: shared provider module
├── artifacts/artifacts.module.ts       # MODIFIED: import ObjectStoreModule instead of providing
├── artifacts/artifacts.service.ts      # MODIFIED: import path only (no behaviour change)
├── voice/voice-recording.service.ts    # NEW: ledger, capture, playback, expireOne
├── voice/voice-retention.service.ts    # NEW: @Cron sweep + single-flight + admin settings
├── voice/voice-recording.controller.ts # NEW: capture + playback (member-gated)
├── voice/voice-retention.controller.ts # NEW: retention config + expire (admin-gated)
├── voice/voice.service.ts              # MODIFIED: start/stop mint + close the ledger row
└── voice/voice.module.ts               # MODIFIED: conditional registration on VOICE_AUDIO_ENABLED

apps/core-api/test/integration/
├── voice-recording.integration-spec.ts # NEW
├── voice.integration-spec.ts           # UNCHANGED (must pass as-is — SC-010)
└── voice-streaming.integration-spec.ts # UNCHANGED (must pass as-is — SC-010)
```

**Structure Decision**: the existing split is preserved exactly — pure, deterministic, I/O-free model in
`libs/voice`; orchestration, authz and persistence in `apps/core-api/src/voice/`. Capture/playback and
retention/administration are separate services and separate controllers because they sit behind **different
permission levels** (member vs admin); collapsing them would put an admin-only operation one decorator away
from a member-gated class. The object-store seam is promoted to its own module because two features now bind
it. No new Nx project.

## Implementation phases

### Phase 1 — pure recording model (`libs/voice/src/recording.ts`)

The allow-list, `checkAudioChunkPolicy`, `recordingObjectKey`, `effectiveRetentionDays`, `computeExpiresAt`,
`descendOnly`, `isExpired`. Total, clock-injected, no I/O. Nothing else can be built correctly until the
retention arithmetic and the key layout are right, and neither needs a database.

### Phase 2 — foundational: schema + shared object store + config

Migration `0027` (table + RLS + partial index + `SECURITY DEFINER` routine + the organization column),
Prisma model, `ObjectStoreModule` extraction with `delete`, and the five config settings with
`VOICE_AUDIO_ENABLED` defaulting to `false`. Blocking for both user stories.

### Phase 3 — capture (US1, P1)

`recording/start` mints the ledger row and stamps the payload; the audio upload route allocates atomically
then writes; `recording/stop` closes the row. The atomic allocation carries the cap check, so there is no
window between checking and incrementing.

### Phase 4 — retention sweep (US1, P1 — the other half of the same unit)

`VoiceRetentionService` with an hourly `@Cron`, the `SECURITY DEFINER` tenant enumeration, `withTenant` per
tenant, and `expireOne()` in the normative order: bytes → ledger → timeline. Redis single-flight copied in
shape from `SloBurnRateCache`.

### Phase 5 — playback (US2, P1)

List and per-chunk fetch, member-gated, proxied. Expiry evaluated at read time so playback is refused
independently of the sweep. Byte-identical not-found for cross-tenant; 410 for expired.

### Phase 6 — retention administration (US3, P2)

`GET`/`PATCH /o/:slug/voice/retention` and the immediate-expire route, admin-gated. `PATCH` applies the
descend-only rule to existing rows and reuses `expireOne()` for immediacy.

### Phase 7 — integration + guardrail proof

`voice-recording.integration-spec.ts`, the structural guardrail spec, and confirmation that the two existing
voice integration specs and every existing `libs/voice` unit spec pass **unmodified**.

## Risks

| Risk | Mitigation |
|---|---|
| The sweep silently no-ops in production because a cross-tenant read under `landfall_app` returns zero rows under FORCE RLS | This has already happened once in this repo (the SLO evaluator, migration 0012). The `SECURITY DEFINER` discovery routine is shipped in the same migration, and SC-005 is asserted in Testcontainers — not on dev, where the superuser `DATABASE_URL` makes RLS inert and the bug invisible |
| Bytes are stored that no ledger row references, so nothing ever deletes them | Ledger allocation strictly precedes the object write (FR-006); SC-012 asserts it with an injected store failure |
| A crash mid-sweep marks audio deleted while it still exists — a false privacy claim | Normative order: bytes, then ledger, then timeline (FR-018). A crash leaves the row not-deleted and the next tick retries |
| Someone later adds a presigned-URL "convenience" endpoint | SC-007 asserts structurally that no signing API is referenced anywhere in the feature, so the addition fails a test rather than passing review |
| Enabling the flag in an environment starts capturing speech unexpectedly | Default-OFF with the routes **unregistered**; the flag is also the documented emergency stop. `quickstart.md` states what enabling means before it says how |
| The new event type perturbs an existing projection | A task asserts an incident carrying `voice.recording_expired` projects byte-identically to one without it, and SC-010 pins both existing voice integration specs unmodified |
| Audio shares the artifacts bucket, so a bucket-level misconfiguration exposes both | Recorded in spec §Accepted limitations 1 with the separate-bucket option; isolation is by key prefix exactly as 025 designed, and the recommended lifecycle backstop is documented in `quickstart.md` |
| Retention is quietly lengthened on audio already consented to under a shorter window | Structurally impossible: the update is `LEAST(expires_at, …)` and `descendOnly` is a pure function with its own unit test (SC-009) |
