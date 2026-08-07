# Tasks — 051 Real SFU + STT adapters for voice

**Spec**: [`spec.md`](./spec.md) · **Plan**: [`plan.md`](./plan.md) · **Contracts**:
[`contracts/voice-provider-api.md`](./contracts/voice-provider-api.md) · **Issue**: #125

`[P]` = parallelizable (different files, no ordering dependency on a sibling `[P]`).
Every task names the file it touches. Story tags: `[F]` foundational, `[US1]`, `[US2]`, `[US3]`.

**Standing rule for every task below (GR-001)**: no real provider credential is obtained, entered,
or committed. Test secrets are generated per run with `randomBytes`.

---

## Phase 1 — Setup

- **T001** Add `livekit-server-sdk` to the workspace (`pnpm add -w livekit-server-sdk`) and confirm
  `pnpm nx run voice:typecheck` and `pnpm nx run voice:test` still pass with a trivial import.
  **If it cannot load under the repo's CommonJS `ts-jest`/webpack toolchain after one reasonable
  attempt**, take research R1's pre-decided fallback: remove the dependency and implement the mint
  with `node:crypto` in T004, documenting the claim format inline. Either outcome is acceptable —
  do **not** stop on this. Record the choice in `.specify/autopilot/decisions.md` (T031).

---

## Phase 2 — Foundational (blocks US1 and US2)

- **T002** `[F]` `libs/voice/src/media.ts` — widen `MediaServerAdapter.issueToken` to
  `VoiceRoomToken | Promise<VoiceRoomToken>`. Leave `SimulatedMediaServerAdapter` synchronous.
  **Gate**: `libs/voice/test/media.spec.ts` passes **unmodified**.
- **T003** `[F]` `libs/voice/src/stt.ts` — add the `AudioSttRequest` shape and the `AudioSttAdapter`
  port (`transcribe(req): Promise<VoiceTranscript>`), with a header comment stating it is
  **distinct from and does not replace** `SttAdapter`/`StreamingSttAdapter` (the 048 precedent).
  Leave `SttAdapter`, `MockSttAdapter` and `detectLang` untouched.
  **Gate**: `libs/voice/test/stt.spec.ts` and `stream.spec.ts` pass **unmodified**.
- **T004** `[P] [F]` `libs/integrations/src/types.ts` — widen `Capability` with `'media'` and
  `'transcription'`. Purely additive; no change to `describe()` filtering.
  **Gate**: `libs/integrations/test/integrations.spec.ts` passes unmodified.
- **T005** `[F]` `apps/core-api/src/integrations/integrations.service.ts` — add the public
  `resolveIntegrationConfig(slug, integrationId, connectionId?)` returning the four-outcome union
  from `contracts/voice-provider-api.md` §4, built on the existing `resolveConnection` +
  `store.get`. Refactor the private `configWithSecrets` into a thin wrapper that collapses the three
  non-`ok` statuses to `undefined` and logs the same warning.
  **Gate — this is the important one**: every existing Slack/PagerDuty/comms test passes
  **unmodified**. Fail-closed behaviour must be preserved exactly: a secrets-backend error still
  **propagates** (no `catch`, no `?? {}`).
- **T006** `[F]` `apps/core-api/src/integrations/integrations.service.ts` (spec) — unit test for
  `resolveIntegrationConfig` covering all four outcomes and asserting the secrets-backend error
  propagates rather than collapsing to `not-configured`.

---

## Phase 3 — US1: real LiveKit room tokens (P1) 🎯 MVP

### Library

- **T007** `[US1]` `libs/voice/src/livekit.ts` — the pure token mint: claims per
  `data-model.md` §6 (`iss` = apiKey, identity = verified subject, `nbf`/`exp`, `video.room` =
  `{slug}:{incidentId}`, `roomJoin`/`canPublish`/`canSubscribe`/`canPublishData`), and **no**
  `roomAdmin`/`roomList`/`roomCreate` on a participant token. Plus a separate
  `mintLiveKitAdminToken(config, { ttlMs })` carrying `roomList` **only**, for the health check.
- **T008** `[US1]` `libs/voice/src/livekit.ts` — `LiveKitMediaServerAdapter implements
  MediaServerAdapter`: `id = 'livekit'`, `simulated = false`, `issueToken` returns the real token,
  the connection's own `url`, and the existing TTL default.
- **T009** `[US1]` `libs/voice/src/index.ts` — export the new symbols.
- **T010** `[US1]` `libs/voice/test/livekit.spec.ts` — verify the minted JWT's **signature** with the
  test-generated secret and assert: exact claim set; room is exactly this incident's; identity is
  the passed subject; `exp` honours the TTL; **no administrative grant is present** (assert the
  absence explicitly — a least-privilege claim nobody tests is a claim); the admin token carries
  `roomList` and nothing else; and two different secrets produce tokens that fail cross-verification
  (SC-003).

### Wizard adapter

- **T011** `[P] [US1]` `libs/integrations/src/livekit-adapter.ts` — `LiveKitIntegrationAdapter`:
  `capabilities: ['media']`, schema `url`/`apiKey`/`apiSecret` (secret) per the contract, and
  `verify()` calling `ListRooms` through `ctx.fetchImpl` with a 60-second admin token. Map outcomes
  to `HealthResult` per the contract's table (401/403 distinguished from other non-2xx).
- **T012** `[US1]` `libs/integrations/src/index.ts` — export it.
- **T013** `[US1]` `apps/core-api/src/integrations/integrations.service.ts` — register the adapter in
  the registry and add `'livekit'` to `VERIFY_BEFORE_SAVE`.

### core-api wiring

- **T014** `[US1]` `apps/core-api/src/voice/voice.module.ts` — import `IntegrationsModule`
  (`IntegrationsService` is already exported). **Check for a module cycle** and, if one exists,
  resolve it the way `IntegrationsModule` already resolves its own (provide the narrow dependency
  directly rather than importing the cycle-closing module) — record which was needed.
- **T015** `[US1]` `apps/core-api/src/voice/voice.service.ts` — `issueToken` becomes async and
  resolves the organization's `livekit` connection per the contract's resolution table:
  `ok` → `LiveKitMediaServerAdapter`; `not-configured` → the existing `SimulatedMediaServerAdapter`
  (**unchanged output**); `ambiguous`/`unknown-connection` → 409 carrying the reason. Accept an
  optional `connectionId`.
- **T016** `[US1]` `apps/core-api/src/voice/voice.controller.ts` — pass the optional `connectionId`
  through and `await` the token. No guard change.

### Tests

- **T017** `[US1]` `apps/core-api/src/voice/voice-providers.spec.ts` — an in-process **simulated
  LiveKit server** (`node:http`, port 0) that verifies the admin token's signature and answers
  `ListRooms`. Assert the full resolution table: no connection → the byte-identical simulated token
  (SC-001); one connection → a real token the simulated server accepts (SC-002); two unnamed →
  409 `ambiguous` naming both candidates; named-but-deleted → 409 `unknown-connection` (SC-004).
- **T018** `[US1]` same file — **tenant isolation**: two organizations, two connections, two
  secrets; assert each token verifies only under its own organization's secret and names only its
  own `url` and room (SC-003, FR-019).
- **T019** `[P] [US1]` `libs/integrations/test/voice-provider-adapters.spec.ts` — the LiveKit wizard
  adapter: schema shape, `apiSecret` declared `secret`, and each `verify()` outcome (2xx / 401 /
  500 / transport error) against an injected fake fetch.
- **T020** `[US1]` `apps/core-api/src/integrations/…` (spec) — verify-before-save: a `configure`
  whose `verify()` fails persists **nothing**, asserted by reading the store afterwards (SC-007).

**US1 checkpoint**: a configured organization gets real, joinable tokens; an unconfigured one is
byte-identical to today. Independently shippable.

---

## Phase 4 — US2: audio → transcript on the timeline (P2)

### Library

- **T021** `[US2]` `libs/voice/src/whisper.ts` — `WhisperAudioSttAdapter implements AudioSttAdapter`:
  `POST {baseUrl}/audio/transcriptions`, multipart via `FormData`/`Blob`,
  `response_format=verbose_json`, optional `Authorization: Bearer`, optional `model` and `lang`
  hint. Map the response per `data-model.md` §5 — seconds→ms, **text verbatim**, engine language
  wins over `detectLang`, `confidence` omitted, no `utteranceId`. Defensive shapes: missing
  `segments[]` → one segment spanning `duration`; missing `duration` → one segment at `startMs: 0`;
  empty `segments[]` → **zero** segments (never one empty segment).
- **T022** `[US2]` `libs/voice/src/index.ts` — export it. Add `synthesizeSilentWav(durationMs)` (a
  valid header + zero samples, deterministic, no fixture file) for the health check.
- **T023** `[US2]` `libs/voice/test/whisper.spec.ts` — an in-process simulated OpenAI-compatible
  server. Assert: the multipart body and auth header the adapter sends; verbatim round-trip of
  Hebrew, mixed script, emoji and **instruction-shaped text** (recorded, never acted on — FR-015);
  seconds→ms mapping; all three defensive shapes; and that a non-2xx or unparseable response
  **throws** rather than returning a partial transcript.

### Wizard adapter

- **T024** `[P] [US2]` `libs/integrations/src/whisper-adapter.ts` —
  `WhisperIntegrationAdapter`: `capabilities: ['transcription']`, schema
  `baseUrl`/`apiKey` (secret, **optional**)/`model`, and `verify()` posting the synthesized silent
  WAV through `ctx.fetchImpl`. Export it (`index.ts`) and register it + add `'whisper'` to
  `VERIFY_BEFORE_SAVE` in `integrations.service.ts`.
- **T025** `[P] [US2]` `libs/integrations/test/voice-provider-adapters.spec.ts` — extend with the
  Whisper adapter: `apiKey` is **not** required (the self-hosted case saves with no credential);
  `verify()` outcomes; the synthesized WAV is a valid RIFF header.

### Endpoint

- **T026** `[US2]` `apps/core-api/src/voice/voice.service.ts` — `transcribeAudio(...)`, in this
  order: (1) validate the body — base64, allow-listed `contentType`, decoded ≤ 5 MiB, **refuse
  never truncate**; (2) re-derive the consent gate from the timeline; (3) resolve the `whisper`
  connection (`not-configured` → 409 `transcription_not_configured`, never a mock); (4) transcribe;
  (5) append each segment through the existing audited `append` path with `speaker` = the verified
  session subject and provenance `{ engine, mode: 'batch' }`. A provider failure appends **zero**
  events and surfaces as 502. Audio bytes are never written or logged (FR-014).
  **Consent is checked before any byte leaves the process** — a refused upload must not reach the
  organization's provider.
- **T027** `[US2]` `apps/core-api/src/voice/voice.controller.ts` — `POST transcribe-audio`, existing
  guard chain, `@HttpCode(201)`, `@Throttle` well below the 600/60s chunk route (30/60s).
  **No `speaker` field is read from the body.**
- **T028** `[US2]` `apps/core-api/src/voice/voice-providers.spec.ts` — end-to-end over the service
  with a simulated Whisper server: not-configured → 409; no active recording → 409
  `recording_not_active`; happy path → `voice.segment` events with verbatim Hebrew text and the
  engine's language (SC-005); over-cap → 400 `audio_too_large` with nothing appended; bad content
  type → 400; provider error → 502 with **zero** events appended (SC-006); and that the summary
  projection picks the segments up with no change to `VoiceService.summary`.

**US2 checkpoint**: real transcripts land on the timeline; the batch text path and the streaming
path are untouched.

---

## Phase 5 — US3: guardrails + operator runbook (P3)

- **T029** `[US3]` `apps/core-api/src/voice/no-voice-credentials.spec.ts` — static assertions over
  `libs/voice/src`, `libs/integrations/src` and `apps/core-api/src/voice` (same `grep`-over-source
  technique as `streaming-mock-only.spec.ts`): no `process.env.(LIVEKIT_|WHISPER_|OPENAI_)` read
  anywhere; no `apiSecret`/`apiKey` assigned a string literal outside a test; and — as a sanity
  anchor so the spec cannot pass vacuously — the two adapters *are* constructed somewhere (SC-009).
- **T030** `[US3]` confirm `apps/core-api/src/voice/streaming-mock-only.spec.ts` passes
  **unmodified** and commit no change to it (SC-008). If it fails, the scope has drifted into
  streaming/Egress — stop and re-read the spec's "Out of scope".
- **T031** `[US3]` `specs/051-real-sfu-stt-adapters/quickstart.md` is already written; verify its
  commands against the implemented routes and correct any drift.

---

## Phase 6 — Polish & gate

- **T032** `pnpm nx run-many -t typecheck` and `pnpm nx run-many -t test` — both green.
- **T033** Confirm SC-010 mechanically: `git diff --stat` shows no change to
  `libs/persistence/prisma/schema.prisma`, no new file under `libs/persistence/prisma/migrations/`,
  and `VOICE_EVENT_TYPES` still has three members.
- **T034** Append a block to `.specify/autopilot/decisions.md`: the LiveKit vs mediasoup/Janus
  choice; SDK vs hand-rolled mint (**and which one T001 actually took**); the new-port-beside-the-old
  decision; the asymmetric not-configured behaviour (simulate for media, refuse for audio) and why;
  no-cache; streaming deliberately excluded. Plus the carried risks: Whisper has no diarization, no
  real-LiveKit verification exists yet, and offsets are per-upload.

---

## Dependencies

```
T001 → T007
T002,T003 → T007,T008,T021
T004 → T011,T024
T005 → T006,T015,T026
T007 → T008,T010,T011
T008 → T015
T011,T012,T013 → T017
T014,T015 → T016,T017,T018
T021,T022 → T023,T024,T026
T024 → T025,T026
T026 → T027,T028
(US1 = T007–T020)  (US2 = T021–T028)  (US3 = T029–T031)
T029,T030 → after both stories
T032–T034 last
```

## Parallel opportunities

- **T004** alongside **T002/T003** (different libraries).
- **T011** (wizard adapter) alongside **T014/T015** (core-api wiring) once T007 lands.
- **T019** and **T025** are the same file — write T019 first, extend in T025.
- **T021/T023** (Whisper library) can start as soon as T003 lands, in parallel with all of US1.

## Definition of done

Every checkbox in issue #125 is satisfied, and:

- [x] SFU adapter implements the existing `MediaServerAdapter` port, verified against a simulated
      LiveKit server that **checks our signature** (T010, T017)
- [x] STT adapter implements the (new, beside-the-old) audio port, verified against a simulated
      OpenAI-compatible server (T023, T028)
- [x] Credentials flow through the 018/046 wizard and **nothing else** — asserted statically (T029)
- [x] Simulated/mock paths remain the default in dev, with no new required setting (T017, SC-001)
- [x] `streaming-mock-only.spec.ts` passes unmodified (T030)
- [x] Zero migrations, zero new timeline event types (T033)
- [x] `typecheck` + `test` green (T032) — `pnpm nx run-many -t typecheck` and `-t test` both green
      across all 34 projects. NOTE: the autopilot's broader `verify` gate additionally runs
      `web:test:e2e`, which is RED — confirmed PRE-EXISTING and unrelated (two `apps/web` visual-tour
      assertions fail on a runtime `TypeError` when rendering the war room page; reproduced
      byte-for-byte on the base commit with this feature's changes stashed out; `apps/web` has zero
      diff in this feature). See `.specify/autopilot/decisions.md` and `state.json.blockedOn`.
