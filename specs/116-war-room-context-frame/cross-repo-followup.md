# Cross-repo follow-up: `landfalls-ai/landfall-cli`

Feature 116 ships the monorepo half only (research.md D12). This PR is what makes the endpoints
below actually reach an investigator's harness — until it lands, spec.md's SC-002/SC-003/SC-006
are proven against the endpoint contract (this repo's integration tests) but not yet experienced by
a real `landfall serve` session. Mirrors the shape of the incident-harness-edge-investigator
feature's own `cross-repo-followup.md` precedent.

## What changed on the monorepo side (what this PR consumes)

- `GET /o/:slug/incidents/:id/edge/context/frame` — a rendered `ContextFrame` (title/severity/
  status, established/open brief, live participants), replacing a bare event-type histogram.
- `GET /o/:slug/incidents/:id/edge/context/delta?sinceVersion=N` — `{items, routineCount}`, items
  classified `addressed`/`substantive`, never `routine`; replaces "newest 5, rest counted."
- `GET /o/:slug/incidents/:id/edge/context/search?q=...` — `{hits: [...]}`, real hits with
  `seq`/`type`/`by`/`snippet`/`occurredAt`; replaces a bare count.
- Full shapes: `specs/116-war-room-context-frame/contracts/edge-context-api.md`.
- Presence (`GET .../edge/presence`, `GET .../edge/summary`) is unchanged in response shape — no
  CLI change needed there, only server-side timing improved (live, not timeline-derived).

## Required CLI-side changes (`external/landfall-cli/src/tools.mjs`)

1. **`join_war_room`/`get_brief`** (currently `tools.mjs` L557-612): replace the
   `summarize(events)` event-type histogram with a call to `GET context/frame`, rendered as the
   incident title/severity/status + established/open brief + participants — this is the "real
   brief in one call" spec.md's US1 is about.
2. **`get_updates`/the in-band piggyback (`flushPending`, L422-447)**: replace the "newest 5, rest
   counted" rule with a call to `GET context/delta?sinceVersion=<cursor>`. `items` (already
   addressed/substantive, never routine) are shown in full; `routineCount` replaces the current
   `hidden.length + dropped` count. The addressed/substantive distinction can drive the same
   "prepend the urgent stuff" precedence `narrated()` already uses for vote requests.
3. **`search_context`** (L623-633): replace the `hits.length`-only return with a call to
   `GET context/search?q=...`, returning the actual `hits` (seq, type, by, snippet) instead of a
   bare count.
4. **`session.cursor`**: the CLI's own durable cursor should track `ContextFrame.version`/
   `FrameDelta.toVersion` going forward (they are the incident's `seq`, per research.md's "version
   == seq" decision — no new cursor concept needed, just confirm the CLI already treats `seq` this
   way, which it does).
5. **Presence/heartbeat**: no CLI change required — `POST .../edge/heartbeat` and
   `GET .../edge/presence` keep their existing request/response shapes.

## What is explicitly NOT part of this follow-up

- Tool consolidation (15 tools → fewer) — a separate, later feature (per the source architecture
  research's own phase split); this follow-up only changes tool CONTENT, not the tool count.
- The harness delivery ladder (PostToolBatch/asyncRewake/PreCompact hooks) — later work.
- Semantic/embedding search — `context/search` here is structured/keyword only (research.md D10).

## Verification once this PR lands

Run quickstart.md's manual step 4 in this repo's spec directory: `landfall serve` against a real
`core-api` (local or `dev`), join a real incident, confirm `join_war_room`/`get_brief` return the
rendered brief directly and `get_updates` never buries a directed chat message under a routine
count. Record the result there, not in this file.
