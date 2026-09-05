# Feature Specification: Audio Recording Egress + Retention for Voice

**Feature Branch**: `autopilot/slot-1` (spec authored unattended by the autopilot planning agent; implementation branch to be cut from this spec)
**Created**: 2026-08-03
**Status**: Implemented and merged — the `voice_recordings` ledger (migration `0027`) is in `libs/persistence/prisma/schema.prisma`, and `specs/NEXT-SPEC.md` records it as DELIVERED. Ships default-OFF (`VOICE_AUDIO_ENABLED=false`); default-OFF is not the same as unbuilt. The "not implemented" this line used to carry was stale; corrected 2026-09-05.
**Input**: GitHub issue [#124](https://github.com/pickjonathan/landfall/issues/124) — "Audio recording egress + retention for voice (020b follow-up)", filed from `specs/NEXT-SPEC.md` follow-up #3, `priority:p2`, `validated:accepted`, pre-validated by the owner.

## Why now

Feature 020b shipped the consent-gated recording **lifecycle**: `POST .../voice/recording/start` refuses
without `consent === true` and appends `voice.recording_started`; `.../stop` appends
`voice.recording_stopped`. What it does not do is record anything. No audio byte has ever left a browser
into Landfall.

That gap is not merely incomplete — it is a **claim the product does not honour**. A participant who is
shown a consent prompt and clicks "yes, record this" reasonably believes audio is being captured, kept
somewhere, and eventually disposed of. Today the honest answer to all three is "no". The moment the first
real media adapter is wired (`NEXT-SPEC.md` follow-up #2, human-gated), audio will start arriving with no
storage contract, no access rule, and no expiry — and audio is the single most sensitive artifact this
platform would ever hold. A war-room recording contains customer names, credentials read aloud, unfiltered
speculation about blame, and the voices of people who are identifiable from the recording alone.

So this feature exists to make the storage contract true **before** there is anything real to store. The
posture it establishes is the one that has to hold later: bytes are tenant-scoped, reachable only through
the same guard that protects the incident, and **gone by default**.

## The problem this feature actually solves

Three properties, none of which exists today, and none of which is safe to add later:

1. **Egress with a home.** Audio has to land in an object store under a key that carries the tenant and the
   incident, and the platform has to know that it did — otherwise nothing can find it again to delete it.
2. **Access control that cannot be handed away.** Object stores make it trivially easy to mint a signed URL
   and be done. A signed URL is a bearer credential that outlives the session, is not revocable, and never
   passes the incident's authorization guard or the audit interceptor again. For audio, that is the wrong
   default forever.
3. **Expiry that is not optional.** "We'll add a lifecycle rule later" is how audio accumulates. Retention
   has to be decided at the moment consent is given, recorded where the participant can see it, and
   enforced by something the product can *prove* ran.

The load-bearing decision is that **the object store is not the record of what audio exists.** A durable,
tenant-scoped **recording ledger** row is created before a single byte is written, and it — not a bucket
listing, not a timeline scan — is what the expiry sweep reads. Bytes are written *after* the ledger has
already accounted for them, so the ledger can never under-count what exists. That direction is the whole
safety argument: an over-counting ledger issues a delete for a key that isn't there (harmless), while an
under-counting one leaves audio nobody will ever delete.

## Clarifications

### Session 2026-08-03

*(Run unattended by the autopilot planning agent; ambiguities resolved as informed decisions per
`.specify/autopilot/runbook.md` §Clarify. None is a genuine design-level fork with no reasonable default,
so none was escalated to `state.json.blockedOn`. Rejected alternatives are recorded in
[research.md](./research.md).)*

- **Q: Does this ship enabled?** → **A: No. Default-OFF (`VOICE_AUDIO_ENABLED=false`), and when off the
  audio routes are not registered at all.** This mirrors feature 040's `SELFMON_ENABLED` posture and is
  also the documented emergency stop. Merging a change that begins capturing human speech in every
  environment the moment it lands is not an acceptable default for this artifact class. With the flag off,
  `recording/start` behaves byte-for-byte as it does today — which is what lets the existing voice
  integration specs pass unmodified (SC-010).

- **Q: Where do the bytes go, given the issue's "reuse the 025 object-store path" guardrail?** →
  **A: Through the existing `ObjectStore` port, into the existing artifacts bucket, under a distinct key
  prefix `tenants/{tenantId}/incidents/{incidentId}/recordings/{recordingId}/{seq}{ext}`.** Feature 025's
  own design note says tenancy/incident isolation lives in the key prefix and never in the bucket; audio
  follows the same rule. The port is *extracted* from `ArtifactsModule` into a shared `ObjectStoreModule`
  so both features bind the same adapter rather than a second S3 client appearing. The port gains exactly
  one method — an idempotent `delete(key)` — because 025 explicitly declined to model deletion ("retention/
  lifecycle is a deploy-time concern per the spec's scope boundary") and this feature is precisely the
  change of that boundary. A **separate bucket** for audio was considered and is recorded in §Accepted
  limitations as a deploy-time option, not a code one: it adds no authorization boundary (the same IAM
  principal reads both) and would need its own Terraform, so choosing it here would be scope creep.

- **Q: Is retention enforced by S3 lifecycle rules or by the application?** → **A: By the application; a
  bucket lifecycle rule is a recommended deploy-time backstop, not the mechanism.** Three reasons, in
  order of weight: a per-organization retention window cannot be expressed as a small fixed set of prefix
  rules (the prefix contains a tenant id, not a duration); LocalStack's lifecycle expiration is not
  dependable in dev/CI, so the guarantee would be **untestable** in exactly the environment where every
  other guarantee in this repo is tested; and a lifecycle rule cannot tell the product *whether* the audio
  is gone, so playback could not answer "expired" instead of "missing".

- **Q: When is a recording's expiry decided?** → **A: At consent time.** `voice.recording_started` gains
  additive payload fields — `recordingId`, `retentionDays`, `expiresAt` — so the retention terms a
  participant consented to are written into the immutable log at the moment they consented, and cannot be
  reconstructed differently later. Computing expiry from the recording's **start** rather than its stop is
  deliberate: a war-room recording is bounded by a call, so the difference is immaterial, and a
  start-anchored value is knowable at the instant consent is given. An organization that later **shortens**
  its retention window moves not-yet-expired recordings earlier; one that **lengthens** it moves nothing.
  Retention is a ceiling that only ever descends.

- **Q: Signed/presigned URLs for playback?** → **A: Never. Bytes are proxied through the API.** A presigned
  URL escapes `PoliciesGuard`, escapes the global audit interceptor, survives session revocation, and is
  forwardable in a chat message. The accepted cost is API bandwidth and CPU on playback, which is bounded
  by the same caps that bound upload and is revisitable behind the same route without changing the contract.
  No object is ever made public and no bucket policy is touched.

- **Q: Why a new table rather than projecting the recording ledger from the incident timeline?** →
  **A: Because the expiry sweep must answer a cross-tenant question, and deletion is a fact about the
  object store that no log can answer.** Deriving "which audio, in any organization, is past its expiry"
  from timelines means folding every incident in every tenant on every tick — the exact O(n) full-scan
  problem feature 047 just removed. And "the bytes are gone" is not an event the incident *caused*; it is
  the observed outcome of a delete. The ledger is therefore explicitly **not** the source of truth about
  what happened (the timeline remains that, per Principle IV); it is authoritative for one narrow question
  the timeline cannot answer: **do these bytes still exist?**

- **Q: Does deleting audio need human approval (Principle V)?** → **A: No, and requiring it would invert
  the guardrail.** The approval gate exists so agents cannot change the world unattended. Here the
  automatic action is the *safe* direction, it was consented to at capture time with the window stated,
  and gating it on a human click means audio accumulates whenever nobody clicks — which is the precise
  failure mode the issue calls out ("audio must expire by default, not accumulate"). What *is* human-gated
  is the opposite: raising an organization's retention window, which is admin-only and cannot exceed a
  platform ceiling.

- **Q: Is the browser microphone-capture and playback UI in scope?** → **A: No — out of scope, named
  follow-up.** This is a backend + privacy contract; it is demonstrable end-to-end over the API with real
  audio bytes (`quickstart.md`) and by the Testcontainers integration suite. Capture also cannot be
  meaningfully exercised without the real media adapter, which is human-gated (`NEXT-SPEC.md` follow-up #2).
  Following the runbook's "spec a small slice well" instruction, `apps/web` is bounded out entirely rather
  than specced and left half-built.

- **Q: Is stored audio automatically transcribed?** → **A: No.** Wiring stored audio into the STT path
  needs the real STT adapter (human-gated) and would put a second, differently-consented producer on the
  transcript. `VoiceProvenance.recordingKey` already exists as the hook for it and stays unpopulated here,
  deliberately — populating it would change the `voice.segment` payload and break feature 048's SC-008
  byte-identical digest guarantee.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A consented recording's audio is captured, tenant-scoped, and expires on its own (Priority: P1)

A war room is open and a member starts recording with explicit consent. Audio is uploaded in chunks while
the call runs. Each chunk lands in the object store under a key that names the organization and the
incident. When the retention window passes, the audio is deleted without anyone doing anything, and the
incident's record says it happened.

**Why this priority**: capture and expiry are one indivisible unit. Shipping storage without enforced
expiry would create the accumulation the issue exists to prevent, and would be materially worse than the
current state of storing nothing.

**Independent Test**: start a consented recording, upload audio chunks, read them back byte-identically,
then advance the ledger's expiry into the past, run the sweep, and observe every chunk key gone from the
store, the ledger row marked deleted, and a `voice.recording_expired` event on the timeline.

**Acceptance Scenarios**:

1. **Given** an incident with an active consent-gated recording, **When** a member uploads an audio chunk of
   an allow-listed type, **Then** the chunk is stored under
   `tenants/{tenantId}/incidents/{incidentId}/recordings/{recordingId}/{seq}{ext}`, the ledger's chunk count
   and byte total advance, and the response returns the server-allocated sequence number.
2. **Given** an incident with **no** active recording (never started, or already stopped), **When** an audio
   chunk is uploaded, **Then** it is refused, **zero** bytes are written, and the ledger is unchanged.
3. **Given** a recording whose effective expiry has passed, **When** the retention sweep runs, **Then**
   every chunk object is deleted, the ledger row transitions to `deleted`, and exactly one
   `voice.recording_expired` event is appended by a system actor.
4. **Given** the sweep is run twice over the same expired recording, **When** the second pass completes,
   **Then** the end state is identical and there is still exactly **one** `voice.recording_expired` event.
5. **Given** a chunk whose content type is not on the audio allow-list, or which exceeds the per-chunk cap,
   or which would push the recording past its total cap, **When** it is uploaded, **Then** it is refused
   with a distinct status and **nothing is truncated** — a truncated recording is a falsified record.
6. **Given** `VOICE_AUDIO_ENABLED=false`, **When** any audio route is requested, **Then** the route does not
   exist, and `recording/start` behaves exactly as it did before this feature.

---

### User Story 2 - Playback is restricted to members of that incident, and answers "expired" honestly (Priority: P1)

A member of the incident lists its recordings and plays one back. A member of a different organization —
even one holding the exact recording id — gets nothing, and learns nothing from the difference. A member
asking for audio that has already expired is told it expired, not that it never existed.

**Why this priority**: unguarded playback of stored audio is not shippable, and storage nobody can reach is
not a feature. This is the second half of the same indivisible unit as US1.

**Independent Test**: store a recording in organization A; fetch it as an A member (bytes match), as a B
member (byte-identical 404 with no object-store read), and after expiry as an A member (410 Gone).

**Acceptance Scenarios**:

1. **Given** a stored recording, **When** a member of its incident fetches a chunk, **Then** the bytes are
   returned byte-identically with the **declared** content type recorded at upload — never a store-sniffed
   guess — and with caching disabled.
2. **Given** a recording belonging to organization A, **When** a member of organization B requests it by
   its exact id, **Then** the response is a 404 whose body is **byte-identical** to the 404 for a
   nonexistent id, and the object store is **not** read at all.
3. **Given** a recording whose bytes have been deleted by the sweep, **When** a member of its incident
   requests it, **Then** the response distinguishes "expired" (410) from "unknown" (404).
4. **Given** any playback request, **When** the response is inspected, **Then** it contains no signed URL,
   no object-store endpoint, and no bucket name.
5. **Given** a recording, **When** a member lists the incident's recordings, **Then** each entry reports its
   start, stop, chunk count, byte total, content type, effective expiry, and state — and no storage key.

---

### User Story 3 - An administrator tunes the retention window, within a ceiling, and can expire audio now (Priority: P2)

An organization administrator sets how long war-room audio is kept. They can shorten it below the platform
default and lengthen it up to — never past — a platform maximum. They can also expire one recording
immediately, and the audio is gone when the call returns.

**Why this priority**: the platform default (30 days) already satisfies the issue's "enforced and
configurable" requirement for enforcement; per-organization tuning and immediate expiry are the
configurability half and are separable from the storage core.

**Independent Test**: set an organization's retention to 7 days and observe a new recording stamped with a
7-day window; attempt to set it above the platform maximum and observe refusal; shorten it and observe an
existing recording's effective expiry move earlier; lengthen it and observe nothing move; call immediate
expiry and observe the bytes gone before the response returns.

**Acceptance Scenarios**:

1. **Given** an organization with no retention setting, **When** a recording starts, **Then** it is stamped
   with the platform default window.
2. **Given** an administrator sets retention above the platform maximum, **When** the request is made,
   **Then** it is refused — there is **no input** that produces an unbounded or never-expiring recording.
3. **Given** an existing recording expiring in 30 days, **When** the organization's retention is shortened
   to 7 days, **Then** that recording's effective expiry moves earlier; **When** it is lengthened to 90
   days, **Then** that recording's expiry does **not** move.
4. **Given** a non-administrator member, **When** they attempt to change retention or expire a recording,
   **Then** they are refused.
5. **Given** an administrator expires a recording immediately, **When** the call returns, **Then** the bytes
   are already deleted, the ledger says `deleted`, and `voice.recording_expired` is on the timeline — via
   the **same** code path the scheduled sweep uses.

---

### Edge Cases

- **A recording is started and abandoned** (the tab closes; `recording/stop` never arrives). The ledger row
  still carries an expiry stamped at start, so the sweep collects it regardless of state. Expiry is
  unconditional — it does not depend on a clean stop.
- **The object store is down during upload.** The ledger has already allocated the sequence number and the
  byte total when the write fails, so the ledger over-counts. The sweep later issues a delete for a key
  that does not exist, which is a no-op. Audio is never left invisible to the sweep.
- **The sweep crashes between deleting bytes and marking the row.** The row remains not-deleted, the next
  tick retries, deletes already-absent keys (no-op), and converges. The order — bytes, then ledger, then
  timeline — is chosen so a crash never marks audio deleted while it still exists.
- **Two replicas run the sweep at the same time.** Both converge to the same state; the ledger transition
  is conditional on the row not already being deleted, so exactly one `voice.recording_expired` is
  appended. A best-effort single-flight lock reduces duplicate work but is never relied on for correctness.
- **The retention setting is changed mid-recording.** The timeline keeps the terms consented to; the ledger
  carries the effective (only-ever-shorter) expiry. The two are allowed to differ and the difference is
  meaningful, not a bug.
- **A second chunk declares a different content type from the first.** Refused — a mixed-codec recording is
  unplayable and signals a confused client.
- **An organization with recordings is deleted.** The ledger row is removed with the tenant, but the
  objects under its prefix are not swept. Recorded in §Accepted limitations, mirroring feature 041's
  identical open item for tenant secrets.

## Requirements *(mandatory)*

### Functional Requirements

**Enablement**

- **FR-001**: The audio surface MUST ship default-OFF (`VOICE_AUDIO_ENABLED=false`). When off, the audio
  upload, list, playback, retention-admin and immediate-expiry routes MUST NOT be registered, and
  `recording/start` MUST produce a payload identical to today's.
- **FR-002**: When off, the retention sweep MUST NOT run.

**Capture (US1)**

- **FR-003**: When enabled, `POST .../voice/recording/start` MUST mint a server-generated `recordingId`,
  create a recording ledger row, and include `recordingId`, `retentionDays` and `expiresAt` additively in
  the `voice.recording_started` payload.
- **FR-004**: An audio chunk MUST be accepted only when the incident's timeline shows a
  `voice.recording_started` with no later `voice.recording_stopped` **and** the active recording's id
  equals the requested `recordingId`. This is feature 020b's consent gate, re-derived from the timeline on
  every call and therefore replica-independent; no new consent concept is introduced and none is weakened.
- **FR-005**: The chunk's sequence number MUST be allocated **server-side**, atomically, from the ledger row
  — never taken from the request — so a client can neither overwrite an existing chunk nor create a gap.
- **FR-006**: The ledger MUST be updated to account for a chunk **before** its bytes are written, so the
  ledger can never report fewer bytes than exist in the store.
- **FR-007**: Content type MUST be validated against a deny-by-default audio allow-list, fixed at the
  recording's first chunk; a later chunk declaring a different type MUST be refused.
- **FR-008**: A chunk exceeding the per-chunk byte cap, or one that would push the recording past its total
  byte cap, MUST be **refused**, never truncated.
- **FR-009**: The object key MUST be derived entirely from server-side values (tenant id, incident id,
  recording id, allocated sequence, allow-listed extension). No client-supplied string may contribute to it.
- **FR-010**: `POST .../voice/recording/stop` MUST record the recording's stop time, final chunk count and
  byte total on both the ledger and the `voice.recording_stopped` payload.
- **FR-011**: The audio upload route MUST carry a rate limit appropriate to a chunked upload, distinct from
  the global throttle.

**Playback (US2)**

- **FR-012**: Listing and playback MUST sit behind the existing member gate on the voice controller — the
  same guard chain that protects the incident, with the actor always taken from the verified session.
- **FR-013**: Playback MUST proxy bytes through the API. The system MUST NOT mint presigned URLs, MUST NOT
  make any object public, and MUST NOT expose a bucket name, object key or store endpoint in any response.
- **FR-014**: Playback MUST serve the **declared, validated** content type recorded at upload, never a type
  sniffed from the store, and MUST disable caching.
- **FR-015**: A recording id that is unknown, or belongs to a different incident or organization, MUST
  produce a byte-identical "not found" response, and MUST NOT cause an object-store read.
- **FR-016**: A recording of *this* incident whose bytes have been deleted MUST produce a distinct "gone"
  response rather than "not found".

**Retention (US1 + US3)**

- **FR-017**: Every recording MUST have a non-null effective expiry from the moment it is created. No code
  path may produce a recording without one.
- **FR-018**: A scheduled sweep MUST, at least hourly, delete the bytes of every recording past its
  effective expiry — in **every** organization — then mark the ledger row deleted, then append
  `voice.recording_expired` to the incident's timeline as a system actor. The order is normative.
- **FR-019**: The sweep MUST be idempotent: repeated passes converge to the same state and append exactly
  one `voice.recording_expired` per recording.
- **FR-020**: The sweep MUST enumerate tenants through a narrowly-scoped, tenant-id-only database routine
  and then re-enter row-level security per tenant, because a bare cross-tenant read under the
  least-privilege application role returns zero rows rather than all rows.
- **FR-021**: The sweep MUST expire a recording regardless of whether it was cleanly stopped.
- **FR-022**: The effective retention window for a new recording MUST be the organization's setting when
  present, otherwise the platform default, clamped to the platform maximum in all cases.
- **FR-023**: An administrator MUST be able to read and set the organization's retention window. A value
  below the minimum or above the platform maximum MUST be refused. Clearing it MUST restore the platform
  default.
- **FR-024**: Changing an organization's retention MUST move the effective expiry of not-yet-expired
  recordings **only earlier**, never later.
- **FR-025**: An administrator MUST be able to expire one recording immediately, through the same code path
  the scheduled sweep uses, with the bytes deleted before the response returns.

**Guardrails**

- **GR-001**: Audio bytes are **data**. They MUST NOT be interpreted, transcribed, summarized, or placed on
  any agent's input path by this feature.
- **GR-002**: Consent gating is unchanged. No path introduced here captures audio for a conversation
  feature 020b would not already permit to be recorded.
- **GR-003**: No real media-server or speech-to-text credential is read or required. The only object store
  wired is the existing S3-compatible adapter, which targets LocalStack in dev/CI.
- **GR-004**: Audio bytes MUST NOT appear in any log line, timeline payload, error message, or audit record.
  Only counts, ids, sizes and content types may be recorded.
- **GR-005**: The transcript paths (batch 020c and streaming 048) MUST be untouched. `voice.segment`
  payloads MUST be byte-identical to today's.

### Key Entities

- **Recording** — one consent-gated capture span within one incident. Identified by a server-minted
  `recordingId`. Carries the terms it was consented under (retention window, stamped expiry), its current
  effective expiry, its content type, how many chunks and bytes it holds, whether it was cleanly stopped,
  and whether its bytes still exist. Tenant-scoped and row-level-security protected.
- **Audio chunk** — one contiguous slice of a recording's audio, addressed by `(recordingId, seq)` with a
  server-derived object key. Chunks are immutable once written and are only ever deleted as a whole
  recording.
- **Retention window** — a duration in days, resolved per organization within a platform-enforced ceiling,
  fixed into the record at consent time and thereafter only ever shortened.
- **Object store** — the adopted S3-compatible byte store reached through the existing port shared with
  feature 025. It holds bytes and answers nothing about ownership, scope, or expiry.

## Success Criteria *(mandatory)*

- **SC-001**: Audio uploaded during a consented recording is retrievable **byte-identically** by a member of
  that incident, and the stored key contains both the organization id and the incident id.
- **SC-002**: An upload attempted with no active recording, after stop, or against a mismatched recording id
  is refused and results in **zero** bytes written and **zero** ledger change.
- **SC-003**: A member of organization B receives a response byte-identical to the unknown-id response for
  organization A's recording, and the object store is **not** read.
- **SC-004**: 100% of recordings carry a non-null effective expiry at creation, enforced at the storage
  layer as well as in code — there is no state in which stored audio has no expiry.
- **SC-005**: After the sweep passes a recording's expiry, every chunk key is absent from the store, the
  ledger row reads `deleted`, `voice.recording_expired` is on the timeline, and playback answers "gone".
- **SC-006**: Two sweep passes over the same expired recording produce identical end state and exactly one
  `voice.recording_expired` event.
- **SC-007**: No response body, log line, timeline payload or audit record produced by this feature contains
  audio bytes, a signed URL, an object key, or a bucket name — asserted structurally over the new code, not
  only by example.
- **SC-008**: There is no input — API, configuration, or database value — that yields a recording with an
  unbounded or absent expiry.
- **SC-009**: Shortening an organization's retention moves not-yet-expired recordings' effective expiry
  earlier; lengthening it moves nothing.
- **SC-010**: `apps/core-api/test/integration/voice.integration-spec.ts` and
  `voice-streaming.integration-spec.ts` pass **unmodified**, and every existing `libs/voice` unit spec
  passes unmodified.
- **SC-011**: No real media or STT credential is read anywhere in the feature, and exactly one object-store
  adapter is bound across the whole application — asserted structurally.
- **SC-012**: With the object store injected to fail on write, the ledger never reports fewer chunks or
  bytes than the store actually holds.
- **SC-013**: With `VOICE_AUDIO_ENABLED=false`, none of the feature's routes exist, the sweep does not run,
  and the `voice.recording_started` payload is byte-identical to the pre-feature payload.

## Out of scope

Each of these is a deliberate exclusion with a reason, not an oversight.

1. **Browser microphone capture and a playback UI in `apps/web`.** The backend is independently
   demonstrable over the API with real audio bytes. Capture is also not meaningfully exercisable without
   the real media adapter, which is human-gated. Follow-up.
2. **A real media-server (SFU) recording adapter and a real STT adapter.** Both need external credentials;
   `NEXT-SPEC.md` follow-up #2 owns them and is explicitly human-gated. This feature must work with the
   simulated adapter and with audio pushed over the API.
3. **Transcribing stored audio.** Needs the real STT adapter, and would put a second producer on the
   transcript. `VoiceProvenance.recordingKey` remains the unpopulated hook for it.
4. **HTTP range requests / seeking within a chunk.** Chunks are individually addressable, which gives
   coarse seeking already. Byte-range support is additive behind the same route.
5. **Duration, waveform, or codec extraction; transcoding.** The platform stores and returns exactly the
   bytes it was given.
6. **A separate S3 bucket, cross-region replication, and object-lock/WORM settings for audio.** Deploy-time
   choices; the recommended lifecycle-rule backstop is documented in `quickstart.md` but is not the
   enforcement mechanism.
7. **Sweeping leftover object keys when an organization is deleted.** The same open item feature 041
   recorded for tenant secrets; it needs one deletion hook covering both and should be specced as such.
8. **Per-participant consent withdrawal mid-recording** (one person revoking while others continue).
   A genuine product question about what happens to already-captured audio containing that person's voice;
   it needs its own spec and a legal position, not an inferred default.

## Accepted limitations

Recorded plainly so they inform later work rather than surprising it.

1. **Audio shares the artifacts bucket.** Isolation is by key prefix, as feature 025 designed it. A separate
   bucket adds no authorization boundary but would reduce the blast radius of a bucket-level
   misconfiguration; it is a deployment change, listed in `quickstart.md`.
2. **Deletion lags expiry by up to one sweep interval** (≤ 1 hour). With day-granularity retention this is
   immaterial, and playback is *not* gated on the sweep — a recording past its effective expiry is refused
   at the read path immediately, so the lag affects bytes on disk, never access.
3. **Byte totals are advisory for billing purposes.** A failed object write leaves the ledger over-counting.
   The direction is chosen for safety, not for accounting accuracy.
4. **The immediate-expiry endpoint is administrator-scoped, not participant-scoped.** A participant who
   wants their own voice removed has no self-service path; see out-of-scope item 8.
5. **No audit of playback beyond the existing global audit interceptor.** Every fetch is recorded by the
   interceptor that records every request; there is no separate "who listened to what" report.

## Assumptions

- The organization's existing membership model governs who may play back audio; guests and agents inherit
  whatever the incident's member gate already grants them, unchanged by this feature.
- 30 days is a defensible default retention for incident audio and 90 days a defensible platform maximum;
  both are configuration, and the ceiling exists so no tenant can opt into indefinite retention.
- Chunked upload over the existing REST surface is sufficient; a dedicated streaming upload channel is not
  needed at these volumes.
- A war-room recording fits comfortably within a few hundred megabytes at speech bitrates.
