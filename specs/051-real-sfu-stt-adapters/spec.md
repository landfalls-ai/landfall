# Feature Specification: Real SFU + STT adapters for voice (020 production wiring)

**Feature Branch**: `autopilot/slot-1` (spec id `051-real-sfu-stt-adapters`)
**Created**: 2026-08-07
**Status**: Draft (spec + plan + tasks only; not implemented)
**Input**: GitHub issue #125 — "Real SFU + STT adapters for voice (020 production wiring)", filed
from `specs/NEXT-SPEC.md` follow-up #2, labelled `validated:accepted` / `priority:p2` and marked
**HUMAN-GATED**.

## Why this exists

Feature 020 shipped war-room voice with **only** simulated plumbing, deliberately:

- `SimulatedMediaServerAdapter` mints a token literally prefixed `sim.` pointing at
  `wss://simulated.local/rtc`. No client can join anything with it.
- `MockSttAdapter` turns a list of **text** utterances into a transcript. It has never seen audio.

So today an organization that wants voice in a real incident cannot have it, and the code says so in
its own comments ("A real adapter (e.g. LiveKit) is a human-gated follow-up that needs SFU
credentials via the feature-018 wizard"). This feature builds those two real adapters and the
per-organization credential path that feeds them — **without the implementing agent ever holding,
provisioning, or committing a real credential**. A human turns it on by entering their own
credentials in the existing integrations wizard; until they do, dev and every unconfigured
organization keep exactly today's simulated behaviour.

### The finding that shapes the whole scope

The issue asks for adapters "behind the existing `MediaServerAdapter` / `SttAdapter` ports". Reading
those ports as shipped:

| Port | Signature as shipped | Can a real engine implement it? |
|---|---|---|
| `MediaServerAdapter.issueToken` | **sync**, returns `VoiceRoomToken` | **Almost.** A real SFU token is a locally-signed JWT — no network needed — but the vendor SDK's signer is async. One additive widening fixes this. |
| `SttAdapter.transcribe` | **sync**, takes `utterances: SttUtterance[]` (i.e. **text**) | **No.** A real engine takes audio bytes and is inherently async. |
| `StreamingSttAdapter.push` | **sync**, takes a text chunk, returns events | **No.** A real streaming engine is a duplex websocket carrying audio frames. |

This is not a defect — 020/048 built exactly what they said they built ("text is the stand-in for
audio"). But it means "implement the real adapter behind the existing port" is *literally* impossible
for STT. This spec therefore honours the issue's intent (same port family, same mock-default rule,
same provenance contract, credentials via the wizard) and records the two port changes it needs, and
it **scopes real-time streaming audio out** rather than half-building a duplex audio transport. See
"Out of scope" below.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — An organization's members actually join a voice room (Priority: P1)

An administrator opens **Settings → Integrations**, picks **LiveKit**, and enters their own LiveKit
server URL, API key and API secret. Landfall verifies the credentials against their LiveKit server
*before* saving anything. From then on, any member who opens the war room's voice panel and requests
a room token gets a **real** token for a real room on their own LiveKit deployment, scoped to that
one incident. Every organization that has configured nothing keeps getting the simulated token, and
dev is untouched.

**Why this priority**: it is the half of the issue that is genuinely end-to-end usable on its own.
Voice becomes real for a configured organization without any transcription work existing yet.

**Independent Test**: configure a LiveKit connection against an in-test simulated LiveKit server;
call `POST /o/:slug/incidents/:id/voice/token`; assert the returned token is a real signed JWT whose
claims name exactly this incident's room and this caller's identity, that `simulated` is `false`,
and that the simulated LiveKit server accepts it. Then delete the connection and assert the same
call returns the `sim.` token again, byte-shaped as before.

**Acceptance Scenarios**:

1. **Given** an organization with no LiveKit connection, **When** a member requests a voice token,
   **Then** they receive the existing simulated token with `simulated: true` and
   `url: "wss://simulated.local/rtc"` — unchanged from today.
2. **Given** an administrator submitting LiveKit credentials that the LiveKit server rejects,
   **When** they save, **Then** the save is refused with the provider's reason and **nothing is
   persisted** — not the row, not the secret.
3. **Given** an organization with exactly one verified LiveKit connection, **When** a member
   requests a voice token for incident X, **Then** the token grants join on room
   `{slug}:{incidentId}` only, with publish/subscribe but **no** administrative grant, expires
   within the configured TTL, carries the caller's verified session subject as its identity, and
   the response's `url` is the organization's own configured server URL with `simulated: false`.
4. **Given** an organization with **two** LiveKit connections and a request that names neither,
   **When** a member requests a token, **Then** the request is refused (409) with an `ambiguous`
   reason naming both candidates — never a guess, and never a silent downgrade to the simulated
   adapter.
5. **Given** a request naming a LiveKit connection that has been deleted, **When** a member requests
   a token, **Then** the request is refused (409) `unknown-connection` — never repointed at whatever
   connection remains.
6. **Given** two organizations each with their own LiveKit connection, **When** each requests a
   token, **Then** the two tokens are signed with two different secrets and name two different
   server URLs; neither can be verified with the other's secret.

---

### User Story 2 — Recorded audio becomes a real transcript on the incident timeline (Priority: P2)

An administrator configures a **Whisper** connection — either their own self-hosted
OpenAI-compatible Whisper server (base URL only, no credential) or a hosted provider (base URL +
API key). A member with an active, consented recording uploads a bounded chunk of audio to the war
room; Landfall transcribes it through that organization's own endpoint and appends the resulting
diarized-by-uploader segments to the incident timeline as ordinary `voice.segment` events, sourced
with `engine` provenance. Nothing downstream changes: the summary projection, the postmortem voice
section, the vetting surface and the MCP brief all already consume `voice.segment`.

**Why this priority**: it is the second half of the issue and is independently valuable, but it is
useless in a room nobody can join, and it depends on the same credential-resolution machinery US1
builds.

**Independent Test**: configure a Whisper connection against an in-test simulated OpenAI-compatible
transcription server; start a consented recording; POST base64 audio; assert `voice.segment` events
appear on the timeline with the transcribed text verbatim, the language the server reported, ms
offsets derived from the server's segment times, and `provenance.engine` naming the Whisper adapter.

**Acceptance Scenarios**:

1. **Given** an organization with no Whisper connection, **When** a member uploads audio, **Then**
   the request is refused (409 `transcription_not_configured`) — Landfall never substitutes the mock
   and never invents transcript text for audio it did not transcribe.
2. **Given** a configured Whisper connection and **no** active recording, **When** a member uploads
   audio, **Then** it is refused (409 `recording_not_active`) — the existing 020b consent gate,
   re-derived from the timeline, applies to this new path from birth.
3. **Given** an active consented recording and a configured connection, **When** a member uploads a
   Hebrew-language clip, **Then** the appended segments carry the text **verbatim** (no
   normalization, no translation, no interpretation) and the language the engine reported.
4. **Given** an audio payload above the size cap or with an unsupported content type, **When** it is
   uploaded, **Then** it is **refused with a distinct reason** and **never truncated** — a truncated
   transcript line is a falsified record.
5. **Given** a successful transcription, **When** the request completes, **Then** the audio bytes
   exist nowhere afterwards: not in Postgres, not in the object store, not in a log line.
6. **Given** the organization's Whisper endpoint is unreachable or returns an error, **When** a
   member uploads audio, **Then** the failure surfaces as a failure and **no** `voice.segment` is
   appended — a partial or fabricated transcript never reaches the timeline.

---

### User Story 3 — The operator can turn it on, and can prove the agent never did (Priority: P3)

A human operator follows a short runbook to enable real voice for one organization, and the
repository carries mechanical proof that no media/STT credential can enter the system any other way:
not from an environment variable, not from a checked-in default, not from a fallback.

**Why this priority**: it carries no runtime behaviour, but it is the requirement the issue is
actually gated on ("an agent may implement the adapters ... but must NOT provision or wire live
credentials"). It is last because it can only assert over code US1/US2 have written.

**Independent Test**: run the guardrail spec on a clean checkout; it passes. Introduce a
`process.env.LIVEKIT_API_SECRET` read anywhere in the voice or integrations path; it fails.

**Acceptance Scenarios**:

1. **Given** the repository at any commit, **When** the guardrail spec runs, **Then** it finds no
   media/STT credential read from `process.env` anywhere in the voice or integrations source, and no
   checked-in credential value.
2. **Given** the repository at any commit, **When** the existing
   `apps/core-api/src/voice/streaming-mock-only.spec.ts` runs **unmodified**, **Then** it passes —
   the streaming path still constructs only the mock and imports no STT provider SDK.
3. **Given** a fresh dev environment with no configuration at all, **When** the voice endpoints are
   exercised, **Then** the simulated media adapter and the mock text STT are what respond, with no
   error and no new required setting.

---

## Requirements *(mandatory)*

### Ports (`libs/voice`)

- **FR-001**: A **new** port `AudioSttAdapter` MUST be added: `transcribe(req: AudioSttRequest):
  Promise<VoiceTranscript>`, taking audio bytes + content type + a caller-supplied speaker label.
  It is **distinct from, and does not replace**, the existing `SttAdapter` (text, sync) or
  `StreamingSttAdapter` (text chunks, sync), both of which MUST remain byte-identical in behaviour.
  This mirrors the precedent 048 set when it added `StreamingSttAdapter` beside `SttAdapter`.
- **FR-002**: `MediaServerAdapter.issueToken` MUST be widened to return `VoiceRoomToken |
  Promise<VoiceRoomToken>`. `SimulatedMediaServerAdapter` MUST remain synchronous and its existing
  unit tests MUST pass unmodified.
- **FR-003**: A `LiveKitMediaServerAdapter` MUST implement `MediaServerAdapter`, minting a
  participant join token for room `{slug}:{incidentId}` with **least-privilege** grants (join,
  publish, subscribe, publish-data) and **no administrative grant**, identity = the caller's
  verified session subject, honouring the existing TTL default, and reporting `simulated: false`
  with the organization's own server URL.
- **FR-004**: A `WhisperAudioSttAdapter` MUST implement `AudioSttAdapter` against the
  OpenAI-compatible transcription contract (`POST {baseUrl}/audio/transcriptions`, multipart,
  `response_format=verbose_json`), mapping the engine's per-segment second offsets to the port's
  millisecond offsets and carrying the engine-reported language through verbatim. When the engine
  reports no language, and only then, the existing `detectLang` supplies one.

### Integration adapters + wizard (`libs/integrations`)

- **FR-005**: A `livekit` integration adapter MUST be registered with capability `media` and a
  config schema of `url` (required), `apiKey` (required), `apiSecret` (**secret**, required). Its
  `verify()` MUST prove authentication against the caller's own LiveKit server through the
  framework's injected `fetchImpl`.
- **FR-006**: A `whisper` integration adapter MUST be registered with capability `transcription` and
  a config schema of `baseUrl` (required), `apiKey` (**secret**, optional — a self-hosted server
  needs none), `model` (optional, defaulted). Its `verify()` MUST prove the transcription endpoint
  is reachable and accepts the credentials, using a payload synthesized in code (no checked-in
  audio fixture).
- **FR-007**: The `Capability` union MUST be widened with `media` and `transcription`. The widening
  MUST be purely additive — existing capability filtering behaviour is unchanged.
- **FR-008**: Both new providers MUST be added to the existing **verify-before-save** set, so a
  credential the provider refuses is never persisted (feature 046 FR-027).
- **FR-009**: `IntegrationsService` MUST expose a typed, four-outcome connection resolution
  (`ok` / `not-configured` / `ambiguous` / `unknown-connection`) reusing the existing
  `resolveConnection`. The existing private `configWithSecrets` MUST become a thin wrapper that
  collapses the three non-`ok` outcomes exactly as it does today — **no behaviour change** to any
  existing caller, asserted by the existing tests passing unmodified.

### Credential resolution + fail-closed behaviour (`apps/core-api`)

- **FR-010**: The voice **token** endpoint MUST resolve the caller's organization's `livekit`
  connection: `ok` → a real LiveKit token; `not-configured` → **the simulated token, unchanged**;
  `ambiguous` or `unknown-connection` → **refused (409) with the reason**, never a guess and never a
  silent downgrade.
- **FR-011**: The voice **audio transcription** endpoint MUST resolve the `whisper` connection:
  `ok` → transcribe; `not-configured` → **refused (409 `transcription_not_configured`)**;
  `ambiguous` / `unknown-connection` → refused (409) with the reason. It MUST **never** fall back to
  a mock transcript, because there is no mock that can transcribe audio and inventing text would
  falsify the timeline.
- **FR-012**: A new endpoint `POST /o/:slug/incidents/:incidentId/voice/transcribe-audio` MUST exist,
  member-gated by the same guard chain as every other voice route, accepting base64-encoded audio in
  a JSON body (the same transport feature 025 uses for artifacts, so the existing body-parser limit
  already accommodates it and `main.ts` needs no change).
- **FR-013**: The `speaker` of every segment produced from an audio upload MUST be the **verified
  session subject** of the uploader — never taken from the request body, never inferred from the
  transcript text. (Whisper does not diarize; see "Known limitations".)
- **FR-014**: Uploaded audio bytes MUST be transcribed in-request and discarded. They MUST NOT be
  written to Postgres, to the object store, or to any log line, and no `recordingKey` is produced.
- **FR-015**: Transcript text remains **untrusted DATA** (constitution IV/V, the 020a rule): stored
  verbatim, never parsed, classified, translated, normalized, or able to trigger an action.
- **FR-016**: Every appended segment MUST carry provenance naming the real engine and
  `mode: 'batch'`, so a reader can always tell a real transcript from a mock one.
- **FR-017**: No media or STT credential may be read from the environment, from a checked-in
  default, or from any source other than the organization's own stored connection. There is
  deliberately **no** process-wide fallback.
- **FR-018**: Secret values MUST never be returned by any read API (inherited from 018/041; asserted
  for the two new providers).
- **FR-019**: Resolution MUST be tenant-keyed end to end, so a token minted for organization A can
  never carry organization B's room, URL, or signing secret.
- **FR-020**: The audio endpoint MUST be rate-limited well below the streaming chunk route — it is a
  human-frequency, egress-and-compute-bearing action, not a high-frequency one.
- **FR-021**: The audio endpoint MUST enforce a decoded size cap and a content-type allow-list, and
  MUST **refuse** an over-cap or unsupported payload rather than truncating or transcoding it.
- **FR-022**: The consent gate MUST apply to the audio endpoint: refused unless the incident's
  timeline shows an active recording (a `voice.recording_started` with no later
  `voice.recording_stopped`), re-derived on every call so it holds on any replica.
- **FR-023**: **Zero migrations and zero new timeline event types.** Connections ride the existing
  `integration_configs` table (`(tenant, integration, connection)`, migration `0022`); transcripts
  ride the existing `voice.segment`.
- **FR-024**: Health checking, staleness, the stale-integration email, and connection removal MUST
  work for the two new providers through the existing machinery, with no bespoke wiring.

### Guardrails (the issue's HUMAN-GATED condition)

- **GR-001**: The implementing agent MUST NOT provision, obtain, enter, or commit any real LiveKit
  or STT credential. Every credential in the repository after this feature is a value the *test*
  generates or a documented throwaway constant belonging to an ephemeral in-test server.
- **GR-002**: The default in dev and in every unconfigured organization MUST remain the simulated
  media adapter + the mock text STT, requiring no new setting to be set.
- **GR-003**: `apps/core-api/src/voice/streaming-mock-only.spec.ts` MUST pass **unmodified**.
- **GR-004**: A guardrail spec MUST assert statically that no media/STT credential is read from the
  environment anywhere in the voice or integrations source.

## Key entities

- **LiveKit connection** — one organization's `(url, apiKey, apiSecret)`, stored as an
  `integration_configs` row + a secret-manager entry, addressed by `(tenant, 'livekit',
  connectionId)`. Several may exist (several LiveKit deployments); two unnamed ones is an
  `ambiguous` refusal, never a guess.
- **Whisper connection** — one organization's `(baseUrl, apiKey?, model?)`, stored the same way
  under `'whisper'`. `apiKey` is optional precisely so a self-hosted server needs **no credential at
  all** — which is also the cheapest path for an operator wanting to try this feature.
- **Voice room token** — the existing `VoiceRoomToken`, now with `simulated: false`, a real signed
  token and the organization's own `url`. Shape unchanged.
- **Audio upload** — transient. Base64 bytes + content type in a request body; never an entity that
  outlives the request.
- **`voice.segment`** — unchanged. The only durable output of this feature.

## Out of scope (deliberate, with reasons)

1. **Real-time streaming audio STT.** `StreamingSttAdapter` is a sync, text-chunk port; a real
   streaming engine is a duplex websocket carrying audio frames from the browser. Building that
   transport is a larger feature than this issue, and attempting it is what would force
   `streaming-mock-only.spec.ts` to be weakened. Follow-up, named explicitly.
2. **Room recording / egress to object storage + retention.** Getting the *room's* mixed or
   per-track audio out of LiveKit needs LiveKit Egress, an S3 target, a retention policy and a PII
   posture. It is the 020b follow-up and stays open. This feature transcribes audio the **client**
   hands it, and stores none of it.
3. **Multi-speaker diarization.** See "Known limitations".
4. **The `apps/web` voice panel.** No UI change is specified; every acceptance scenario is
   demonstrable over the REST API. Consistent with how 048 bounded its web slice.
5. **Extending the consent gate to the pre-existing batch *text* endpoints.** 048 recorded that
   asymmetry as a known follow-up; this feature does not change it, so "the batch path still works
   unchanged" keeps holding exactly.
6. **An entitlement/packaging gate.** Voice is not packaged as premium; nothing here touches
   `libs/entitlements`.
7. **Enabling any of this on the live `dev` environment.** That needs a human with credentials.

## Known limitations (recorded, not hidden)

- **Whisper does not diarize.** The OpenAI-compatible transcription contract returns text and
  timings, not speakers. Every segment from an audio upload is therefore attributed to the
  **uploader**, which is honest for a per-participant client-side capture and wrong for a room mix.
  Room-mix attribution is naturally solved by the out-of-scope Egress work (per-track recording
  yields one track per participant, and the speaker comes free) — not by guessing here.
- **Offsets are per-upload, not per-recording.** Segment `startMs`/`endMs` are relative to the
  uploaded clip. The existing `orderSegments((startMs, seq))` projection already tolerates this;
  wall-clock correlation across many uploads is an Egress-era concern.
- **Verification proves authentication, not authorization.** As with the AWS `GetCallerIdentity`
  choice in 046, a passing health check means the credentials are accepted — not that they can do
  everything the product will later ask for.

## Success Criteria *(mandatory)*

- **SC-001**: With **zero** configuration, every existing voice behaviour is byte-identical to
  today: the simulated token, the mock text transcription, the summary projection. Demonstrated by
  the existing voice unit + integration suites passing **unmodified**.
- **SC-002**: A configured organization receives a token that a **simulated LiveKit server verifies
  with that organization's own secret** and whose claims name exactly one room — this incident's.
- **SC-003**: A token minted for organization A fails signature verification against organization
  B's secret, and names B's room in no claim.
- **SC-004**: Two unnamed connections for the same provider produce an `ambiguous` refusal on both
  the token and the audio path; a named-but-deleted connection produces `unknown-connection`. Zero
  code paths produce a guess.
- **SC-005**: Audio uploaded with an active consented recording produces `voice.segment` events
  whose text is byte-identical to what the simulated engine returned — including Hebrew, mixed
  script, emoji, and instruction-shaped text, which is recorded and never acted on.
- **SC-006**: A failing or unreachable transcription endpoint appends **zero** timeline events.
- **SC-007**: Credentials that the provider refuses are never persisted — asserted by reading the
  store after a failed `configure`.
- **SC-008**: `apps/core-api/src/voice/streaming-mock-only.spec.ts` passes **unmodified**.
- **SC-009**: A static scan finds no media/STT credential read from `process.env`, and no credential
  value, anywhere in `libs/voice`, `libs/integrations`, or `apps/core-api/src/voice`.
- **SC-010**: `libs/persistence/prisma/schema.prisma` is unchanged, no migration is added, and
  `VOICE_EVENT_TYPES` still has exactly three members.
- **SC-011**: An operator following `quickstart.md` can enable real voice for one organization using
  only the existing Integrations UI/API — no redeploy, no environment variable, no code change.

## Assumptions

- The organization brings its **own** LiveKit deployment (self-hosted or LiveKit Cloud) and its own
  Whisper-compatible endpoint. Landfall hosts neither and provisions neither.
- Node ≥ 22 (per `package.json` `engines`), so `fetch`, `FormData` and `Blob` are available without
  a dependency.
- The existing 12 MiB JSON body-parser limit (raised for feature 025 artifacts) is the ceiling the
  audio cap must sit under, so no `main.ts` change is needed.
- `integration_configs` migration `0022` (feature 046) is applied wherever this runs.
