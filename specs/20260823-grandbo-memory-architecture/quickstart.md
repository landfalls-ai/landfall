# Quickstart: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Revised 2026-08-20** — the senior design review caught two real setup bugs: the wrong
local embedding model (would silently fail on every write, research.md R4) and a setup
step that never actually applies the migration (research.md/review M8). Both corrected
below.

## New local prerequisite (unlike every prior feature in this harness line)

Every previous local-harness feature only needed models already pulled. This one needs one
more: `ollama pull mxbai-embed-large` (**not** `nomic-embed-text` — that model's native
output is 768 dimensions, which would silently fail every write against this feature's
`vector(1024)` column; `mxbai-embed-large` is natively 1024-dimension, matching production's
Titan Embed v2 default exactly — research.md R4). Without it pulled, embedding calls
degrade gracefully (FR-007: falls back to lexical-only, not an error) — but the whole
point of this feature (SC-001) can't be demonstrated locally until it's pulled.

## Applying the new migration (the step the original draft got wrong)

`pnpm nx run persistence:db:generate` only regenerates the Prisma client — it does NOT
apply any migration. The real command (this repo's own documented convention, e.g.
`specs/052-opsgenie-webhook-ingest/quickstart.md`):

```
cd libs/persistence && pnpm exec prisma migrate deploy
```

(or `db push` for a throwaway local schema sync — see `README.md`). Confirm the column
really exists before relying on anything else in this feature: `\d org_memory_entries`
should show `embedding | vector(1024)`.

Everything else is unchanged from `specs/119-local-investigation-harness/quickstart.md`:
`pnpm dev:up`, `ollama serve`, `pnpm nx serve core-api`.

## Per-story verification

**Story 1 (SC-001/002/003 — the core matching capability)**: this is the exact test
already run by hand once this session, now formalized:
1. Contribute (or let auto-extraction create) an entry describing a real failure in plain
   language — e.g. the `db-pool-exhaustion` scenario's own real hypothesis text.
2. Query with a genuinely different title/description of a related failure (SC-001's own
   test case: `checkout-api-slow-queries` against a DB-pool-exhaustion entry) — confirm a
   match now happens where it didn't before this feature.
3. Query with an exact identifier shared with an entry (SC-002) — confirm it still matches.
4. Query with something genuinely unrelated (SC-003) — confirm nothing is surfaced.

**Story 2 (SC-004/005 — both creation paths, plus backfill)**: run the harness's own
org-memory sequence (auto-extraction) and separately contribute a manual entry via
`POST /o/:slug/memory`; confirm both are embedded (`SELECT id FROM org_memory_entries
WHERE embedding IS NOT NULL`) and both are found by Story 1's own differently-worded-query
test. Run the backfill script against a pre-existing, pre-feature entry (there are several
real ones already in the local harness org from this session's own testing) and confirm it
becomes findable the same way.

**Story 3 (SC-006 — query topic quality)**: run a real investigation to the point it
consults org memory; pull the real timeline (`agent.query`/`source=org-memory` event, per
this session's own established narration fix) and confirm the `resource`/topic field
reflects real findings, not the incident's bare title — the same direct-DB-query method
already used to catch the ORIGINAL "it's just echoing the title" bug live.

**Story 4 (SC-007)**: the Story 1 test's real result (pass/fail, with evidence) is the
required record — not a separate task, the same run.

## What "done" means for this feature

Every story's Acceptance Scenarios have a real, recorded pass from an actual local run,
including a direct before/after on the exact scenario that exposed the original gap — not
only unit tests for `fuseRankings`/the embedding helpers (which cover the deterministic
pieces, per this whole harness line's standard).
