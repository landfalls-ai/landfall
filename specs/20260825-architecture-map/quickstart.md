# Quickstart: Architecture Map

**Revision 2026-09-10 (post senior design review)**: §5 step 2 previously asked to "re-run the
§2 Markdown document's ingestion (re-upload the identical file...)" and expected a conflict —
this was itself a bug the review caught (M9): a byte-identical re-upload is now a documented
no-op (`status: 'duplicate'`), never a re-extraction, so it can never produce a conflict from
wording drift. §6 step 1(b) previously described the original-document link as serving redacted
bytes — corrected per the operator's retention decision (M4/S10): the original is admin-only and
raw; members read `redactedText`. §4 corrected for M3 (read routes are member-gated, not
guard-free).

## 1. Environment

Local stack as usual (`pnpm dev:up`, `pnpm nx serve core-api`, `pnpm nx serve web`). An org
admin account is needed for upload/correction; a second, non-admin member account for the
permission checks in §4. If the local model provider is `ollama` (CLAUDE.md's default,
`qwen3-coder:30b`), image-upload extraction (§2 step 3) may fall back to text-only per
`research.md` R5 — set `MODEL_PROVIDER=anthropic` with a real `ANTHROPIC_API_KEY`, or
`MODEL_PROVIDER=bedrock` against a real AWS account, to exercise the vision path end to end.

## 2. User Story 1 — upload a document, see it land in the map

1. As the admin: `POST /o/:slug/architecture-map/sources` with a small Markdown document
   describing two services and a dependency between them, `domain: "infrastructure"`.
   `202 { sourceId, status: "pending" }`.
2. Poll `GET /o/:slug/architecture-map/sources/:sourceId` until `status` leaves `"pending"`.
   Expect `"processed"` with the ingestion report naming the elements/relationship created.
3. Upload a diagram IMAGE (a PNG of a simple box-and-arrow diagram) with `domain: "code"`.
   Same polling; expect lower-fidelity but non-empty extraction, `confidence: "unconfirmed"`
   on everything it produced.
4. `GET /o/:slug/architecture-map`: both documents' content appears, each citing its source
   document by title (FR-003 acceptance scenario 2).
5. Upload a `.zip` file. `400 { code: "unsupported_type" }` before any store write (FR-004).
6. Upload a blank `.txt` file. `202`, then `status: "processed_empty"` with a stated reason —
   not a silent no-op (FR-005 acceptance scenario 4).

## 3. User Story 2 — the investigation starts with the map in hand

1. Declare an incident naming the service the Markdown document in §2 described.
2. As the diagnosis agent investigates, its `query_org_memory` tool call for that service's
   topic returns the architecture dependency alongside any org-memory facts, tagged
   `confidence: "established"` (a human-authored document) with the source document's title
   attributable in the room's activity feed (FR-017 acceptance scenario 1/2).
3. Open an incident on an org with an EMPTY architecture map (a fresh org). Confirm the
   investigation proceeds identically to today — no error, no delay (FR-018 acceptance
   scenario 3).
4. Simulate the architecture sub-query failing (e.g. temporarily break the query in a local
   branch, or exceed its inner timeout with a large synthetic dataset): confirm
   `findRelevant()` still returns the org-memory-only result within its existing timeout, never
   blocking investigation start (FR-018 acceptance scenario 4).

## 4. User Story 3 — view and correct the map

1. As the non-admin member (a real member of THIS org — `PoliciesGuard` + `member` relation,
   M3): `GET /o/:slug/architecture-map` succeeds. `PATCH /o/:slug/architecture-map/elements/:id`
   returns `403` (FR-011 acceptance scenario 4).
2. As the admin: `PATCH` the same element's `summary` to something deliberately different.
   `GET /o/:slug/architecture-map` reflects the correction immediately; the element's
   `humanCorrected` is now `true`.
3. Re-run the §2 Markdown document's ingestion (re-upload the identical file, or a revised
   version with the SAME service but a different summary). Confirm an `ArchitectureConflict`
   is created rather than the human's correction being silently overwritten (FR-014,
   User Story 4 acceptance scenario 3) — `GET /o/:slug/architecture-map`'s `conflicts` array
   shows it, `existingSnapshot` matches the human's correction.
4. Resolve the conflict with `resolution: "keep_existing"`. Confirm the map still shows the
   human's correction and the conflict moves to `resolved`.

## 5. User Story 4 — re-upload updates in place

1. Upload a document describing service A depending on service B. Note its `sourceId` (call it
   `S1`).
2. Re-upload the EXACT SAME file (byte-identical). Confirm `202 { sourceId: S2, status:
   "duplicate" }` referencing `S1` — no extraction ran, no new events, no conflict (M9's fix:
   this used to be documented as producing a conflict, which was itself a bug — identical bytes
   can never contradict themselves).
3. Upload a REVISED version of the document (different bytes) where A now depends on C instead
   of B, with `supersedesSourceId: S1` set explicitly (M9 — never inferred from filename).
4. `GET /o/:slug/architecture-map`: the A→C relationship is present; the A→B relationship is
   marked `status: 'deleted'` (recorded via an appended `.deleted` event, `data-model.md` §7d —
   never a direct field mutation) — no duplicate A→B/A→C pair sitting side by side as if both
   were current (FR-015 acceptance scenario 1).
5. Repeat step 3 WITHOUT `supersedesSourceId`. Confirm the new document's content is added as an
   independent source — matched only by element/relationship identity key, no deletion pass runs
   against the earlier upload's other content.

## 6. Security checks

1. Upload a document containing a synthetic fake credential (e.g. a string shaped like an AWS
   access key, `AKIA` + 16 chars — never a real one). Confirm: (a) the ingestion report shows
   `secretsRedactedCount > 0`; (b) `GET .../sources/:sourceId` returns `redactedText` with the
   credential redacted — this is what every member reads (SC-007).
2. As the ADMIN: `GET .../sources/:sourceId/download` returns the RAW original bytes, credential
   and all (operator's retention decision, M4/S10) — admin-only by design, not a redaction bug.
3. As the non-admin member: repeat step 2. Confirm `403` — reading the map is member-level
   (FR-010), reading the raw source bytes is admin-level, and these are genuinely different
   permission checks on genuinely different routes (M4).
4. As a member of a DIFFERENT organization, attempt `GET /o/:other-slug/architecture-map` —
   confirm the standard tenant-isolation 403/404 (RLS + `PoliciesGuard`'s `member` check,
   `research.md` R4/R7/R15 — a `SessionAuthGuard`-only route would NOT have caught this, per M3).
