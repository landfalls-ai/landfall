# Research: Local Investigation & Validation Harness

All decisions below are grounded by reading the live source directly (paths/line
references given), not assumed from the earlier `.specify/local-investigation-harness/PLAN.md`
scoping conversation — that document seeded this feature but every mechanism claim here
was re-verified against current `dev` (post fast-forward, commit `5fa05d3`).

## R1 — Scenario materialization mechanism

**Decision**: Extend `libs/simulation/src/scenarios/` with new scenario factory files,
registered in `SCENARIOS` (`libs/simulation/src/scenarios/index.ts`). Each is a typed
`Scenario` (`libs/simulation/src/model.ts`) of baseline→fault→recovery phases, materialized
against LocalStack.

**Rationale**: Verified this registry already exists with 2 working scenarios
(`cloudfront-5xx`, `payments-degraded`) and a CLI (`libs/simulation/src/cli.ts`) that runs
one by key — this is a real, working extension point, not a design to build from scratch.
Reusing it satisfies Constitution Principle I (buy/adopt over build — the "build" here is
just data, not a new mechanism).

**Alternatives considered**: Ad hoc per-scenario JSON fixtures fed directly into the
harness. Rejected — duplicates the existing typed, seed-deterministic model for no benefit
and would drift from the one real materialization path production-shaped runs already use.

## R2 — Harness talks to core-api over real HTTP, not in-process

**Decision**: The harness drives `core-api`'s real REST API (`POST /o/:slug/incidents`,
`POST /o/:slug/incidents/:id/diagnose`, `GET/POST /o/:slug/incidents/:id/dashboard`,
`POST /o/:slug/incidents/:id/events` for chat, `GET/POST /o/:slug/memory`) rather than
importing and calling `runInvestigation()` in-process the way
`libs/diagnosis-agent/live-session.mjs` already does.

**Rationale**: `live-session.mjs` already exercises the in-process engine path and exists
for that purpose. The gap this harness fills is the **application-level wiring** —
timeline events, dashboard persistence, chat-reactive listener, org-memory citation
write — none of which the in-process harness touches. This is not hypothetical: the same
session that produced this feature's seed plan caught a real app-level-only bug this way
(`DIAGNOSIS_RUN_TIMEOUT_MS` defaulting to 120s, sized for Bedrock, too short for local
Ollama — invisible from `live-session.mjs`, which has no deadline at all, only visible once
driven through the real API). Confirmed real endpoints for this plan: `POST /o/:slug/incidents`
and `:id/events` (`apps/core-api/src/incidents/incidents.controller.ts:64,93`), `:id/diagnose`
(`apps/core-api/src/diagnosis/diagnosis.controller.ts:17`), `GET/POST .../dashboard`
(`apps/core-api/src/dashboards/dashboards.controller.ts:18,25`), memory admin/citations
(`apps/core-api/src/org-memory/org-memory-admin.controller.ts:41`,
`org-memory-summary.controller.ts:60,121`).

**Alternatives considered**: In-process reuse of `runInvestigation()` as the primary
driver. Rejected as the *primary* mechanism for the reason above, though nothing prevents
also using it for narrower unit-level checks later.

## R3 — Chat check is a real event, not a mocked reply

**Decision**: Post a `type: 'chat.message'` event with `actorType: 'human'` via the same
`:id/events` endpoint the web UI's composer uses, and poll the timeline for a reply.

**Rationale**: Confirmed `ChatReactionService`
(`apps/core-api/src/diagnosis/chat-reaction.service.ts:89`) gates on exactly
`event.type === 'chat.message' && event.actorType === 'human'`, and is enabled by default
(`CHAT_REACTION_ENABLED` defaults `'true'`, `libs/config/src/config.schema.ts:198`) — no
extra local config needed for FR-008 to be exercisable.

## R4 — Multi-investigator check uses the real Edge Bridge, via a spawned agent

**Decision**: The "additional investigator" in FR-009/010/011 is a real Claude Code agent
process, spawned by the harness's operator (or an orchestrating agent) with the `landfall`
MCP server's tools available, joining via the incident's real ticket link — the same
mechanism `EDGE_AGENT_INTEGRATION.md` describes for a teammate's own coding agent.

**Rationale**: This was decided with the operator during scoping (not re-litigated here);
confirmed real by direct use in this session (`mcp__landfall__join_war_room` etc. were
live MCP tools, not a design doc). A harness-internal fake client would not exercise the
real Edge Bridge auth/session/tool-registration path, defeating the point of the check.

**Alternatives considered**: A bespoke in-harness MCP test client. Rejected — doesn't
prove the real product mechanism works, only that a stand-in does.

## R5 — Org-memory citation mechanism, verified end-to-end

**Decision**: FR-012/013 rely on the already-shipped Grandbo citation pipeline:
`query_org_memory` tool → `diagnosis.service.ts`'s fire-and-forget
`orgMemoryRepo.recordCitation(tenantId, entryId, incidentId)` → `OrgMemoryCitation` row →
`GET /o/:slug/memory/:entryId/citations` → Grandbo UI's `GrandboEntryDetail` (lazy-loaded
via `useGrandboCitations`).

**Rationale — re-verified against source, not assumed from the prior planning
conversation's note** (which only asserted this from an old plan.md's own claim): confirmed
directly —
- `query_org_memory` **is** registered in `TOOL_NAMES` and **is** referenced in
  `SYSTEM_PROMPT` (`libs/diagnosis-agent/src/tools.mjs:238,265,281`,
  `system-prompt.mjs:33` — "Before raising your hypothesis, call query_org_memory...").
  This was flagged as a real prior gap (dead wiring) in a past plan, and is now confirmed
  fixed on current `dev`.
- The citation write is real and already wired:
  `apps/core-api/src/diagnosis/diagnosis.service.ts:420-431`, one row per
  `(tenantId, entryId, citingIncidentId)` (`OrgMemoryCitation`'s `@@unique`,
  `libs/persistence/prisma/schema.prisma:1086-1106`, migration `0042_org_memory_citations_and_manual`).
- The read path the harness will assert against is real:
  `org-memory-summary.controller.ts:121`, `GET :entryId/citations`.

**Alternatives considered**: none needed — this mechanism was the reason the harness's
Story 5 is buildable at all; had it still been dead wiring, this user story would have had
to be re-scoped as "verify it's wired" rather than "verify it works."

## R6 — "Related" investigation = same scenario key (from Clarifications)

**Decision**: Recorded in `spec.md`'s Clarifications — Story 5's second run reuses the
same scenario factory as the first, not a different-but-similar one.

**Rationale**: Deterministic, and matches how `OrgMemoryEntry` subject-addressing already
works (fixed `subject_type` + free-text `subject_key`, from the Grandbo feature this reuses)
— re-running the same scenario guarantees the second investigation's subject actually
matches what got captured, without needing to hand-design a "similar but different"
scenario pair for v1.

## R7 — Report format

**Decision**: A single structured (JSON + human-readable stdout) report per run, one line
per check (`FR-014`), written to a file under a `local-harness-reports/` directory (not
committed) as well as printed.

**Rationale**: Matches the existing `libs/diagnosis-agent/cassettes/trust.json` pass-rate
pattern in spirit (a durable, inspectable artifact) without inventing a new reporting
mechanism; simple enough not to need its own contract.

## R8 — No new NestJS service, no new migration

**Decision**: The harness is a Node ESM script + new scenario data files inside existing
libraries (`libs/diagnosis-agent/`, `libs/simulation/`) — not a new deployable app, not a
new Prisma model/migration. It reads existing `OrgMemoryCitation`/`OrgMemoryEntry` rows
directly (read-only) for its FR-013 assertion; it writes nothing to the database itself
outside of what the real API calls it makes already write.

**Rationale**: Constitution Principle VI (monorepo/NestJS discipline) governs deployable
services; this is dev tooling in the same shape as the already-established
`live-session.mjs`/`eval.mjs` precedent in `libs/diagnosis-agent`, which are also plain
ESM scripts, not NestJS apps. No new integration is added (Constitution v1.2.0's
"Integration requirements" gate is therefore N/A — confirmed no new provider/telemetry
type is introduced; the harness only reuses the existing `cloudwatch` signal plugin +
LocalStack, both already production-wired).

## Known local-dev gap, explicitly out of scope for this feature

Local Postgres bootstrapped via `prisma db push` (not real migrations) is missing the
`landfall_list_slo_tenant_ids()` SQL function from a raw-SQL migration, causing a harmless
but noisy recurring `SloEvaluatorService` cron error every 5 minutes on a freshly-bootstrapped
local DB (confirmed live this session). This harness does not depend on SLO evaluation and
is unaffected functionally, but the log noise could make a real Beacon/widget/chat failure
harder to spot by eye when reading raw `core-api` logs during a harness run. Not fixed here
— it's a pre-existing local-dev-bootstrap gap, not something this feature's scope owns;
recorded so a future pass on local-dev DX can pick it up.
