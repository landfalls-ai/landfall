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
Server: single transaction marks grant used (`usedAt IS NULL` guard → 409 on reuse), HEADs the object (404 if absent → 400 "nothing uploaded"), verifies size ≤ maxBytes, content type, and the checksum attribute against the grant's declared sha256 (mismatch → 422 and the object is deleted), then appends the standard `artifact.shared` timeline event (carrying that sha256) via the existing ArtifactsService path (audit, realtime, policy identical to today).
Response 201: same artifact view the base64 path returns.

Expired grant: finalize → 410; the orphan object (if any) is unreachable (key never referenced) and inert.
