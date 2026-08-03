---
description: "Task list for feature 049 — audio recording egress + retention for voice"
---

# Tasks: Audio Recording Egress + Retention for Voice (feature 049)

**Input**: Design documents from `/specs/049-voice-recording-retention/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/voice-recording-api.md](./contracts/voice-recording-api.md), [contracts/voice-retention-admin-api.md](./contracts/voice-retention-admin-api.md)

**Tests**: REQUIRED. Constitution Principle VII, plus the issue's four acceptance boxes (tenant-scoped
storage, enforced + configurable retention, access-controlled playback, consent still required). Every
success criterion SC-001…SC-013 has a named task below.

**Ordering that matters**:

- **Phase 2 is pure and I/O-free** — the retention arithmetic and the key layout. It must be green before
  anything is wired, because it is the only place the feature's arithmetic can be tested exhaustively with
  an injected clock and no infrastructure.
- **Phase 4 (capture) and Phase 5 (sweep) are one shippable unit.** Do not merge capture without expiry:
  storing audio with no enforced disposal is materially worse than storing nothing, and is the exact
  outcome the issue exists to prevent.
- **Two orderings are normative and must not be "optimized"**: on upload, the ledger is advanced **before**
  the object write; on expiry, bytes are deleted **before** the ledger is marked, which is **before** the
  timeline event. Both are argued in research §6 and both are asserted by tests.

**Non-negotiable throughout**: ships default-OFF; no new runtime dependency; no presigned URL anywhere; no
real media/STT credential; `voice.segment` payloads byte-identical; no edit to any existing voice test.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency)
- **[Story]**: US1 / US2 / US3, or blank for shared phases

---

## Phase 1: Setup (Shared)

- [ ] **T001** Confirm the surface this spec assumes is still what it is before touching it:
      `apps/core-api/src/artifacts/object-store.port.ts` still declares only `put`/`get`/`exists`;
      `s3-object-store.ts` still resolves its client from `config.awsClientConfig` with `forcePathStyle`;
      `apps/core-api/src/voice/voice.service.ts` still has `startRecording`/`stopRecording`, the private
      `append()` retry helper, and `isRecordingActive()`; `libs/voice/src/events.ts` still exports
      `VOICE_EVENT_TYPES` with exactly three members. If any differs, reconcile the plan before writing code.
- [ ] **T002** [P] Enumerate every existing consumer of the recording events before extending their
      payloads: `grep -rn "recording_started\|recording_stopped\|VOICE_EVENT_TYPES" --include='*.ts'
      --include='*.tsx' apps libs`. Expected: `libs/voice`, `apps/core-api/src/voice/`, and 048's
      `isRecordingActive`. Any consumer that reads the payload by exact shape invalidates the
      "additive-only" claim in data-model §5 and must be reconciled first.
- [ ] **T003** [P] Confirm `@nestjs/schedule` and `@aws-sdk/client-s3` are already dependencies of
      `apps/core-api` (they are, per `apps/core-api/package.json`) so this feature adds **zero** packages.
      If either is missing, stop — a new dependency needs a Principle I entry in research.md.

---

## Phase 2: Foundational — the pure recording model (Blocking) — US1

*No other phase may start before this is green. No database, no object store, no clock, no `process.env`.*

- [ ] **T004** [US1] Create `libs/voice/src/recording.ts` with the deny-by-default audio allow-list
      `AUDIO_CONTENT_TYPES` and `extForAudioType(ct)` (data-model §4). `extForAudioType` returns `null` for
      anything off the list — **no `.bin` fallback**, unlike `libs/artifacts`' `extForContentType`, because
      here an unknown type is a refusal and not a stored file.
- [ ] **T005** [US1] In `recording.ts`, implement `checkAudioChunkPolicy({ contentType, size,
      existingContentType }, caps)` returning the same `{ ok } | { ok: false, code, reason }` shape as
      `checkUploadPolicy` so the controller's status mapping is familiar. Codes: `empty`, `chunk_too_large`,
      `recording_too_large`, `unsupported_type`, `type_mismatch` (FR-007/FR-008). Total — no throw path.
- [ ] **T006** [US1] In `recording.ts`, implement `recordingObjectKey(tenantId, incidentId, recordingId,
      seq, ext)` per data-model §4: the same `[^A-Za-z0-9_-] → _` sanitizer `libs/artifacts/src/storage-key.ts`
      applies on every path component, and a 6-digit zero-padded `seq` so lexicographic order equals numeric
      order. **No client-supplied string may be a parameter** (FR-009).
- [ ] **T007** [US1] In `recording.ts`, implement the retention arithmetic: `RETENTION_DEFAULTS`,
      `effectiveRetentionDays(orgSetting, limits)` (NULL ⇒ default, always clamped to `[min, max]`, total —
      cannot return an out-of-range or absent value), `computeExpiresAt(startedAtIso, days)` (start-anchored,
      research §7), `descendOnly(currentIso, candidateIso)` (returns the earlier — the FR-024 monotone rule
      as a pure function), and `isExpired(expiresAtIso, nowIso)`. **Clock injected, never `Date.now()`.**
- [ ] **T008** [US1] Extend `libs/voice/src/events.ts`: add `VOICE_EVENT_TYPES.RECORDING_EXPIRED =
      'voice.recording_expired'` and payload builders for the three recording payloads (data-model §5).
      The `recording_started` / `recording_stopped` builders MUST emit the new fields **only when a
      `recordingId` is supplied**, so the disabled-flag payload is byte-identical to today's (FR-001/SC-013).
      Add the recording/limits types to `libs/voice/src/types.ts` and `export * from './recording'` in
      `index.ts`. Do **not** touch `segmentPayload` (GR-005).
- [ ] **T009** [US1] Unit-test the pure model in `libs/voice/test/recording.spec.ts`: every allow-list entry
      and a representative refusal; each policy code including the type-mismatch case; key layout including
      a crafted `..`-bearing id and the zero-pad; retention clamping at both bounds and for NULL; expiry
      arithmetic across a DST boundary; `descendOnly` in both directions and when equal; `isExpired` at the
      exact boundary. **Injected clock, zero I/O.** (SC-004, SC-008, SC-009)

---

## Phase 3: Foundational — schema, shared object store, configuration (Blocking)

*Blocking for US1, US2 and US3. Independent of Phase 2 and may proceed in parallel with it.*

- [ ] **T010** Write `libs/persistence/prisma/migrations/0027_voice_recordings/migration.sql` per
      data-model §1–§3: the `voice_recordings` table with every column, `CHECK` constraint and FK; the
      `expires_at NOT NULL` constraint (the storage-layer half of SC-004/SC-008); `ENABLE`+`FORCE ROW LEVEL
      SECURITY` with the standard `tenant_isolation` policy; the four indexes including the **partial**
      `(expires_at) WHERE deleted_at IS NULL`; the additive nullable `organizations.voice_retention_days`.
      Mirror 0017's file structure and comment style exactly.
- [ ] **T011** In the same migration, add `landfall_list_expiring_voice_recording_tenant_ids(cutoff
      timestamptz)` — `SECURITY DEFINER`, `STABLE`, `SET search_path = public`, returning **only** tenant
      ids, granted to `landfall_app` — copying `landfall_list_slo_tenant_ids` (0012) including its
      explanatory comment. **This is not optional plumbing**: without it the sweep silently returns zero rows
      under the least-privilege production role and the retention policy never runs, which is the exact bug
      0012 was written to fix (research §5, FR-020).
- [ ] **T012** [P] Add the `VoiceRecording` model and `Organization.voiceRetentionDays` to
      `libs/persistence/prisma/schema.prisma`, matching the migration column-for-column, and run
      `pnpm nx run persistence:db:generate`.
- [ ] **T013** [P] Add the five settings to `libs/config/src/config.schema.ts` — `VOICE_AUDIO_ENABLED`
      (**default `false`**), `VOICE_RETENTION_DAYS_DEFAULT` (30), `VOICE_RETENTION_DAYS_MAX` (90),
      `VOICE_MAX_AUDIO_CHUNK_BYTES` (8 MiB), `VOICE_MAX_RECORDING_BYTES` (512 MiB) — with the comment block
      explaining that audio reuses `ARTIFACTS_BUCKET` under a distinct key prefix and that no new bucket
      setting exists. Add a `voiceAudio` getter to `app-config.service.ts` mirroring the `artifacts` getter.
- [ ] **T014** Extract the object-store seam (research §2): move `object-store.port.ts` and
      `s3-object-store.ts` from `apps/core-api/src/artifacts/` to `apps/core-api/src/object-store/`, add
      `object-store.module.ts` providing `{ provide: ObjectStore, useClass: S3ObjectStore }` and exporting
      `ObjectStore`, and update `ArtifactsModule` to import it instead of providing it. Update the import in
      `artifacts.service.ts`. **No behaviour change to artifacts** — `artifacts.integration-spec.ts` must
      pass unmodified.
- [ ] **T015** Add `delete(key): Promise<void>` to the `ObjectStore` port and implement it in
      `S3ObjectStore` with `DeleteObjectCommand`, **idempotent**: a `NoSuchKey`/`NotFound` is success, not an
      error. Rewrite the port's doc comment, which currently says "no delete — retention/lifecycle is a
      deploy-time concern per the spec's scope boundary"; this feature is the change of that boundary.
      Deliberately do **not** add a listing method (research §2).

---

## Phase 4: US1 — capture (Priority: P1) 🎯 MVP part 1 of 2

**Goal**: a consented recording's audio lands in the object store, tenant-scoped, with the ledger already
accounting for it.

**Independent test**: start a consented recording, upload chunks, read them back byte-identically, and
confirm the key contains the organization and incident ids.

- [ ] **T016** [US1] Create `apps/core-api/src/voice/voice-recording.service.ts` with `startRecording`
      support: given an active-consent start, mint a `recordingId`, compute the effective retention from the
      organization's setting via `effectiveRetentionDays`, and insert the ledger row inside `withTenant`
      with a non-null `expires_at`. Refuse (409 `recording_already_active`) when a recording is already
      active on this incident.
- [ ] **T017** [US1] Wire `VoiceService.startRecording` / `stopRecording` to the ledger (data-model §5):
      when audio is enabled, stamp `recordingId`/`retentionDays`/`expiresAt` onto `voice.recording_started`
      and `recordingId`/`chunkCount`/`totalBytes`/`contentType` onto `voice.recording_stopped`, and set the
      row's `stopped_at`/`state='stopped'`. **When disabled, emit exactly today's payloads** (FR-001).
      The consent check itself is untouched (GR-002).
- [ ] **T018** [US1] Implement `pushChunk` in `voice-recording.service.ts` in the normative order (FR-006,
      research §6): (a) re-derive consent from the timeline and require the active recording's id to equal
      the requested one (FR-004) — reuse `VoiceService.isRecordingActive`'s logic rather than duplicating it;
      (b) decode + run `checkAudioChunkPolicy`; (c) **atomically allocate** with a single
      `UPDATE voice_recordings SET chunk_count = chunk_count + 1, total_bytes = total_bytes + $n WHERE id =
      $r AND state = 'active' AND total_bytes + $n <= $cap RETURNING chunk_count` inside `withTenant` — zero
      rows means "not active" or "over cap", with no check-then-increment race; (d) **then** write the object
      at `recordingObjectKey(...)`. Never the reverse order.
- [ ] **T019** [US1] Create `apps/core-api/src/voice/voice-recording.controller.ts` for
      `POST .../voice/recordings/:recordingId/audio` per [contracts/voice-recording-api.md]: the existing
      `SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('member', …)` chain, `@Throttle({ default:
      { limit: 120, ttl: 60_000 } })`, and the full error table (400/404/409/410/413/415). Every error body
      is `{ error }` and nothing else. `seq` is **not** accepted from the request.
- [ ] **T020** [US1] Register the audio controller **conditionally** in `voice.module.ts`: when
      `VOICE_AUDIO_ENABLED` is false the controller is **not registered at all**, so the routes do not exist
      (FR-001, research §9) — the posture `SelfMonitoringModule.register()` documents ("materially stronger
      than mounting it and returning 403 — there is no handler to reach, no body to parse, and no guard to
      get wrong"). Unlike `SelfMonitoringModule`, `VoiceModule` itself must stay unconditionally registered
      (the transcript routes are unaffected), so use a computed controller array in the existing static
      `@Module` decorator rather than converting it to a `DynamicModule` — this leaves the import site in
      `app.module.ts` untouched. Import `ObjectStoreModule`.

**Checkpoint**: capture works, but nothing deletes it yet. **Do not ship here** — continue to Phase 5.

---

## Phase 5: US1 — retention sweep (Priority: P1) 🎯 MVP part 2 of 2

**Goal**: audio expires on its own, in every organization, whether or not the recording was cleanly stopped.

**Independent test**: move a recording's expiry into the past, run the sweep, and observe every chunk key
gone, the row `deleted`, and exactly one `voice.recording_expired` on the timeline.

- [ ] **T021** [US1] Create `apps/core-api/src/voice/voice-retention.service.ts` with `expireOne(tenantId,
      recording)` in the normative order (FR-018): delete keys `0 … chunk_count-1` from the object store
      **first**, then `UPDATE … SET state='deleted', deleted_at=now() WHERE id=$r AND deleted_at IS NULL`,
      then append `voice.recording_expired` via `IncidentsService.appendSystemEvent` as
      `system:voice-retention`. The conditional `WHERE` is what makes a concurrent second pass append no
      second event (FR-019). The payload carries counts and ids only — **no bytes, no key** (GR-004).
- [ ] **T022** [US1] Add the hourly sweep: `@Cron(CronExpression.EVERY_HOUR)` calling
      `landfall_list_expiring_voice_recording_tenant_ids(now)` for tenant discovery (T011), then `withTenant`
      per tenant to read that tenant's expired rows, then `expireOne` per row. A failure on one recording is
      logged and does not abort the pass. **Skip entirely when `VOICE_AUDIO_ENABLED` is false** (FR-002).
- [ ] **T023** [US1] Add the best-effort single-flight lock around the tick, copying
      `SloBurnRateCache.acquireTick`/`releaseTick` in shape (Redis `SET NX PX`, owner-checked release,
      **degrade to "run anyway" on a Redis error**). Document at the call site that correctness does not
      depend on it — the sweep is idempotent — and that the lock only avoids duplicated work across replicas.
- [ ] **T024** [US1] Add a **dev-only** manual trigger for the sweep (`quickstart.md` §5), guarded so it
      cannot exist in production, mirroring how the SLO evaluator exposes `evaluateOne` for local use. It
      must call the same `sweep()` the cron calls.
- [ ] **T025** [P] [US1] Add the migration/projection inertness check: assert that an incident carrying a
      `voice.recording_expired` event projects **byte-identically** to one without it through the incident
      read-model, the incident-metrics projection (047) and `buildVoiceSummary`. A new event type must be
      inert to every existing fold (data-model §5).

**Checkpoint**: US1 is complete and independently shippable — audio is captured, tenant-scoped, and expires.

---

## Phase 6: US2 — playback access control (Priority: P1)

**Goal**: only members of that incident can hear it; everyone else learns nothing; expired means expired.

**Independent test**: fetch as an A member (bytes match), as a B member (byte-identical 404, no store read),
after expiry as an A member (410).

- [ ] **T026** [US2] Implement `listRecordings(slug, incidentId)` in `voice-recording.service.ts`: read the
      ledger inside `withTenant` filtered to this incident, and project the contract's fields.
      `playbackAvailable` is computed at read time as `state !== 'deleted' && !isExpired(expiresAt, now)`.
      **No storage key, bucket name or URL in the projection** (FR-013).
- [ ] **T027** [US2] Implement `fetchChunk(slug, incidentId, recordingId, seq)`: resolve the ledger row
      inside `withTenant` **first** — a row that does not resolve (unknown, wrong incident, wrong tenant)
      returns the byte-identical not-found **without any object-store call at all** (FR-015/SC-003); a row
      that is `deleted` or past its effective expiry returns "gone" (FR-016) **before** the store is
      touched; `seq` outside `[0, chunkCount)` is not-found.
- [ ] **T028** [US2] Add the two read routes to `voice-recording.controller.ts` per the contract. The chunk
      route sets `Content-Type` to the **declared** type from the ledger (never sniffed),
      `Cache-Control: private, no-store`, `Content-Disposition: inline`, and `Content-Length`. Assert in
      review that no `getSignedUrl`, `S3RequestPresigner` or ACL parameter appears anywhere.
- [ ] **T029** [P] [US2] Write `libs/voice/test/recording-guardrails.spec.ts` — the structural proof
      (SC-007/SC-011, GR-001/GR-003/GR-004): scan the feature's source files and assert **none** references a
      presigning API, `ACL`, `PutBucketPolicy`, or `PutBucketLifecycleConfiguration`; that no logger call in
      the new services is passed a `Buffer` or a `dataBase64` value; that exactly **one** `ObjectStore`
      binding exists across the application; that no real media/STT adapter is constructed (extending 048's
      `streaming-mock-only.spec.ts` convention); and that **no audio buffer is passed to an `SttAdapter`,
      `StreamingSttAdapter`, or any agent service** — GR-001's "audio is data" rule asserted structurally, so
      auto-transcription would fail a test rather than pass review.

**Checkpoint**: US1 + US2 together satisfy three of the issue's four acceptance boxes and are shippable.

---

## Phase 7: US3 — retention administration (Priority: P2)

**Goal**: an administrator tunes the window inside a ceiling and can expire audio immediately.

**Independent test**: set 7 days and see a new recording stamped 7; attempt 3650 and be refused; shorten and
see an existing recording move earlier; lengthen and see nothing move.

- [ ] **T030** [US3] Create `apps/core-api/src/voice/voice-retention.controller.ts` with
      `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` — a **separate** controller
      from the member-gated one, so an admin-only operation is never one decorator away from a member-gated
      class. Its two route families sit under different prefixes (`o/:slug/voice/retention` and
      `o/:slug/incidents/:incidentId/voice/recordings/:recordingId/expire`), so declare `@Controller()` with
      no class prefix and give each method its full path. Implement `GET`/`PATCH /o/:slug/voice/retention`
      per [contracts/voice-retention-admin-api.md], including `source: 'default' | 'organization'`.
- [ ] **T031** [US3] Implement the `PATCH` write: validate against `[minDays, maxDays]` (400
      `invalid_retention` otherwise — there must be **no** accepted value meaning "keep forever", SC-008),
      persist `Organization.voiceRetentionDays` (`null` restores the default), then apply the descend-only
      rule to existing rows with `UPDATE voice_recordings SET expires_at = LEAST(expires_at, started_at +
      make_interval(days => $d)) WHERE tenant_id = $t AND deleted_at IS NULL`, returning the affected count
      as `recordingsShortened` (FR-024). Do **not** rewrite the timeline's stamped `expiresAt`.
- [ ] **T032** [US3] Add `POST .../voice/recordings/:recordingId/expire` to the admin controller, calling the
      **same** `expireOne()` the sweep calls (FR-025) so the two cannot drift. Idempotent: an already-deleted
      recording returns its terminal state with `chunksDeleted: 0`.

---

## Phase 8: Integration + guardrail proof

*Every success criterion has a named assertion here. Testcontainers, not mocks — the two guarantees that
matter most (RLS isolation and "the bytes are actually gone") are precisely the ones a mock reports as
passing.*

- [ ] **T033** Create `apps/core-api/test/integration/voice-recording.integration-spec.ts` with the harness
      enabling `VOICE_AUDIO_ENABLED` (the rest of the suite runs with it off).
- [ ] **T034** [US1] **SC-001**: start a consented recording, upload two chunks, read both back
      **byte-identically**, and assert the stored key contains both the tenant id and the incident id.
- [ ] **T035** [US1] **SC-002**: upload with no active recording, after `recording/stop`, and against a
      mismatched `recordingId` — each refused, with **zero** objects written and the ledger row unchanged
      (assert both, not just the status code).
- [ ] **T036** [US1] Policy refusals: an off-list content type, a second chunk with a different type, a chunk
      over the per-chunk cap, and a chunk that would breach the recording total — each with its contract
      status, and each leaving **nothing truncated** and nothing stored.
- [ ] **T037** [US1] **SC-005**: age a recording past its expiry, run the sweep, assert every chunk key
      returns null from the store, the row is `deleted`, `voice.recording_expired` is on the timeline with a
      system actor, and playback answers 410.
- [ ] **T038** [US1] **SC-006**: run the sweep twice; assert identical end state and **exactly one**
      `voice.recording_expired` event.
- [ ] **T039** [US1] **SC-012**: inject an `ObjectStore` whose `put` throws; assert the ledger's
      `chunk_count`/`total_bytes` never report **fewer** than the store actually holds, and that a
      subsequent sweep completes cleanly over the phantom key.
- [ ] **T040** [US1] **FR-021**: a recording that is never stopped (no `voice.recording_stopped`) is still
      collected by the sweep once its expiry passes.
- [ ] **T041** [US2] **SC-003**: as a member of organization B, request organization A's `recordingId`;
      assert the response body is **byte-identical** to the response for an id that never existed, and that
      the injected `ObjectStore` recorded **no `get` call**.
- [ ] **T042** [US2] **FR-014/FR-016**: playback returns the declared content type with
      `Cache-Control: private, no-store`; a recording past its expiry returns 410 **before** the sweep has
      run (proving access is not gated on the sweep, spec §Accepted limitations 2).
- [ ] **T043** [US3] **SC-009**: set retention to 7 → an existing 30-day recording's `expires_at` moves
      earlier and `recordingsShortened` is 1; set it to 90 → nothing moves and the count is 0.
- [ ] **T044** [US3] **SC-008**: `PATCH` with 0, with `maxDays + 1`, with a non-integer, and with a string —
      each 400 `invalid_retention`. A non-admin member gets 403 on `GET`, `PATCH` and `expire`.
- [ ] **T045** [US3] **FR-025**: immediate expiry deletes the bytes **before the response returns** (assert
      the store is empty synchronously after the call) and appends `voice.recording_expired` with
      `reason: 'admin-expire'`.
- [ ] **T046** **SC-013**: with `VOICE_AUDIO_ENABLED=false`, assert every route in both contracts 404s, the
      sweep does not run, and the `voice.recording_started` payload is byte-identical to the pre-feature one.
- [ ] **T047** **SC-010**: run `apps/core-api/test/integration/voice.integration-spec.ts`,
      `voice-streaming.integration-spec.ts`, `artifacts.integration-spec.ts` and every existing `libs/voice`
      unit spec **unmodified**. Any needed edit means a transcript or artifact path was touched — stop and
      reconcile rather than editing the test.
- [ ] **T048** [P] **SC-011**: confirm the structural guardrail spec (T029) is wired into
      `pnpm nx test voice` and passes, and that `grep -rn "getSignedUrl\|createPresignedPost"` over `apps`
      and `libs` returns nothing.

---

## Phase 9: Polish

- [ ] **T049** [P] Update `CLAUDE.md`'s active-plan marker to this feature, in the established narrative
      style, naming the load-bearing decisions: ledger-before-bytes, expiry stamped at consent time and
      only ever descending, proxied-never-signed playback, and default-OFF.
- [ ] **T050** [P] Update `specs/NEXT-SPEC.md` follow-up #3 to "DELIVERED — feature 049", carrying forward
      what is still open: browser capture + playback UI, the real SFU/STT adapters (follow-up #2),
      transcribing stored audio, byte-range requests, org-deletion key sweeping (which should be specced
      together with feature 041's identical open item for tenant secrets), and per-participant consent
      withdrawal.
- [ ] **T051** Append this iteration's decisions and risks to `.specify/autopilot/decisions.md` per the
      runbook §9 — including the two rejected alternatives most likely to be revisited (S3 lifecycle rules
      as the enforcement mechanism, and a separate audio bucket).

---

## Dependencies & parallelism

- **Phase 1** → **Phase 2** and **Phase 3** (which may run concurrently with each other).
- **Phase 2 + Phase 3** → **Phase 4** → **Phase 5**. Phases 4 and 5 ship together.
- **Phase 3** → **Phase 6** (needs the ledger; does not need the sweep).
- **Phase 5 + Phase 6** → **Phase 7** (`expireOne` must exist before the admin route reuses it).
- **Phase 8** last; T047 is the gate that proves nothing existing was disturbed.
- `[P]` tasks touch different files and may run concurrently: T002/T003, T012/T013, T025, T029, T048,
  T049/T050.

## Definition of done

- All of SC-001…SC-013 have a passing named test.
- `pnpm nx run-many -t typecheck` and `-t test` are green; the core-api integration suite is green.
- `voice.integration-spec.ts`, `voice-streaming.integration-spec.ts`, `artifacts.integration-spec.ts` and
  every existing `libs/voice` unit spec pass **unmodified**.
- `VOICE_AUDIO_ENABLED` is absent from every committed `.env`/Terraform default, i.e. the feature is off
  everywhere it lands.
