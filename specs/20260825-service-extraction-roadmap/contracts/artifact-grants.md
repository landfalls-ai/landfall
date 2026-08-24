# Contract: Artifact upload grants (US5)

Mounted only when `ARTIFACT_DIRECT_UPLOAD_ENABLED='true'` (house posture: route absent when off). Existing base64 path (`POST /o/:slug/incidents/:id/artifacts`) is unchanged and remains the CLI/edge contract.

## POST /o/:slug/incidents/:incidentId/artifacts/grant

Auth: session + member permission (same guards as artifact create today).
Request: `{ filename: string, contentType: string, sizeBytes: number }`
Validation: contentType against existing artifact type policy; sizeBytes ≤ MAX_ARTIFACT_BYTES; incident open to this member.
Response 201: `{ grantId, uploadUrl, method: 'PUT', headers: { 'content-type': ... }, expiresAt, maxBytes }`
`uploadUrl` is a presigned S3 PUT for a server-generated tenant/incident-prefixed key. TTL 5 minutes. Errors: 400 policy, 403 membership, 413 size.

## POST /o/:slug/incidents/:incidentId/artifacts/finalize

Request: `{ grantId }`
Server: single transaction marks grant used (`usedAt IS NULL` guard → 409 on reuse), HEADs the object (404 if absent → 400 "nothing uploaded"), verifies size ≤ maxBytes and content type (mismatch → 422 and the object is deleted), then appends the standard `artifact.shared` timeline event via the existing ArtifactsService path (audit, realtime, policy identical to today).
Response 201: same artifact view the base64 path returns.

Expired grant: finalize → 410; the orphan object (if any) is unreachable (key never referenced) and inert.
