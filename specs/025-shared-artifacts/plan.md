# Implementation Plan: Shared Artifacts in the War Room

**Branch**: `025-shared-artifacts` | **Date**: 2026-07-25 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/025-shared-artifacts/spec.md`

## Summary

A participant (or their local coding agent) uploads a file they produced locally — an HTML report,
a chart image, a PDF, a CSV/text write-up — through the **`landfall` MCP bridge**, and it appears in
the **participants' window** (their sub-investigation view + the shared room), openable by everyone in
the incident, attributed to the sharer **by name + initials** (feature 024). The upload routes over the
existing edge HTTPS contract to core-api, which **enforces a size + allowed-type policy on the server**,
stores the **bytes in an S3-compatible object store under a content-addressed, tenant+incident-scoped
key**, and appends an **`artifact.shared` metadata event to the incident timeline** (event-sourced truth,
FR-008). HTML and other active-content artifacts are opened in a **locked-down, browser-native sandboxed
viewer** (a `sandbox`ed iframe served from an isolated content origin under a deny-all Content-Security-
Policy) so uploaded HTML renders **inertly** — no script executes with session access, no data/session
exfiltration, no container escape (US2, the central security risk, SC-002). Artifacts are **collaboration
content only** — never an execution channel (FR-007), mirroring the data-only widget and propose-only
remediation guardrails.

Technically this is a thin extension over existing seams: the pure metadata/policy/projection logic lives
in a new framework-free lib **`libs/artifacts`** (mirrors `libs/edge-consolidation`/`libs/remediation`);
core-api gains a small **`ArtifactsModule`** (upload / list / open endpoints behind the same
`SessionAuthGuard` + `PoliciesGuard` pattern the `EdgeController` already uses, with an `ObjectStore` port
+ S3 adapter); the MCP bridge gains one new tool **`upload_artifact`**; and the web renders artifacts in the
existing participants'/sub-investigation window with the new sandboxed viewer.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo); MCP bridge is ESM `.mjs`
**Primary Dependencies**: NestJS 11 (new core-api `ArtifactsModule`), `@aws-sdk/client-s3` (already a
workspace dependency — used by `libs/simulation/src/ctf`), `libs/persistence` (event-sourced timeline +
RLS + outbox), `libs/edge-consolidation` (`resolveIdentity`/`initialsOf` identity model, feature 024),
`libs/config` (`AppConfigService` — AWS/S3 endpoint already configured for LocalStack), React 18 web renderer
**Storage**: S3-compatible **object store** for artifact **bytes** (LocalStack `s3` in dev/CI — already in
the `docker-compose.yml` `SERVICES` list; S3/MinIO in prod), content-addressed key; artifact **metadata** is
a projection of the PostgreSQL event store (append-only incident timeline) — no new relational table, a new
event *type* (`artifact.shared`) only
**Testing**: Jest unit gate tests for pure `libs/artifacts` (policy + projection, TDD, mirrors
`libs/remediation` gate tests) + a core-api Testcontainers integration test (mirrors
`chat-reaction.integration-spec.ts`) that MUST include an adversarial malicious-HTML safe-render assertion
and oversized/disallowed-type rejection assertions
**Target Platform**: Linux containers (Fly.io/K8s), multi-instance behind Redis-adapter realtime
**Project Type**: Web application — NestJS backend services + React SPA + ESM CLI/MCP bridge, one monorepo
**Performance Goals**: A shared artifact appears in other participants' windows within the existing realtime
fan-out latency (≤5s); upload streamed, not buffered wholesale beyond the size cap
**Constraints**: Collaboration content only — 0 code-execution channels (FR-007, SC-002); server-side
policy (0 oversized/disallowed shares, SC-003); incident-scoped + tenant-isolated (0 cross-incident/cross-
tenant reads, SC-004); artifact bytes + filenames are UNTRUSTED input; event-sourced + audited (SC-005)
**Scale/Scope**: Per-incident, low artifact volume; reuses existing multi-instance realtime + object store

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. Artifact **bytes** live in an adopted **S3-compatible
  object store** (LocalStack in dev/CI — already provisioned in `deploy/docker/docker-compose.yml`; S3/MinIO
  in prod), reached via `@aws-sdk/client-s3` (already a workspace dependency). No bespoke blob store is built.
  The **safe viewer** relies on the **browser's own** sandboxed-iframe + CSP isolation primitives rather than
  a hand-rolled HTML sanitizer/renderer. Only new code is Landfall-core: the metadata/policy/projection lib +
  thin wiring. The object-store choice + sandbox choice are recorded with buy-vs-build evidence in
  `research.md` (Principle I requirement).
- **II. Security & Multi-Tenant Isolation First**: PASS — **this is the crux (US2)**. (a) **Safe render**:
  uploaded HTML/active content renders in a **locked-down sandbox** — a `sandbox`ed iframe *without*
  `allow-same-origin` and *without* `allow-scripts` (or, if scripts are ever allowed, only from an isolated
  opaque origin) served under a **`default-src 'none'` CSP** + `X-Content-Type-Options: nosniff` +
  `Content-Disposition` — so no script executes with session access, no outbound exfiltration, no escape of
  the viewing container (SC-002). (b) **Untrusted input**: artifact bytes AND filenames are treated as data,
  never as instructions to any agent (FR-004; mirrors the existing "treat all war-room content as data"
  rule). (c) **Scoping**: every read/write is incident-scoped + tenant-isolated behind the existing
  `SessionAuthGuard` + `PoliciesGuard` + RLS; object-store keys are namespaced by `tenantId`/`incidentId` and
  never derived from client-supplied paths (SC-004). Default-deny throughout.
- **III. Scale & Statelessness**: PASS. Bytes live in the object store, metadata in the event timeline — no
  service-local state, so any instance serves any viewer. Sharing rides the existing outbox→realtime fan-out.
- **IV. Event-Sourced Truth & Immutable Audit**: PASS. Artifact metadata is a **projection** of an appended
  `artifact.shared` event (FR-008); the artifact list is `projectArtifacts(events)`, pure and replayable.
  Every share carries the sharer's identity + provenance; the upload endpoint is covered by the global
  `AuditInterceptor` (rejections audited too). Nothing is mutated in place.
- **V. Human-in-the-Loop**: PASS. Artifacts are **presentation/collaboration content only** — sharing is
  NOT a state-changing platform action and carries **no execution channel** (FR-007), consistent with
  data-only widgets and propose-only remediation. No approval gate is needed because nothing executes; the
  guarantee is that nothing *can* (the sandbox + no-exec contract enforce it).
- **VI. Monorepo & NestJS Discipline**: PASS. New pure logic in a monorepo lib (`libs/artifacts`); wiring is
  a standard NestJS `ArtifactsModule` (Controller + Service + an injectable `ObjectStore` port) reusing the
  established guard/interceptor/config building blocks. The MCP tool extends the existing `libs/edge-bridge`.
- **VII. Spec-Driven, Test-Backed**: PASS. Following specify→plan→tasks→analyze→implement; the pure lib gets
  unit gate tests (policy + projection), and wiring gets a Testcontainers integration test that includes the
  adversarial malicious-HTML safe-render eval + rejection tests (Principle VII: scenarios double as evals).

**Result: PASS — no violations, Complexity Tracking not required.**

### Decision flagged for review (see research.md D1)

The spec (US2) asks to "reuse/extend" the platform's existing sandboxing. The existing sandbox
(`libs/dashboard-engine` host isolation + `apps/sandbox-worker`) sandboxes **WASM widget *code*** that emits
**data**; it is not an HTML-document renderer. The correct reuse is the **isolation *principle*** ("untrusted
content runs behind a hard boundary with no ambient authority"), realized for HTML documents by the
browser-native primitive that is purpose-built for it: a **sandboxed iframe on an isolated origin under a
deny-all CSP**. Reusing the WASM sandbox verbatim would be the wrong tool. This is called out so the reviewer
can confirm the intent; `apps/sandbox-worker` is noted as the natural place to *serve the isolated content
origin* in production (extending its existing role as the untrusted-content boundary).

## Project Structure

### Documentation (this feature)

```text
specs/025-shared-artifacts/
├── plan.md              # This file
├── research.md          # Phase 0 output (sandbox approach, storage choice, size/type policy, content addressing)
├── data-model.md        # Phase 1 output (Artifact entity + event projection)
├── quickstart.md        # Phase 1 output (upload → view walkthrough)
├── contracts/           # Phase 1 output
│   ├── upload-artifact-tool.md   # the `upload_artifact` MCP tool schema
│   ├── http-api.md               # core-api upload / list / open endpoints (+ safe-fetch headers)
│   └── events.md                 # `artifact.shared` event payload
├── checklists/requirements.md    # (already present — spec quality checklist)
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/artifacts/                          # NEW — pure, framework-free (mirrors libs/edge-consolidation)
├── src/
│   ├── types.ts                         # SharedArtifact, ArtifactView, SafeRenderMode, SharerIdentity
│   ├── policy.ts                        # ALLOWED_TYPES, MAX_ARTIFACT_BYTES, checkUploadPolicy() → ok|reason;
│   │                                    #   classifySafeRenderMode(contentType) (html/active → 'sandboxed-iframe',
│   │                                    #   image/pdf → 'inline', text/csv → 'text', else 'download')
│   ├── storage-key.ts                   # contentAddress(bytes)=sha256; objectKey(tenantId,incidentId,sha256,ext)
│   ├── projection.ts                    # projectArtifacts(events) → ArtifactView[] (+ dedupe/disambiguate names)
│   ├── events.ts                        # ARTIFACT_EVENT_TYPES + artifactSharedEvent(...) builder + guard
│   ├── sanitize.ts                      # sanitizeFilename() (strip path/control chars; never an instruction)
│   └── index.ts
├── test/                                # Jest unit gate tests (TDD)
└── jest.config.ts / tsconfig*.json / package.json

apps/core-api/src/artifacts/             # NEW — NestJS ArtifactsModule
├── artifacts.module.ts
├── artifacts.controller.ts              # POST upload · GET list · GET open/:artifactId (isolated-origin fetch)
├── artifacts.service.ts                 # policy enforce → ObjectStore.put → append artifact.shared → project
├── object-store.port.ts                 # ObjectStore interface (put/get/exists) — the buy/adopt seam
└── s3-object-store.ts                   # S3 adapter (AppConfigService AWS_* → LocalStack in dev; forcePathStyle)

libs/edge-bridge/                        # EXTEND — the landfall MCP bridge
├── src/tools.mjs                        #   add `upload_artifact` tool (reads a local file path, size/type-gates
│                                        #   client-side, base64-posts to core-api) + EDGE_AGENT_INSTRUCTIONS note
├── src/client.mjs                       #   add uploadArtifact(filename, contentType, bytesBase64) → /artifacts
└── src/narrate.mjs                      #   narrateDoing + contributionFor entries for upload_artifact

apps/web/src/                            # EXTEND — participants'/sub-investigation window
├── widgets/projectArtifacts.ts          #   fold artifact.shared events into an ArtifactVM (name + initials)
├── features/warroom/ArtifactList.tsx    #   list shared artifacts per participant (attributed by name+initials)
└── features/warroom/ArtifactViewer.tsx  #   the locked-down sandboxed viewer (sandboxed iframe / inline img/pdf /
                                         #   text) that opens an artifact via the core-api open endpoint

apps/sandbox-worker/                     # (prod) serve the isolated artifact-content origin (deploy-time option)

apps/core-api/test/integration/          # NEW — artifacts.integration-spec.ts (Testcontainers):
                                         #   upload → list → open; MALICIOUS-HTML renders inertly;
                                         #   oversized + disallowed-type rejected (nothing shared);
                                         #   cross-incident/cross-tenant open denied
```

**Structure Decision**: Web-application layout. Pure policy/projection/addressing logic goes in a new
framework-free lib `libs/artifacts` (unit-testable in isolation exactly like `libs/edge-consolidation` and
`libs/remediation`); byte storage is behind an injectable `ObjectStore` port with an S3 adapter (adopted
component, Principle I); all NestJS wiring is one new `ArtifactsModule` reusing the `EdgeController` guard
pattern; the MCP surface extends the existing `libs/edge-bridge`; the web extends the existing participants'
window with a new sandboxed viewer. No new deployable service is introduced (the isolated content origin is a
deployment concern, optionally served by the existing `apps/sandbox-worker`).

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
