# Contract: Artifact upload grants (US5)

Mounted only when `ARTIFACT_DIRECT_UPLOAD_ENABLED='true'` (house posture: route absent when off). Existing base64 path (`POST /o/:slug/incidents/:id/artifacts`) is unchanged and remains the CLI/edge contract.

## POST /o/:slug/incidents/:incidentId/artifacts/grant

Auth: session + member permission (same guards as artifact create today).
Request: `{ filename: string, contentType: string, sizeBytes: number, sha256: string }`
`sha256` is required (design-review.md F9): artifact object keys are content-addressed (`tenants/{t}/incidents/{i}/artifacts/{sha256}{ext}`, `libs/artifacts/src/types.ts:64`) and the `artifact.shared` event carries a required `sha256`. The client computes it before requesting the grant; the presigned PUT signs `x-amz-checksum-sha256` for that digest so the object store itself rejects bytes that do not match the declared hash, preserving content addressing and dedupe semantics on the direct path.
Validation: contentType against existing artifact type policy (`libs/artifacts/src/policy.ts`); sizeBytes ≤ MAX_ARTIFACT_BYTES (same `checkUploadPolicy` inputs as `artifacts.service.ts:98`); incident open to this member.
Response 201: `{ grantId, uploadUrl, method: 'PUT', headers: { 'content-type': ..., 'x-amz-checksum-sha256': ... }, expiresAt, maxBytes }`
`uploadUrl` is a presigned S3 PUT for the content-addressed key derived from the declared sha256. TTL 5 minutes. Errors: 400 policy, 403 membership, 413 size.

## POST /o/:slug/incidents/:incidentId/artifacts/finalize

Request: `{ grantId }`
Server *(revised per design-review F15 — grants are Redis-held operational state, not a table; nothing durable exists until the timeline append)*: atomically consume the grant (GETDEL — **reuse and expiry are indistinguishable afterwards, both 410**), fetch the PENDING object (absent → 400 "nothing uploaded"), verify size ≤ maxBytes and recompute the sha256 server-side against the grant's declared digest (mismatch → 422 and the pending object is deleted; the signed checksum + content-length already block this on signature-enforcing stores), then run the exact base64 share path on the verified bytes — the `artifact.shared` append, audit, realtime, and policy are literally the same code (`shareValidatedBytes`), which writes the CANONICAL content-addressed key itself; the pending object is deleted after.
Response 201: same artifact view the base64 path returns.

Orphan object from an expired unfinalized grant: unreachable (its key is never referenced by any event) and inert.
