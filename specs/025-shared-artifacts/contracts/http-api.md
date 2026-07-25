# Contract: core-api Artifacts HTTP API (ArtifactsModule)

New controller `apps/core-api/src/artifacts/artifacts.controller.ts`, base route
`/o/:slug/incidents/:incidentId/artifacts`, guarded exactly like `EdgeController`:
`@UseGuards(SessionAuthGuard, PoliciesGuard)` + `@RequirePermission('member', { objectType: 'organization',
param: 'slug' })`, audited by the global `AuditInterceptor`. `humanActorId` is ALWAYS the verified session
subject (`req.user!.sub`), never the body. All reads/writes are incident-scoped + tenant-isolated (RLS on the
timeline; object-key prefix for bytes).

---

## POST `/o/:slug/incidents/:incidentId/artifacts` — share an artifact (US1, US3)

Upload + policy-gate + store + append `artifact.shared`. `201 Created`.

**Request body** (JSON):
```jsonc
{
  "filename":    "origin-5xx-report.html",   // display label; sanitized server-side
  "contentType": "text/html",                 // validated against ALLOWED_TYPES
  "dataBase64":  "PGh0bWw+…"                   // base64 of the file bytes
}
```

**Server flow**:
1. Decode `dataBase64`; compute `size` + `sha256`.
2. `checkUploadPolicy({ contentType, size })` (`libs/artifacts`): reject if `size > MAX_ARTIFACT_BYTES`
   (default 5 MiB), zero-byte, or `contentType ∉ ALLOWED_TYPES`.
3. `objectKey = tenants/{tenantId}/incidents/{incidentId}/artifacts/{sha256}{ext}`; `ObjectStore.put(key,
   bytes, contentType)`.
4. Resolve `sharer` from the verified session (feature 024 `resolveIdentity` + `initialsOf`).
5. Append `artifact.shared` under optimistic-concurrency (same pattern as `EdgeService.append`).

**201 response**:
```jsonc
{
  "artifactId": "6f1c…",
  "filename": "origin-5xx-report.html",
  "contentType": "text/html",
  "size": 20481,
  "safeRenderMode": "sandboxed-iframe",
  "sharer": { "displayName": "Maya K", "initials": "MK", "kind": "member" },
  "sharedAt": "2026-07-25T12:00:00.000Z"
}
```

**Rejections (share nothing — SC-003)**: `413 Payload Too Large` `{ "reason": "artifact exceeds 5 MiB limit" }`;
`415 Unsupported Media Type` `{ "reason": "content type \"application/x-msdownload\" is not allowed" }`;
`400 Bad Request` for zero-byte / missing body / bad base64. On any rejection **no** object is written and
**no** event is appended; the rejection is audited.

---

## GET `/o/:slug/incidents/:incidentId/artifacts` — list shared artifacts (US1)

Returns `projectArtifacts(timeline)` (optionally `?humanActorId=` to narrow to one participant's
sub-investigation window). `200 OK`:
```jsonc
{
  "artifacts": [
    {
      "artifactId": "6f1c…",
      "filename": "origin-5xx-report.html",
      "contentType": "text/html",
      "size": 20481,
      "safeRenderMode": "sandboxed-iframe",
      "sharer": { "displayName": "Maya K", "initials": "MK", "kind": "member" },
      "sharedAt": "2026-07-25T12:00:00.000Z",
      "openUrl": "/o/acme/incidents/inc_123/artifacts/6f1c…/open"
    }
  ]
}
```
No `storageKey`/`sha256` exposed. Scope-enforced: only this incident's participants, this tenant (SC-004).

---

## GET `/o/:slug/incidents/:incidentId/artifacts/:artifactId/open` — safe fetch of bytes (US2)

Streams the artifact bytes for the sandboxed viewer. Re-checks incident scope + tenant, looks up the
`artifact.shared` event for `artifactId`, fetches `ObjectStore.get(storageKey)`, and returns the bytes with
**hardening headers** (research D1):

```
Content-Type: <validated contentType>
Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; sandbox
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Content-Disposition: inline; filename="<sanitized>"      # 'attachment' for safeRenderMode 'download'
Cross-Origin-Resource-Policy: same-site
```

**Isolation**: in production this endpoint is served from an **isolated content origin** (distinct
host/subdomain, or `apps/sandbox-worker`) so the web can embed it in a `sandbox`ed iframe that never has
`allow-same-origin` against the app session. `404` if `artifactId` is unknown *for this incident*; a cross-
incident or cross-tenant `artifactId` is **not found** (never leaked), satisfying SC-004.

---

## Web viewer embedding (apps/web)

- `safeRenderMode: 'sandboxed-iframe'` → `<iframe src={openUrl} sandbox referrerpolicy="no-referrer">` —
  **no** `allow-scripts`, `allow-same-origin`, `allow-forms`, or `allow-popups`. Inert render.
- `'inline'` (image/pdf) → `<img>` / `<object>`/`<embed>` pointing at `openUrl` (still `nosniff` + CSP-served).
- `'text'` (text/csv/markdown/json) → fetched and rendered as **escaped text** (never `dangerouslySetInnerHTML`).
- `'download'` → a download link (`Content-Disposition: attachment`).
- Every list row + viewer header shows `sharer.displayName` + an initials avatar — never a raw id (SC-001).
