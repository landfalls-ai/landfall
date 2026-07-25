# Quickstart: Shared Artifacts in the War Room

Walks the feature end-to-end: an edge agent shares a locally-created HTML report, and another participant
opens it safely in the war room. Assumes the base stack is up (`pnpm dev:up` — Postgres, NATS, Redis, and
**LocalStack `s3`**, all already in `deploy/docker/docker-compose.yml`) and `pnpm nx serve core-api`.

## 0. Prerequisites (one-time)

- LocalStack is running with `s3` in `SERVICES` (already the default). The artifacts bucket is created on
  first use (or by a small bootstrap in `ArtifactsService`).
- Env: `AWS_ENDPOINT_URL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (defaults in
  `.env.example` already point at LocalStack). `MAX_ARTIFACT_BYTES` defaults to 5 MiB.

## 1. Join a war room from a local agent (existing flow)

From an incident, a member clicks **Share with agent** → pastes the instruction block into their coding
agent → the agent calls the `landfall` MCP `join_war_room` with the share link (feature 021/024). It's now an
incident-scoped edge session.

## 2. Share a locally-created artifact (US1)

The agent produced `origin-5xx-report.html` locally. It calls the new tool:

```
upload_artifact(path="./origin-5xx-report.html")
# or, for generated content:
upload_artifact(content="<html>…</html>", filename="origin-5xx-report.html", contentType="text/html")
```

- The bridge pre-checks size/type, base64-encodes, and `POST`s to
  `/o/:slug/incidents/:incidentId/artifacts`.
- core-api enforces policy, stores the bytes in S3 under
  `tenants/{tenantId}/incidents/{incidentId}/artifacts/{sha256}.html`, and appends `artifact.shared`.
- The tool replies: `Shared "origin-5xx-report.html" (text/html, 20 KB) — visible to the room.`

## 3. See it in the participants' window (US1, realtime)

Every room member's participants'/sub-investigation window updates live and shows a new artifact entry —
**"origin-5xx-report.html · shared by Maya K"** with an `MK` initials avatar (never a raw id). Duplicate
filenames are disambiguated.

## 4. Open it safely (US2 — the security guarantee)

A member clicks the artifact. It opens in the **locked-down sandboxed viewer**:
`<iframe src=".../artifacts/{id}/open" sandbox referrerpolicy="no-referrer">` — **no** `allow-scripts`, **no**
`allow-same-origin`. The `open` endpoint serves the bytes with `Content-Security-Policy: default-src 'none';
… sandbox`, `X-Content-Type-Options: nosniff`, from an isolated content origin.

**Adversarial check** (the eval that gates US2, SC-002): upload an HTML file whose `<script>` tries to read
`document.cookie`/`localStorage` and `fetch()` an external URL. Opening it:
- renders the visible markup **inertly** — the script does **not** execute (empty sandbox),
- has **no** access to the app session/cookies (opaque origin, no `allow-same-origin`),
- makes **no** outbound request (deny-all CSP),
- cannot escape the iframe.

Non-HTML: an image/PDF renders inline (still `nosniff` + CSP-served); text/CSV/markdown renders as escaped
text; anything else offers a download.

## 5. Limits & policy (US3)

```
upload_artifact(path="./huge.bin")        # 20 MB  → 413, reason "artifact exceeds 5 MiB limit"; nothing shared
upload_artifact(path="./tool.exe")        # exe    → 415, reason "content type … is not allowed"; nothing shared
```
Both are refused with a clear reason and leave **nothing** in the room (SC-003); the rejection is audited.

## 6. Persistence & scope (FR-006/009)

- The sharer disconnects → the artifact stays viewable (it's timeline + object-store content, SC-005).
- A member of a *different* incident/tenant requesting the same `artifactId` gets `404` — never a leak
  (SC-004).

## 7. Tests

```bash
pnpm nx test artifacts                    # pure lib: policy (size/type), projection, content-addressing, sanitize
pnpm nx run core-api:test:integration     # incl. malicious-HTML safe-render + oversized/disallowed rejection + scope
```
