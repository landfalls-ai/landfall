# Research: Shared Artifacts in the War Room

Phase 0 decisions. Each records the choice, the rationale, alternatives rejected, and — for anything
infra-shaped — the buy-vs-build evidence required by Constitution Principle I.

## D1 — Safe rendering of untrusted uploaded HTML (US2, the central security risk)

**Decision**: Render active-content artifacts (HTML, and SVG which is HTML-class) in a **browser-native
`sandbox`ed iframe served from an isolated content origin under a deny-all Content-Security-Policy**. The
core-api "open" endpoint returns the raw bytes with hardening headers:

- `Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; sandbox` — blocks all
  script execution, all network egress (no `img/style/connect/font/frame` sources), and forms.
- `X-Content-Type-Options: nosniff` (serve the declared type only, never sniff HTML out of a text upload).
- `Content-Disposition: inline; filename="<sanitized>"` for renderable types; `attachment` for the rest.
- Served from an **isolated origin** (distinct host/subdomain, or the existing `apps/sandbox-worker` in
  prod) so the iframe can never be granted `allow-same-origin` against the app session.
- The web embeds it with `<iframe sandbox referrerpolicy="no-referrer">` — **no `allow-scripts`, no
  `allow-same-origin`, no `allow-forms`, no `allow-popups`** — so the document renders inertly with an
  opaque origin, no DOM access to the parent, no cookies/localStorage, no ambient session.

Defense-in-depth: even if the CSP were bypassed by a client, the empty sandbox (no `allow-scripts`) means no
script runs at all; even if scripts ran, the opaque origin + no `allow-same-origin` means no session access;
even if that failed, the deny-all CSP blocks exfiltration.

**Why not reuse the WASM widget sandbox verbatim** (`libs/dashboard-engine` host isolation +
`apps/sandbox-worker`): that sandbox runs untrusted **WASM widget *code*** that must emit a numeric **data**
descriptor — it is a code-execution boundary for *data widgets*, not an HTML-document renderer. An uploaded
HTML file is a *document*, not a widget module. The **isolation principle** is reused ("untrusted content
runs behind a hard boundary with no ambient authority"); the *mechanism* correct for HTML documents is the
browser's own sandboxed-iframe/CSP primitive. `apps/sandbox-worker` remains the natural host for the
isolated **content origin** in production (it already exists as the untrusted-content boundary). **Flagged
in plan.md for reviewer confirmation.**

**Alternatives rejected**:
- *Server-side HTML sanitizer (DOMPurify/sanitize-html) then render same-origin* — rejected: sanitizers are a
  denylist that leaks (mutation-XSS, new vectors); rendering same-origin forfeits the isolation guarantee;
  contradicts "buy the browser's isolation" over "build a sanitizer."
- *Reuse the WASM/microVM sandbox to render HTML* — rejected: wrong tool (data-widget code boundary, not a
  document renderer); would require building an HTML runtime inside it.
- *Convert HTML to a screenshot image server-side* — rejected: loses fidelity/interactivity the sharer
  intended, adds a headless-browser dependency, and still needs a sandbox for that browser.

**Non-active types** (image `png/jpeg/gif/webp`, `application/pdf`, `text/plain`, `text/csv`,
`text/markdown`, `application/json`): shown inline (image/pdf via the same isolated-origin + `nosniff` +
CSP `default-src 'none'`), or rendered as escaped text (text/csv/markdown/json), or offered for download.
SVG is treated as **active content** (it can carry script) → sandboxed-iframe path or disallowed by policy.

## D2 — Where artifact bytes live (object storage)

**Decision**: Store artifact **bytes** in an **S3-compatible object store**, behind an injectable
`ObjectStore` port with an **S3 adapter** (`@aws-sdk/client-s3`). Dev/CI targets **LocalStack** (already
running `s3` — see `deploy/docker/docker-compose.yml` `SERVICES: …,s3` and `AWS_ENDPOINT_URL`/`AWS_REGION`/
`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` in `.env.example` + `libs/config`); prod targets AWS S3 or MinIO
via the same env. Artifact **metadata** stays in the PostgreSQL **event store** (the `artifact.shared`
timeline event) — bytes never go in the DB.

**Buy-vs-build evidence (Principle I)**:
- *S3 / S3-compatible (chosen)* — adopted, industry-standard object storage; already wired into this repo
  (`@aws-sdk/client-s3` is a workspace dependency used by `libs/simulation/src/ctf`; LocalStack `s3` already
  provisioned; the AWS SDK endpoint is already env-configurable so it never targets prod AWS by accident).
  Content-addressed, cheap, horizontally scalable, no bespoke code. MinIO is the CNCF-adjacent self-hosted
  drop-in for on-prem.
- *Postgres large objects / a `bytea` column* — rejected: bloats the event store, couples byte size to DB
  storage/backup, and violates "event log holds truth, not blobs."
- *Local filesystem on the pod* — rejected: not stateless (Principle III), lost on restart, no multi-instance
  sharing.
- *A new bespoke blob service* — rejected outright by Principle I (buy/adopt over build).

**Bytes vs metadata split**: the object store is the byte sink keyed by content address; the timeline event
is the authoritative record of *what was shared, by whom, when*. Listing/rendering derive entirely from the
event projection + a byte fetch by key — so any instance serves any viewer (Principle III).

## D3 — Content addressing & object key layout

**Decision**: Key = `tenants/{tenantId}/incidents/{incidentId}/artifacts/{sha256}{ext}`, where `sha256` is a
**content address** of the uploaded bytes (computed server-side) and `ext` is a policy-derived extension from
the *validated* content type (never from the client filename). Benefits: (a) automatic dedupe of identical
bytes; (b) tenant+incident isolation is baked into the key prefix and is **never** derived from client input
(no path traversal via filename — the client filename is only a *display* label, sanitized separately);
(c) immutability — a content address never changes, matching the event-sourced model. The `artifactId`
(a UUID) is the stable handle used in URLs and events; the storage key is an internal detail.

**Alternatives rejected**: client-supplied filename as key (path-traversal + collision risk); random UUID
key with no content address (loses dedupe + integrity check). Both rejected for safety/integrity.

## D4 — Upload size limit & allowed-type policy (US3)

**Decision** (server-enforced, the source of truth; the MCP client also pre-checks for a fast local error):
- **Max size**: default **5 MiB** per artifact (`MAX_ARTIFACT_BYTES`), configurable later (spec allows a
  sensible default, tunable). Enforced *before* any object-store write; oversized ⇒ reject, store nothing.
- **Allowed content types** (`ALLOWED_TYPES` allowlist — deny by default): `text/html`, `image/png`,
  `image/jpeg`, `image/gif`, `image/webp`, `application/pdf`, `text/plain`, `text/csv`, `text/markdown`,
  `application/json`. `image/svg+xml` is either mapped to the active-content (sandboxed) path or excluded
  (default: **excluded** in v1 for a smaller attack surface — noted as tunable).
- **Zero-byte / corrupt / type-mismatch**: rejected with a clear reason; declared type must be on the
  allowlist and `nosniff` prevents type confusion at render time.
- **On rejection**: nothing is written to the object store and no `artifact.shared` event is appended — the
  room shows nothing (SC-003). The rejection is still audited via the global `AuditInterceptor`.

Allowlist (not denylist) so an unforeseen dangerous type is refused by default (Principle II default-deny).

## D5 — Transport for the bytes (MCP → core-api)

**Decision**: The `upload_artifact` MCP tool reads the local file, base64-encodes the bytes, and POSTs a JSON
body `{ filename, contentType, dataBase64 }` to a new core-api endpoint, reusing the existing
`EdgeBridgeClient` auth (incident-scoped edge session bearer token) and HTTPS contract. Base64 (≈33%
overhead) is acceptable at the 5 MiB cap and keeps the bridge dependency-free (no multipart lib) and the
transport identical to the other edge calls. The endpoint decodes, enforces D4, content-addresses (D3),
stores (D2), and appends the event. (Multipart/streamed upload is a later optimization if the cap rises;
noted, not needed at 5 MiB.)

**Alternatives rejected**: presigned-URL direct-to-S3 upload — rejected for v1: adds a round-trip + exposes
the bucket, and the server must re-fetch to enforce policy/content-address anyway; revisit only if large
files become a requirement.

## D6 — Attribution & identity (FR-003, reuse feature 024)

**Decision**: Reuse the feature-006/024 identity path exactly. The controller passes `humanActorId` from the
**verified session** (never the body); the service resolves `{ displayName, kind }` via the same
`resolveIdentity` logic the `EdgeService` uses (member → `User.displayName`; guest → sanitized label + guest
marker; agent → required label), and `initialsOf(displayName)` (already exported from
`@landfall/edge-consolidation`) supplies initials. The `artifact.shared` payload carries
`{ humanActorId, agentInstanceId, edgeAgentLabel, displayName, initials, kind }` so **every** reader (web,
CLI, postmortem) shows a name + initials, never a raw id (SC-001). Guests get the 024 guest marker; agents
are named, never a hash.

## D7 — Realtime, scope & lifecycle

**Decision**: Sharing rides the **existing outbox → realtime fan-out** (no new channel): appending
`artifact.shared` publishes to the incident's realtime topic, so other participants' windows update live
(FR-002). Access is **incident-scoped + tenant-isolated** via the existing `SessionAuthGuard` +
`PoliciesGuard('member', organization:slug)` + RLS on the timeline read, and the object key prefix
(D3) — an artifact is listable/openable only by participants of the incident it was shared into (FR-006,
SC-004). Because artifacts are timeline+object-store content (not tied to a live session), previously-shared
artifacts remain viewable after the sharer disconnects (FR-009, SC-005). **Out of scope** (spec Assumptions):
in-app editing, versioning/diffing, AV scanning, long-term retention/lifecycle — a sensible default retention
applies (object-store lifecycle policy, deploy-time).
