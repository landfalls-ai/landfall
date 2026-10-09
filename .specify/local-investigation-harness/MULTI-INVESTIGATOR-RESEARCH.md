# Research: Multi-investigator collaboration harness

**Date:** 2026-08-25. **Status:** Phase 1 and the sharing plays BUILT 2026-09-13 as
`libs/diagnosis-agent/local-harness/collab/` (`pnpm nx run diagnosis-agent:collab-harness`);
see `COLLAB-QUICKSTART.md` in this directory. G2 was fixed earlier (the harness spawns the Go
binary). G3 (no artifact read tool at the edge) stands. Not built: Mode A agentic runs, the
CXI driver comparison, the noise-budget and addressed-message plays.
**Ask (operator):** a repeatable way to load different incident scenarios, connect several
harnesses (Claude Code, Cursor, Codex, ...) driven by several different users of the same
organization to one ongoing investigation, and then measure/debug: artifact upload by
investigator A being available to investigator B on demand, the efficiency of new-finding
suggestions reaching other investigators, the efficiency of main-context sharing, and the
sub-investigation surfaces.

Grounded in a direct read of the current worktree, then **re-validated against fresh
`origin/dev` (commit `cdb7c954`, 2026-08-25) and the CLI at its dev-pinned tag v0.7.3**
— see §0. Prior art: `PLAN.md` in this directory (2026-08-19 draft) and the shipped
feature 119/120 harness that realized most of it.

---

## 0. Validation against origin/dev (2026-08-25)

The worktree this research started from was behind; every claim was re-checked against
`origin/dev` and CLI v0.7.3 (`git show origin/dev:…`, `git -C external/landfall-cli show
9c735b6:…` — the submodule pointer on dev, which `git describe` maps to v0.7.3):

- **G1 (multi-user gap), G4 (no client-side telemetry), G5 (no choreography): unchanged, stand as written.**
- **G2 (stale CLI in the harness): confirmed and worse.** `origin/dev`'s
  `apps/core-api/package.json` still pins `landfall-cli` at `#v0.1.1` and
  `bootstrap.ts`/`mcp-investigator.ts` still resolve `bin/landfall.mjs` and spawn it with
  node. The real CLI is now **v0.7.3** — 6 minor versions ahead — and everything in
  v0.7.x (the background bridge, below) is invisible to the scripted investigator.
- **G3 (no artifact read for edge agents): confirmed at v0.7.3.** The tool list gained
  exactly one tool since v0.6.2 (`share_with_room`) — still no artifact list/fetch. The
  new presigned artifact grants (spec 20260825 US5, merged in PR #2008) are **upload-path
  only** and its FR-012 states explicitly "the CLI/edge upload path is unchanged".
- **New fact 1 — the background war-room bridge (CLI v0.7.0–v0.7.3, spec
  20260822-092836, closed out on dev in PR #2011).** Room-sync is decoupled from the main
  agent: a spool → mirror → background worker pipeline, a fire-and-forget
  `share_with_room` tool, an activity lane, redaction, vetting instructions, and
  via-bridge provenance in the room; live push wakes the worker as of v0.7.3. This adds a
  **second sharing path** the harness must measure (see the amended §3c): foreground MCP
  tool calls vs. background bridge delivery are now different latency/provenance paths.
- **New fact 2 — service extraction (spec 20260825, PR #2008).** diagnosis worker,
  trigger-ingest, and realtime-gateway are now separate *entrypoints* inside
  `apps/core-api` (`serve-background-worker` / `serve-trigger-ingest` /
  `serve-realtime-gateway`), gated by env flags (`BACKGROUND_ROLES`,
  `DIAGNOSIS_EXECUTION=queue`). **Flags unset = today's inline monolith behavior**, so
  the harness's "one `core-api` process serves everything" prerequisite still holds by
  default; an "extracted topology" run mode (separate realtime-gateway process) is a
  worthwhile later variant since that is the real deploy shape.
- Design consequence: unchanged in structure; amendments are confined to §3c play 2a and
  the Phase-0 list (spawn the Go binary, account for the bridge worker's background
  traffic in the telemetry recorder).

---

## 1. What already exists (verified in source)

Three test surfaces already cover pieces of this ask:

### 1a. `libs/diagnosis-agent/local-harness` (features 119 + 120 — shipped)
On-demand, single command (`pnpm nx run diagnosis-agent:local-harness --scenario=<key>`),
against a live local `core-api` + Ollama. Per run: bootstraps ONE throwaway org with ONE
admin user (`bootstrap.ts`), materializes a scenario against LocalStack, fires the real
ingest trigger, runs Beacon, checks widgets/chat, and runs exactly ONE scripted extra
investigator: `mcp-investigator.ts` mints a share link **as the same admin user** and
spawns `landfall serve` over stdio MCP. Grandbo citation check runs the same scenario
twice in the same org.

**Scenario registry** (`libs/simulation/src/scenarios/index.ts`): 6 scenarios —
`cloudfront-5xx`, `payments-degraded`, `db-pool-exhaustion`, `queue-backlog`,
`cache-stampede`, `adversarial-misleading`. Loading "different kinds of incidents" is a
solved problem; new scenarios are new files in the same shape.

### 1b. `libs/incident-sim` + the incident-lifecycle Testcontainers harness (feature 20260812-010632)
A trigger-to-completion harness with **8 pure, deterministic pitfall assertions** over a
recorded `HarnessRun` (timeline + tool-call log + DB snapshot): corroboration gate,
**artifact durability (A2)**, second opinion, freshness honesty, conclusion
reconciliation, adaptiveness, templated disclosure, divergence correctness. This is the
right *assertion architecture* to extend: pure functions over a recorded run, no I/O,
unit-testable without a stack. But it too drives a single investigator.

### 1c. `ctf-sub-investigation.integration-spec.ts` (feature 022)
Proves the sub-investigation mechanism: an edge agent posts `kind:'widget'` contributions
(its own sub-investigation dashboard), the server consolidates them onto the one shared
timeline attributed by `humanActorId` + `agentInstanceId`, code/dataDescriptor smuggling
is dropped, and the postmortem counts the contribution. Single user, single agent.

### 1d. Product mechanics the harness would exercise (current state)

- **Identity**: an edge session's `humanActorId` is the **share-link minting user's**
  subject (`edge-share.service.ts:79,165,176`). So "investigator B as a different user"
  requires B's own authenticated session to mint B's own share link — there is no way to
  impersonate a second user through one token. A guest path also exists (join-before-create,
  `guestId`), useful for an "outside collaborator" variant.
- **Harness diversity**: the Go CLI's installer supports Claude Code, Cursor, VS Code,
  Codex, Claude Desktop, Windsurf (`external/landfall-cli/internal/install/harnesses.go`).
  All of them run the **same** `landfall serve` stdio MCP server — harness diversity is
  config-file diversity, not protocol diversity. For testing, "different harnesses" ≡
  different MCP *clients* driving identical tool surfaces; the wire behavior is the same.
- **Context sharing** (feature 116 + arch doc `docs/architecture/context-sharing-architecture.md`):
  `GET .../edge/context/frame|delta|search`, ranked delivery (P0 addressed-to-you /
  P1 new findings from others / P2 counted-only plumbing), per-instance server-side
  cursors, presence as ephemeral state, frame version/freshness stamp. The arch doc's
  Phase 0/1 **success criteria are the efficiency metrics the operator wants**, already
  written down: <30 timeline events per agent-hour, join-to-first-useful-context <4 KB in
  one call, delivered lines ≥80% non-plumbing, a human @-mention reaches a busy agent
  within one tool call (<30 s).
- **CXI seam** (features 117/118): the frame/delta/search + presence path sits behind a
  `RoomStateService` port with Postgres and gRPC drivers. A collaboration harness doubles
  as the missing *live comparative* workload for driver A/B runs.
- **Vetting/attention**: stage/corroborate/contest quorum lives server-side
  (`GET .../vetting/attention`); the CLI renders piggyback vote-request lines and a Stop
  hook (`internal/narrate/attention.go`). "Efficiency of suggestions" is measurable here:
  did a staged claim's vote request reach the other investigators, in how many tool
  calls, and did quorum resolve?
- **Grandbo** (20260823 hybrid retrieval, CODE COMPLETE not merged): org-memory is
  tenant-scoped; cross-investigation citation checking already exists in the 119 harness
  and carries over unchanged to a multi-user org.

---

## 2. Gap analysis — what the ask needs that does not exist

### G1. Multiple users, multiple concurrent investigators (the core gap)
Every existing surface is single-user, single-extra-investigator. Needed:
- Bootstrap N **members of one org**: `registerOrLogin()` per user + org invitations
  (base-infrastructure invitation flow, or the integration suite's `onboardUser` +
  member-join pattern). Cache N tokens in `.runs/`.
- Mint **one share link per user** (each `POST .../edge/share-link` with that user's
  token) and spawn N concurrent `landfall serve` processes, each with its own
  `LANDFALL_AGENT_LABEL` and its own ticket. Concurrency is safe: scripted investigators
  make no LLM calls, so the "one Ollama inference at a time" lock (feature 120) only
  constrains Beacon itself, not the investigator fleet. The 119 PID lock currently
  serializes whole harness invocations — the collab mode lives *inside* one invocation,
  so no lock change is needed.

### G2. Stale CLI pin breaks the "real product mechanism" claim
`apps/core-api/package.json:66` pins `landfall-cli` at **`github:...#v0.1.1`** (the old
Node CLI), and `bootstrap.ts:resolveLandfallCliBin()` resolves `bin/landfall.mjs` and
spawns it **with `process.execPath` (node)**. The real CLI is now **Go v0.6.2**
(`bin/landfall`, Node dropped in v0.6.1/0.6.2; this very worktree's branch fixed
T058 live-push false-completion). A multi-investigator harness built on the v0.1.1 Node
CLI would test a dead artifact — including missing the **realtime live-push** path that
only became real in v0.6.2. **Phase-0 fix**: resolve/spawn the Go binary directly
(no `process.execPath`), pin to the current tag, and prefer a locally-built
`external/landfall-cli` binary when the submodule is initialized.

### G3. Artifact on-demand fetch — probable product gap, must be confirmed live
The Edge Bridge has `upload_artifact` (POST, 5 MiB cap, allow-listed types → S3 write →
`artifact.shared` timeline event) but **no artifact read tool at all**: no list, no
fetch. Investigator B sees the `artifact.shared` event metadata via
`get_updates`/`read_timeline`/`search_context` (sourceType `artifact` exists in the
search enum), but the bytes live behind `GET /o/:slug/incidents/:id/artifacts/:artifactId/open`
— a **web-session** surface (`SessionAuthGuard` + `member` policy; edge tokens are
default-deny outside edge routes per `edge-share.service.ts`'s own doc). So the exact
test the operator wants ("B gets fed with the artifact on his demand") will likely
**fail by design today** for agent investigators. That is a legitimate first output of
the harness — a red assertion — but the follow-up is a product feature: either an edge
`get_artifact`/`open_artifact` MCP tool (server: an edge-scoped read endpoint reusing
`ArtifactsService.open`'s hardening), or documenting that artifact consumption is
human-web-only. Verify live before asserting: it is possible the edge session passes the
guard (both audiences are minted by the same issuer) — the research read says no, but
this is exactly the class of claim the 119 review cycle showed must be checked against a
running stack.

### G4. No efficiency instrumentation on the client side
Server-side ranking exists, but nothing records **per-investigator delivery telemetry**:
when a finding/claim/artifact/chat message was published (timeline `seq` + timestamp) vs.
when each *other* investigator actually received it (which tool call, how many calls
after publish, how many bytes, P0/P1/P2 class, or never). The scripted MCP driver is the
natural place to log this: every `tools/call` request/response already flows through one
`McpProcess.call()` choke point. Record `{investigator, tool, tMs, requestBytes,
responseBytes, deliveredItems[]}` per call and the rest is pure post-processing.

### G5. No choreography layer
Existing checks are linear scripts. The ask needs repeatable multi-party *plays*
(A does X, then B must observe Y within Z calls/seconds). Nothing like this exists yet.

---

## 3. Proposed design

Extend the feature-119 harness (same lib, same `.runs/` reporting, same
fail-continues-running discipline) with a **collab mode**, and extend `@landfall/incident-sim`
with pure **collaboration assertions** over a new multi-investigator run recording.

### 3a. Recording shape
`CollabRun` = `HarnessRun` (timeline, DB snapshot) + per-investigator
`{ user, harnessLabel, joinedAtMs, toolCallLog[] }`. Every tool call logs wall-clock,
tool name, byte sizes, and the parsed delivery lines (the frame/delta content the server
returned). Pure assertions consume only this — same discipline as `incident-sim`.

### 3b. Investigator fleet — two driver modes
- **Mode S (scripted, default, deterministic):** N spawned Go `landfall serve` processes,
  each joined as a distinct org member via their own share link, driven by
  choreographed plays (below). No LLM anywhere in the fleet → cheap, parallel,
  CI-compatible (Testcontainers variant possible later).
- **Mode A (agentic, on-demand only):** 1–2 real Claude Code agents
  (`landfall-edge-bridge:landfall-investigation-dashboard` subagent) joined via ticket
  links, for qualitative "does a real agent actually surface B's artifact when asked"
  runs. Never the default (non-deterministic, costs tokens); explicitly the mode for
  *debug the efficiency of a specific investigation* sessions.
- Harness diversity in Mode S is a label (`LANDFALL_AGENT_LABEL="cursor"/"claude-code"`)
  since all harnesses speak identical stdio MCP; genuinely-different-client behavior
  (hooks firing, statusline, plugin registration) only exists in Mode A / manual runs.

### 3c. Choreographed plays (each = one assertion group)
1. **Artifact handoff:** A `upload_artifact` → B `get_updates` until `artifact.shared`
   visible → B attempts on-demand fetch (search_context sourceType=artifact, then the
   open URL). Measures visibility latency (calls + ms) and fetch success (expected RED
   today per G3 — the assertion documents the gap with evidence).
2. **Finding suggestion:** A `post_finding` + `stage_claim` → assert B's next tool
   result carries the P1 finding and the piggybacked vote request within ≤1 call;
   B `corroborate_claim` → assert quorum/attention resolves; C (idle) gets it at
   turn start.
   **2a. Background-bridge share (new, v0.7.x):** A `share_with_room` (fire-and-forget)
   → measure spool→room latency, that the contribution lands with via-bridge
   provenance, and that B receives it through the same ranked delivery as a foreground
   `post_finding`. Compare the two paths' latency and delivery class in the report.
3. **Main-context catch-up:** C joins mid-incident → single `join_war_room`/`get_brief`
   must satisfy the 116 bar (title, severity, established vs open, participants) at
   <4 KB; measure brief size + whether C needed a raw `read_timeline` to proceed.
4. **Directed message under noise:** burst of P2 plumbing (widget builds, record_activity)
   + one message addressed to B → B's next pull shows it in full, never folded into a
   count (feature 116 US2, now measured continuously instead of once at spec time).
5. **Sub-investigation:** A and B each `post_widget` on their own dashboards → assert
   per-`agentInstanceId` attribution, consolidation onto the shared timeline, both
   sub-dashboards render in web state, and the postmortem counts both (extends the
   feature-022 spec's single-agent version).
6. **Noise budget:** whole-run: timeline events per agent-hour <30; delivered lines
   ≥80% non-plumbing per investigator (the arch doc's own success criteria).

### 3d. Efficiency report
Per run, per investigator: publish→visible latency (ms and #tool-calls) for each
finding/claim/artifact/chat item; bytes delivered vs. bytes relevant (P0+P1 share);
brief size at join; missed-P0 count (items never delivered). Emitted alongside the
existing `.runs/` pass/fail report. Because the CXI driver is selectable, the same run
re-executed against the gRPC driver gives a like-for-like driver comparison for free.

### 3e. Scenario dimension
Unchanged: `--scenario=<key>` picks from the existing registry; plays run against a live
Beacon investigation (respecting the single-Ollama lock) or `--no-beacon` for pure
collaboration runs where the incident comes from the ingest trigger only — much faster,
and sufficient for plays 1–5.

## 4. Phasing

- **Phase 0 (blockers):** fix G2 (spawn the Go binary from the initialized submodule or
  the installed `landfall` binary — no node, and bump/kill the v0.1.1 `package.json` pin);
  live-verify G3 (can an edge session hit the artifacts read endpoints?) and record the
  answer; confirm the 119 harness still passes end-to-end on current `dev` with the Go
  CLI **v0.7.3, including its background bridge worker** (the scripted driver must
  tolerate — and the telemetry recorder must attribute — the bridge's own background
  traffic, which did not exist when `mcp-investigator.ts` was written).
- **Phase 1:** multi-user bootstrap (N members, N tokens, N share links) + Mode S fleet +
  the `CollabRun` recording. Plays 1, 3, 5.
- **Phase 2:** plays 2, 4, 6 + the efficiency report + `incident-sim`-style pure
  assertions with unit fixtures.
- **Phase 3:** Mode A agentic runs (on-demand debug sessions); CXI Postgres-vs-gRPC
  comparison runs; optional guest-investigator variant.
- **Product follow-ups the harness will surface, to spec separately:** edge artifact
  read tool (G3); any measured miss on the 116 delivery bars.

## 5. Open questions for the operator

1. **Artifact fetch gap (G3):** if confirmed, do we spec the edge `get_artifact` tool
   right away (it blocks the headline test), or ship the harness first with that
   assertion red as evidence?
2. **How real must "different harnesses" be?** Mode S labels vs. actually driving Cursor/
   Codex processes (heavy, flaky, human-desktop-bound). Recommendation: labels in Mode S,
   real harnesses only in manual Mode A sessions.
3. **Where does this run?** On-demand local only (like 119, recommended first), or also a
   Testcontainers integration variant of plays 1/3/5 for CI (`workflow_dispatch` tier)?
