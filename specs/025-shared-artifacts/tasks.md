# Tasks: Shared Artifacts in the War Room

**Feature**: `025-shared-artifacts` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

## Format: `[ID] [P?] [Story] Description`
- **[P]** = parallelizable (different files, no dependency on an incomplete task)
- **[Story]** = US1 (share) / US2 (safe viewing) / US3 (limits & policy)
- Tests requested (Principle VII): pure-lib gate tests (policy + projection + content-addressing) + a
  core-api Testcontainers integration test that MUST include a **malicious-HTML safe-render** eval and
  **oversized / disallowed-type rejection** tests.

## Path Conventions
- Pure lib: `libs/artifacts/src/*`, tests `libs/artifacts/test/*`
- Backend: `apps/core-api/src/artifacts/*`, integration test `apps/core-api/test/integration/*`
- MCP bridge: `libs/edge-bridge/src/*`
- Web: `apps/web/src/*`

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Scaffold the `libs/artifacts` Nx library (`package.json`, `tsconfig.json`/`tsconfig.spec.json`, `jest.config.ts`, `src/index.ts`) mirroring `libs/edge-consolidation`.
- [X] T002 [P] Register `libs/artifacts` path in the workspace `tsconfig.base.json` `paths` so core-api can import `@landfall/artifacts`.
- [X] T003 [P] Add an `ARTIFACTS_BUCKET` (default `landfall-artifacts`) + `MAX_ARTIFACT_BYTES` (default 5 MiB) to `libs/config/src/config.schema.ts` + `app-config.service.ts` (AWS/S3 endpoint env already present); document in `.env.example`.

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ No user-story work begins until this phase is complete.**

- [X] T004 [P] Define `libs/artifacts/src/types.ts`: `SafeRenderMode`, `SharerIdentity` (reuse feature-024 shape), `SharedArtifact`, `ArtifactView`.
- [X] T005 [P] Implement `libs/artifacts/src/policy.ts`: `ALLOWED_TYPES` allowlist, `MAX_ARTIFACT_BYTES`, `checkUploadPolicy({contentType,size})` → `{ok}|{ok:false,reason}` (deny-by-default; reject zero-byte/oversized/disallowed), and `classifySafeRenderMode(contentType)` (html/svg→`sandboxed-iframe`, image/pdf→`inline`, text/csv/md/json→`text`, else→`download`).
- [X] T006 [P] Implement `libs/artifacts/src/storage-key.ts`: `contentAddress(bytes)` (sha256) + `objectKey(tenantId,incidentId,sha256,ext)` (prefix scoping; `ext` from validated contentType, NEVER the filename) + `extForContentType()`.
- [X] T007 [P] Implement `libs/artifacts/src/sanitize.ts`: `sanitizeFilename()` (strip path segments + control chars; bound length; treat as untrusted display text, never an instruction).
- [X] T008 Implement `libs/artifacts/src/events.ts`: `ARTIFACT_EVENT_TYPES`, `artifactSharedEvent(SharedArtifact)` builder + `isArtifactShared()` guard (per contracts/events.md). Depends on T004.
- [X] T009 Implement `libs/artifacts/src/projection.ts`: `projectArtifacts(events, humanActorId?)` → `ArtifactView[]` (drop `storageKey`/`sha256`, derive `openUrl`, disambiguate duplicate filenames, order by seq). Depends on T004/T008.
- [X] T010 Export the public surface in `libs/artifacts/src/index.ts`.
- [X] T011 Define the byte-storage seam `apps/core-api/src/artifacts/object-store.port.ts` (`ObjectStore` interface: `put(key,bytes,contentType)`, `get(key)`, `exists(key)`) and `s3-object-store.ts` (S3 adapter via `@aws-sdk/client-s3`, `forcePathStyle`, endpoint from `AppConfigService` → LocalStack in dev; ensure-bucket on first use).
- [X] T012 Scaffold `apps/core-api/src/artifacts/artifacts.module.ts` + `artifacts.service.ts` + `artifacts.controller.ts` (route `/o/:slug/incidents/:incidentId/artifacts`, guards `SessionAuthGuard` + `PoliciesGuard('member', organization:slug)` mirroring `EdgeController`) and register the module in the core-api app module. Depends on T010/T011.

**Checkpoint**: `@landfall/artifacts` compiles with pure policy/projection; the `ArtifactsModule` is wired (endpoints stubbed).

## Phase 3: User Story 1 - Share a locally-created artifact (Priority: P1) 🎯 MVP

**Goal**: A participant/agent uploads a file via MCP; it appears in the participants' window for everyone, attributed by name + initials.

**Independent Test**: Upload an HTML file and an image via MCP; both appear attributed by name; another member lists/opens them.

### Tests for User Story 1 ⚠️ (write first, must fail)
- [X] T013 [P] [US1] `libs/artifacts/test/projection.spec.ts`: `projectArtifacts` folds `artifact.shared` events into `ArtifactView`s attributed by `displayName`+`initials` (never a raw id), narrows by `humanActorId`, disambiguates duplicate filenames, and collapses identical `sha256` (FR-002/FR-003/SC-001).
- [X] T014 [P] [US1] `libs/artifacts/test/storage-key.spec.ts`: `contentAddress` is stable for identical bytes; `objectKey` is prefixed by tenant+incident and its `ext` derives from contentType, not the filename (no traversal) (FR-006).

### Implementation for User Story 1
- [X] T015 [US1] Implement the happy path in `apps/core-api/src/artifacts/artifacts.service.ts`: decode base64 → `contentAddress` → `ObjectStore.put` → resolve sharer via feature-024 `resolveIdentity` + `initialsOf` → append `artifact.shared` (optimistic-concurrency append mirroring `EdgeService.append`). Depends on T012.
- [X] T016 [US1] Implement `POST /artifacts` (201) + `GET /artifacts` (`projectArtifacts`, optional `?humanActorId=`) in `artifacts.controller.ts` per contracts/http-api.md (`humanActorId` from the verified session, never the body).
- [X] T017 [P] [US1] Add the `upload_artifact` tool to `libs/edge-bridge/src/tools.mjs` (reads `path` or `content`, infers contentType, base64-encodes, calls the client) + one line in `EDGE_AGENT_INSTRUCTIONS`.
- [X] T018 [P] [US1] Add `uploadArtifact(filename,contentType,dataBase64)` to `libs/edge-bridge/src/client.mjs` and `narrateDoing`/`contributionFor` entries (contribution → `null`, endpoint appends the event) in `libs/edge-bridge/src/narrate.mjs`.
- [X] T019 [P] [US1] Web: `apps/web/src/widgets/projectArtifacts.ts` (fold `artifact.shared` → `ArtifactVM`) + `apps/web/src/features/warroom/ArtifactList.tsx` rendering shared artifacts in the participants'/sub-investigation window with a name + initials avatar; wire into the existing live-widgets/canvas plumbing.

**Checkpoint**: An artifact shared via MCP appears live for all members, attributed by name+initials; listable per participant.

## Phase 4: User Story 2 - Safe viewing of active-content artifacts (Priority: P1)

**Goal**: HTML/active content renders inertly in a locked-down sandbox — no script exec with session access, no exfiltration, no container escape.

**Independent Test**: Upload HTML that reads cookies/localStorage and calls out to the network; confirm it renders inertly and none succeed.

### Tests for User Story 2 ⚠️
- [X] T020 [P] [US2] `libs/artifacts/test/policy.spec.ts` (render mode): `classifySafeRenderMode` maps `text/html`+`image/svg+xml`→`sandboxed-iframe`, `image/*`+`application/pdf`→`inline`, `text/*`+`application/json`→`text`, unknown→`download` (FR-004).
- [X] T021 [US2] Extend `apps/core-api/test/integration/artifacts.integration-spec.ts` with the **malicious-HTML safe-render** eval (SC-002): upload HTML containing a cookie/localStorage-reading + `fetch()`-exfiltrating script; assert the `open` endpoint returns it with `Content-Security-Policy: default-src 'none'; … sandbox` + `X-Content-Type-Options: nosniff` + `Content-Disposition`, served for an isolated origin — i.e. the response is inert-by-headers (no `allow-scripts`/`allow-same-origin` grant path).

### Implementation for User Story 2
- [X] T022 [US2] Implement `GET /artifacts/:artifactId/open` in `artifacts.controller.ts` + `artifacts.service.ts`: re-check incident scope + tenant, look up the `artifact.shared` event, `ObjectStore.get(storageKey)`, stream bytes with the hardening headers (research D1 / contracts/http-api.md); unknown/cross-incident/cross-tenant id → `404` (no leak, SC-004).
- [X] T023 [P] [US2] Web: `apps/web/src/features/warroom/ArtifactViewer.tsx` — a `sandbox`ed iframe (no `allow-scripts`/`allow-same-origin`) for `sandboxed-iframe`; `<img>`/`<object>` for `inline`; escaped-text render for `text` (never `dangerouslySetInnerHTML`); download link for `download`. Opened from `ArtifactList`.

**Checkpoint**: Opening a malicious HTML artifact renders it inertly; non-HTML types render/download appropriately.

## Phase 5: User Story 3 - Upload limits & policy (Priority: P2)

**Goal**: Server enforces size + allowed-type policy, rejecting oversized/disallowed uploads with a clear reason and sharing nothing.

**Independent Test**: Upload an oversized file and a disallowed type; both refused with a clear reason; nothing appears in the room.

### Tests for User Story 3 ⚠️
- [X] T024 [P] [US3] `libs/artifacts/test/policy.spec.ts` (limits): `checkUploadPolicy` rejects `size > MAX_ARTIFACT_BYTES`, zero-byte, and disallowed content types with a clear `reason`; accepts allowlisted types within the cap (FR-005/SC-003).
- [X] T025 [US3] Extend `apps/core-api/test/integration/artifacts.integration-spec.ts`: an oversized upload → `413` and a disallowed type → `415`, each with a `reason`; assert **no** object was written and **no** `artifact.shared` event appended (nothing shared); assert the rejection is audited (SC-003).

### Implementation for User Story 3
- [X] T026 [US3] Enforce `checkUploadPolicy` in `artifacts.service.ts` **before** any `ObjectStore.put`/event append: map failures to `413`/`415`/`400` with the policy `reason` (contracts/http-api.md). No partial artifact on rejection.
- [X] T027 [P] [US3] Add the client-side pre-check in the `upload_artifact` tool (`libs/edge-bridge/src/tools.mjs`) for a fast local error, and surface the server's clear reason on rejection (server remains source of truth).

**Checkpoint**: Oversized/disallowed uploads are cleanly refused end-to-end (CLI + server) and leave nothing behind.

## Phase 6: Polish & Cross-Cutting

- [X] T028 [P] Add a cross-incident/cross-tenant scope test to `artifacts.integration-spec.ts`: a member of another incident/tenant requesting a known `artifactId` gets `404` (SC-004); and a persistence test that an artifact stays openable after the sharer's edge session ends (FR-009/SC-005).
- [X] T029 [P] Docs: note `upload_artifact` + the artifacts endpoints + the sandboxed viewer in `EDGE_AGENT_INTEGRATION.md`/README; note the object-store bucket + retention default and the isolated content origin (optionally `apps/sandbox-worker`) as a deploy concern.
- [X] T030 Run `pnpm nx test artifacts` + `pnpm nx run core-api:test:integration` + `pnpm lint`/`typecheck`; mark tasks complete.

---

## Dependencies & order
- Setup (T001–T003) → Foundational (T004–T012) → US1 (T013–T019) → US2 (T020–T023) → US3 (T024–T027) → Polish (T028–T030).
- US2 and US3 both build on US1's upload path + service/controller; their impl tasks that touch
  `artifacts.service.ts`/`artifacts.controller.ts` (T022, T026) are sequential with US1's T015/T016 on those
  files. The pure-lib policy/render-mode tests (T020, T024) and the web viewer (T023) are independent.
- Foundational pure-lib files (T004–T007) are `[P]` among themselves; T008/T009 depend on T004.

## Parallel opportunities
- T002/T003 ∥ after T001. T004–T007 ∥. Test files T013/T014, T020, T024 are `[P]` (distinct files) and
  precede their impl. Bridge tasks T017/T018 ∥ web T019. T028/T029 ∥ in polish.

## MVP scope
US1 (through T019) delivers a demonstrable share-into-the-room. US2 makes opening it **safe** (the security
guarantee — ship with US1, per the spec's P1 pairing). US3 adds the enforced limits/policy.
