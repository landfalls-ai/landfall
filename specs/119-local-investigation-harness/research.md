# Research: Local Investigation & Validation Harness

All decisions below are grounded by reading the live source directly (paths/line
references given), not assumed from the earlier `.specify/local-investigation-harness/PLAN.md`
scoping conversation — that document seeded this feature but every mechanism claim here
was re-verified against current `dev` (post fast-forward, commit `5fa05d3`).

**Revision note (2026-08-19, post senior design review)**: the review found 9 mechanism
errors and 8 must-fix gaps in the first draft of this document (dashboard read path,
chat-reply gating, incident-creation path, missing runtime prerequisites, an unevaluated
existing library that duplicates this feature's own report/assertion design, a Node/TS
execution mismatch, a false SC-001/FR-009 dichotomy, and a secret-caching defect). R2-R4,
R7, R8 below are corrected in place (not left as the original wrong text) and R9-R12 are
new. This is the same discipline the review itself was run under — corrections recorded
here rather than silently overwritten, so the mistake and the fix are both visible.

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

## R2 — Harness talks to core-api over real HTTP, not in-process, incident created via the trigger path

**Decision**: The harness drives `core-api`'s real REST API — but incidents are created by
**firing the scenario's own trigger** (`POST /o/:slug/triggers/ingest` with a minted
per-org ingest token, exactly what `libs/simulation`'s runner already does via
`PhaseSpec.fireTrigger`, `libs/simulation/src/runner/runner.ts:113-118`,
`cloudfront-5xx.ts:201`), **not** a bare `POST /o/:slug/incidents`. Then
`POST /o/:slug/incidents/:id/diagnose`, `GET .../dashboard` (see R2a below for the real
read path), `POST .../:id/events` for chat, `GET/POST /o/:slug/memory`. Auth is a Bearer
JWT from `POST /auth/register`/`/auth/login` (`apps/core-api/test/integration/flows.ts:20-38`),
not a session cookie.

**Rationale (corrected — the original draft's incident-creation choice was wrong)**: a
bare-created incident has an empty timeline, so `deriveOpeningNarrative` falls back to
`{ narrative: 'No description was provided yet for this incident.', entityHint: 'an
unspecified entity' }` (`apps/core-api/src/diagnosis/opening-context.ts:40-41,99`) —
Beacon would investigate "an unspecified entity" for *every* scenario, defeating
FR-002/SC-002's whole point (genuinely distinct root causes). Firing the real trigger
yields `origin: 'trigger'` with the scenario's actual title and entity hint
(`opening-context.ts:76-84`); the ingest token is mintable via the owner/admin-gated
`POST .../ingest-token` (`apps/core-api/src/triggers/triggers.controller.ts:78`).

Driving the real HTTP API (rather than `live-session.mjs`'s in-process
`runInvestigation()`) is still the right call for the application-level wiring this
harness exists to catch — confirmed live this session (`DIAGNOSIS_RUN_TIMEOUT_MS`
defaulting to 120s, invisible from the in-process path, only visible once driven through
the real API). Confirmed real endpoints: `POST /o/:slug/incidents/:id/events`
(`incidents.controller.ts:93`), `:id/diagnose` (`diagnosis.controller.ts:17`), memory
admin/citations (`org-memory-admin.controller.ts:41`, `org-memory-summary.controller.ts:60,121`).

**New risk flagged by this correction**: `AppendEventSchema` requires `expectedSeq`
(`libs/contracts/src/dto/incidents.ts:15`, optimistic concurrency) — posting the FR-008
chat message while an investigation is actively appending events can 409. The harness
MUST retry on 409 with a fresh `expectedSeq` read, not treat a single 409 as a check
failure.

**Alternatives considered**: In-process reuse of `runInvestigation()` as the primary
driver — rejected for the reason above (already true in the original draft). Bare
`POST /o/:slug/incidents` for incident creation — rejected per this correction.

## R2a — Dashboard read path: the timeline's `agent.widget.*` events, not `GET .../dashboard`

**Decision**: FR-006's widget check reads the incident's timeline for
`agent.widget.requested`/`agent.widget.validated`/`agent.widget.executed` events (the
same projection `apps/web/src/widgets/projectWidgets.ts:50` uses for the live canvas),
optionally resolving a widget's data via `GET .../widgets/:widgetId/data`
(`dashboards.controller.ts:50`, which falls through to `getAgentWidgetData`,
`dashboards.service.ts:119`).

**Rationale (corrected — the original draft's read path was wrong and would 404)**:
`DashboardsService.getDashboard` is a projection over `dashboard.version.created` events
**only** (`dashboards.service.ts:17,88-91`), written **only** by `build()`, i.e.
`POST /dashboard` — a human/manual dashboard build. The source states plainly at `:116`:
*"feature 005: agent-built widgets live on the timeline (`agent.widget.*`), not in a
dashboard version."* A purely Beacon-driven incident has no dashboard version at all, so
`GET .../dashboard` 404s (`dashboards.controller.ts:20`) — the original plan's FR-006
check would have failed on every real run, not just regressions.

## R3 — Chat check: the message must explicitly address the agent, and the incident must be open

**Decision**: Post a `type: 'chat.message'` event, `actorType: 'human'`, whose text either
starts with the literal token `Beacon` or contains an `@agent`-style mention, on an
incident that is not yet `resolved`/`closed`, via the same `:id/events` endpoint the web
UI's composer uses; poll the timeline for a reply.

**Rationale (corrected — the original draft's gate was wrong and the check would have
silently failed against correct product behavior)**: `chat-reaction.service.ts:89`'s
`event.type === 'chat.message' && event.actorType === 'human'` check is explicitly labeled
in its own source as a `// fast loop guard`, not the real gate. The real gate is
`shouldReact(event, status, mention)` (`chat-reaction.service.ts:94`, defined in
`apps/core-api/src/diagnosis/reaction-policy.ts:72-82`), which additionally requires
`isIncidentOpen(status)` (`:79`, `RESOLVED_STATUSES`-derived) and
`isDirectedAddress(text, mention)` (`:81`, defined `:58-63` — `@agent` or a leading
`beacon` token). A broader "any question or mention" trigger
(`isQuestionOrMention`) exists in the same file but is explicitly demoted and is *"no
longer the thing that authorizes a real, costed LLM call"* (`:24-29`, feature
20260818-202035) — a plain, undirected question genuinely gets no reply on current `dev`,
by design. `CHAT_REACTION_ENABLED` defaults `'true'` (`libs/config/src/config.schema.ts:198`,
confirmed correct in the original draft) — no extra local config needed once the message
itself is correctly addressed.

## R4 — Multi-investigator check drives the real `landfall serve` binary from inside the harness script

**Decision**: The "additional investigator" in FR-009/010/011 is the real, installed
`landfall-cli` binary (`landfall serve`), spawned as a child process and driven over
stdio JSON-RPC MCP directly from the harness script itself — reusing the exact
`McpProcess` driver `apps/core-api/test/integration/mcp-bridge.ts` already implements
(`spawn(process.execPath, [LANDFALL_BIN, 'serve'], ...)`, `.call('join_war_room', ...)`
etc.), not a spawned Claude Code agent process.

**Rationale (corrected — the original draft's design conflicted with its own spec and
missed real, closer-fitting prior art)**: the original decision ("spawned by the harness's
operator or an orchestrating agent") directly contradicts spec.md SC-001, which requires
the whole five-area report in **one command/action with no manual steps in between** — a
human/agent-in-the-loop spawn cannot satisfy that. `McpProcess` is scriptable, deterministic
(no LLM judgment in the loop — every tool call is explicit, which is exactly what a
repeatable regression check needs), and is *more* faithful to FR-009's own wording ("the
same mechanism a human teammate's own tooling would use") than a Claude Code agent would
be, since it drives the literal binary a customer installs (`landfall-cli` as a git-pinned
devDependency, `apps/core-api/package.json:65` — feature 050's rationale: proving the exact
artifact customers install, not an internal copy that could silently diverge from it).
Confirmed: `edge-live-investigation.integration-spec.ts` and
`incident-lifecycle.integration-spec.ts` (`:99-121`) both already prove `landfall serve`
advertises `join_war_room`, `get_updates`, `get_brief`, `post_finding`, `propose_action` —
exactly what FR-010/011 need.

**Alternatives considered**: A spawned Claude Code agent (the original decision) — rejected
per SC-001 above. A bespoke in-harness fake MCP client — rejected (unchanged from the
original reasoning): doesn't prove the real Edge Bridge mechanism works, only that a
stand-in does. `McpProcess` avoids this false choice entirely — it's neither a fake client
nor a human-in-the-loop agent, it's the real binary driven deterministically.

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

**Correction (post senior design review) — what "cited" operationally means**: the source
itself defines "cited" as *"the diagnosis agent's `query_org_memory` tool call matched
this entry"* (`diagnosis.service.ts:411-419` comment), and matching is pure tag-overlap
(`libs/org-memory/src/relevance.ts:49-63`) — not a semantic judgment that the model's
reasoning actually incorporated the knowledge. FR-012/013 are reworded (see spec.md) to
assert this operational definition rather than "actually drawn on," which the harness
cannot observe or prove.

## R6 — "Related" investigation = same scenario key (from Clarifications)

**Decision**: Recorded in `spec.md`'s Clarifications — Story 5's second run reuses the
same scenario factory as the first, not a different-but-similar one.

**Rationale**: Deterministic, and matches how `OrgMemoryEntry` subject-addressing already
works (fixed `subject_type` + free-text `subject_key`, from the Grandbo feature this reuses)
— re-running the same scenario guarantees the second investigation's subject actually
matches what got captured, without needing to hand-design a "similar but different"
scenario pair for v1.

## R7 — Report format and where run-local artifacts live

**Decision**: A single structured (JSON + human-readable stdout) report per run, one line
per check, written to a file under `libs/diagnosis-agent/local-harness/.runs/` (a path
**added to `.gitignore`** as an explicit task) as well as printed. The cached throwaway-org
session credential (a Bearer JWT, R2) lives in the same gitignored directory, never in a
tracked path.

**Rationale (corrected — the original draft had a real secret-handling defect)**: the
original draft claimed `.specify/local-investigation-harness/.session` and
`local-harness-reports/` were "gitignored" without verifying it — neither pattern
actually appears in `/Users/pickjonathan/WorkSpace/landfall/.gitignore`, and
`.specify/` is itself a git-**tracked** directory (confirmed via `git ls-files .specify`
returning real files). Caching a session JWT there would have committed a live credential
to source, a direct Constitution Principle II violation ("Secrets MUST live in a dedicated
secret store... never in source or plaintext config"). Moving run artifacts into
`libs/diagnosis-agent/` (where the harness code itself lives, not the spec-artifacts
directory) and adding an explicit `.gitignore` task closes this.

The report format itself is otherwise unchanged from the original decision — matches the
existing `libs/diagnosis-agent/cassettes/trust.json` pass-rate pattern in spirit, and (per
R10 below) reuses `@landfall/incident-sim`'s `PitfallAssertion`-shaped verdict fields
rather than inventing a parallel report shape.

## R8 — No new NestJS service, no new migration; FR-013 reads via the real API, not Prisma directly

**Decision**: The harness is TypeScript (see R11) + new scenario data files inside
existing libraries (`libs/diagnosis-agent/`, `libs/simulation/`) — not a new deployable
app, not a new Prisma model/migration. It reads back citations for its FR-013 assertion
via the existing `GET /o/:slug/memory/:entryId/citations` endpoint, not a direct Prisma
query.

**Rationale (corrected — the original draft contradicted itself and its direct-Prisma
option was actively hazardous)**: the original draft's own plan.md/research.md disagreed
with data-model.md about whether FR-013 reads via Prisma or the API. Resolved in favor of
the API: a bare by-tenant-id Prisma read is exactly the shape that returns **zero rows
under FORCE RLS** unless the tenant context is set correctly first
(`apps/core-api/src/org-memory/org-memory-extraction.service.ts:223` documents this
exact hazard) — going through the already-tenant-scoped, already-correct API endpoint
avoids re-deriving that context handling inside the harness for no benefit.

**Rationale**: Constitution Principle VI (monorepo/NestJS discipline) governs deployable
services; this is dev tooling in the same shape as the already-established
`live-session.mjs`/`eval.mjs` precedent in `libs/diagnosis-agent`, which are also plain
ESM scripts, not NestJS apps. No new integration is added (Constitution v1.2.0's
"Integration requirements" gate is therefore N/A — confirmed no new provider/telemetry
type is introduced; the harness only reuses the existing `cloudwatch` signal plugin +
LocalStack, both already production-wired).

## R9 — Runtime prerequisites the harness must set up, not just check for (new)

Three real, load-bearing config/state requirements the original draft never surfaced,
found by the senior design review:

1. **`DIAGNOSIS_DATA_SOURCE` defaults to `'scenario'`** (`libs/config/src/config.schema.ts:196`).
   Unless set to `'live'`, `diagnosis.service.ts:318` takes the *recorded-fixture* branch —
   the agent never touches LocalStack and **every scenario silently produces the same
   canned CloudFront investigation**, which would make FR-002/SC-002 a false green. The
   harness's preflight (FR-016) MUST verify this is set to `'live'`, not merely proceed.
2. **The org needs a configured `aws` connection** pointed at LocalStack, or `cloudwatch`
   isn't offered as a capability at all — `SignalsService.listPlugins(tenantId)` drives
   what `buildLiveScope` can offer (`apps/core-api/src/diagnosis/live-data.ts:169-178`),
   and an unconfigured org gets `"not-configured: no \"aws\" connection is configured for
   this organization"`. The harness's org-bootstrap step MUST call
   `POST .../integrations/aws/configure` with LocalStack's `endpoint` field
   (`libs/integrations/src/aws-adapter.ts:221-225`, whose `verify()` does a real STS
   `GetCallerIdentity` LocalStack serves, `:250`) before the first scenario run.
3. **`DIAGNOSIS_RUN_TIMEOUT_MS` still defaults to 120,000** on current `dev`
   (`config.schema.ts:172`) — the exact under-sized-for-local-Ollama default this
   feature's own seed research already found live. FR-005's 10-minute budget requires this
   set to `≥ 600000` in the harness's own local `.env`, same as this session's earlier fix.
   Note it also deadlines the chat-reactive reply (`chat-reaction.service.ts:414`) — raising
   it interacts with, but does not conflict with, FR-008's independent 2-minute budget for
   that specific check.

## R10 — Reuse `@landfall/incident-sim`'s assertion/ledger shape (Principle I, new)

**Decision**: The harness's `Check`/`Report` entities (data-model.md) adopt the same field
shape `@landfall/incident-sim` already established — `{ id, verdict: 'pass' | 'fail',
evidence, shortfall: string | null }` per assertion (`libs/incident-sim/src/types.ts:21-27`),
composed by a `runAllX(run)`-style function and rendered by a `formatLedger`-style function
(`libs/incident-sim/src/index.ts:33-56`) — rather than the original draft's separately
invented `{ name, status, expected, observed, durationMs }` shape.

**Rationale**: Principle I requires recording what was evaluated before building
infrastructure-shaped plumbing. `@landfall/incident-sim` (feature
`specs/20260812-010632-incident-harness-edge-investigator/`) is a **pure, I/O-free**
assertion core over a `HarnessRun` (`{ events, toolCallLog, dbSnapshot }`) with exactly
this shape already reviewed, shipped, and tested — its own 8 pitfall assertions (A1-A8:
corroboration gate, artifact durability, second-opinion, freshness-badge honesty,
conclusion reconciliation, adaptiveness, templated-disclosure, divergence correctness) are
about a *different* concern (vetting/admission-gate pitfalls) and are **not** reused
directly — this feature's five checks are new, domain-specific assertions — but the type
shape and composition pattern are reused rather than re-invented in parallel. This also
directly surfaces the evidence discipline `PitfallAssertion` already enforces (every
verdict, pass or fail, must carry a `seq`/`dbRow` reference) — a stronger form of FR-014's
"diagnosable without re-running" requirement than the original draft's free-text
`expected`/`observed` fields alone would have given.

Also reused: `mcp-bridge.ts`'s `McpProcess` for R4's multi-investigator driver (already
covered above), and the existing `incident-lifecycle.integration-spec.ts` as a structural
reference for one full trigger→investigate→(approve)→closure flow already proven against
this exact stack — this harness does not import that spec directly (it's a Testcontainers
Jest spec, a different execution mode, R11 below), but its sequencing is the reference
this harness's own orchestrator follows.

**Alternatives considered**: Inventing a parallel report/assertion shape (the original
draft's choice) — rejected once the existing library was found; no reason for two
incompatible "pass/fail with evidence" conventions to exist in the same monorepo.

## R11 — Execution runtime: TypeScript via `ts-node`, not plain `.mjs`

**Decision**: The harness (`libs/diagnosis-agent/local-harness/`) is written in
TypeScript and run via `ts-node` (an `nx:run-commands` target, matching
`libs/simulation/project.json`'s existing `run`/`ctf`/`traffic` targets), not plain Node
ESM `.mjs`.

**Rationale (corrected — the original draft's stated dependencies were not actually
importable the way it assumed)**: the original plan listed `@landfall/simulation` and
`@landfall/persistence` as dependencies of a `.mjs` script. Both (and `@landfall/signals`)
publish **TypeScript source** as their package entrypoint (`"main": "src/index.ts"`) with
no compiled JS output for a plain Node ESM loader to resolve — the existing precedent for
consuming them is exactly the `ts-node`-based nx targets `libs/simulation/project.json`
already defines. A `.mjs` harness could not have `import`ed either library at all.

**Alternatives considered**: Compiling the two libraries to plain JS first — rejected,
adds a build step this feature doesn't otherwise need and diverges from the established
`ts-node` convention. Shelling out to `nx run simulation:run` as a subprocess instead of
importing — rejected as the primary mechanism (adds process-spawn overhead and a
JSON-over-stdout parsing layer for no benefit when a direct TS import is available), though
the multi-investigator check already does spawn a subprocess for an unrelated, necessary
reason (R4).

## R12 — Anti-vacuity requirement (new, from the review's reasoning-quality note)

**Decision**: Every check MUST assert it observed real, scenario-specific agent-produced
evidence (e.g., a non-fixture `agent.query` event against a resource named in the running
scenario) as part of its pass condition — never merely the absence of a failure signal.

**Rationale**: The review flagged that R9(1)'s fixture-mode default and the dashboard
read-path bug (R2a) would both have produced a "green" report while testing nothing —
and that this exact trap already bit the prior, closely related harness feature
(`incident-lifecycle.integration-spec.ts:17-43`: *"EVERY diagnosis-agent-specific
assertion passed VACUOUSLY"* when no LLM was actually present). A harness whose failure
mode is a false pass is worse than one that fails loudly, since it erodes trust in every
other check it reports alongside the vacuous one.

## Known local-dev gap, explicitly out of scope for this feature

Local Postgres bootstrapped via `prisma db push` (not real migrations) is missing the
`landfall_list_slo_tenant_ids()` SQL function from a raw-SQL migration, causing a harmless
but noisy recurring `SloEvaluatorService` cron error every 5 minutes on a freshly-bootstrapped
local DB (confirmed live this session). This harness does not depend on SLO evaluation and
is unaffected functionally, but the log noise could make a real Beacon/widget/chat failure
harder to spot by eye when reading raw `core-api` logs during a harness run. Not fixed here
— it's a pre-existing local-dev-bootstrap gap, not something this feature's scope owns;
recorded so a future pass on local-dev DX can pick it up.
