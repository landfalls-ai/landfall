# Feature Specification: CLI Dogfooding Bugs — Plugin/Tool-Surface Drift and Status Disambiguation

**Feature Branch**: `20260812-153500-cli-dogfooding-bugs`
**Created**: 2026-08-12
**Status**: Draft
**Input**: User description: "I have installed the new updated CLI, let's do a real test — trigger a new event and connect 2 agents." A live, production dogfooding session immediately following the `20260812-010632-incident-harness-edge-investigator` release (`landfall-cli` v0.5.0, merged and tagged same day) surfaced two real, reproducible defects — neither in the newly-shipped feature logic itself, both in the surrounding operational surface: the Claude Code plugin's declared tool surface, and the `landfall status` command's multi-session handling.

## Context Established During Specification

This spec is grounded in a real, live test against the production `landfall` org (`api.landfalls.ai`), not a fixture — a real incident (`#28`, `019ff695-0945-7682-a2c6-090e64e8953a`) was created via the live REST API, two real share-link tickets were minted, and both the actual Homebrew-installed `v0.5.0` binary and the Claude Code plugin's `mcp__landfall__*` tools were exercised directly. Every claim below cites what was actually observed or the exact file/line found responsible.

**Correction from an earlier draft of this spec, verified fresh against both repos before writing this version**: the npm-version → git-tag → Homebrew-formula release pipeline (`RELEASING.md` steps 1-6) is **not** broken and was never the bug — it is confirmed working across the CLI's **entire release history**, not just today's `v0.5.0` cut: `landfalls-ai/homebrew-landfall`'s commit log shows a clean, automatic formula bump for every single tagged release from `v0.1.0` through today's `v0.5.0` (10 releases, `bump-homebrew-tap.yml` firing correctly on each tag push, zero gaps). An earlier draft of this spec conflated that well-working pipeline with a separate, unrelated field — `.claude-plugin/plugin.json`'s own `version` field, a Claude-Code-plugin-manifest concern that `RELEASING.md`'s process was never designed to touch and that has moved exactly once in this repo's history (`0.1.0 → 0.2.0`, alongside the agent's original addition, not since). Whether that field needs to move at all — and if so, on what trigger — is a genuinely open, unconfirmed question (folded into Clarifications below), not an asserted defect. It is kept separate from Bug 1 below because conflating "an untouched manifest field" with "the release pipeline is broken" was exactly the error being corrected here.

**Bug 1 — the plugin's declared tool surface has drifted from the real MCP tool surface, with a live-reproduced, real consequence.** Confirmed by direct inspection of `external/landfall-cli` at commit `1aff5a1a` (`v0.5.0`'s own tagged commit — this is current HEAD, not a stale cache):
- `.claude-plugin/plugin.json`'s `description` field enumerates 10 tools (`join_war_room, get_brief, get_updates, read_timeline, search_context, post_finding, post_widget, propose_action, record_activity, note`). The real, live MCP server (`src/mcp.mjs`'s `tools/list`, confirmed by driving the actual installed binary over real stdio JSON-RPC) exposes **15**: the same 10 plus `upload_artifact`, `flag_context`, `corroborate_claim`, `contest_claim`, `stage_claim`.
- `agents/investigation-dashboard.md`'s own declared `tools:` frontmatter line (checked at the same `v0.5.0` commit) lists exactly the same 10 — **missing all four vetting tools** (`stage_claim`, `corroborate_claim`, `contest_claim`, `flag_context`) that the real MCP server has supported since feature 029, well before this session. A live test confirmed the practical consequence directly: an investigator running as this specific Claude Code subagent type got `Error: No such tool available` calling `stage_claim`/`corroborate_claim`, while the exact same tool call succeeded immediately when made from a session with the tool declared. This is a Claude-Code-harness-level allowlist gap, not an MCP-server-level restriction — the server itself never refused the call.

A related, distinct-but-adjacent symptom observed live, kept separate rather than folded in: the **Claude Code plugin marketplace cache** on the machine used for this session was pinned at package version `0.4.2` (dated the evening before `v0.4.3` even shipped) — every `mcp__landfall__*` tool call made through it during that period ran code that predated this whole feature. Whether that specific caching behavior is something `landfall-cli` can influence at all (e.g. via `.claude-plugin/plugin.json`'s own `version` field, if Claude Code's plugin loader keys its cache on it — observed once, not confirmed as the mechanism) or is purely a Claude Code platform behavior outside this repo's control is the genuinely open question carried into Clarifications — it is explicitly **not** asserted as a confirmed bug in this repo, only as an observed symptom worth investigating.

**Bug 2 — `landfall status` silently reports on an arbitrary, possibly-unrelated `landfall serve` session when more than one is running in the same workspace.** Live-reproduced twice, not a timing fluke: a real, freshly-started, confirmed-joined session (log-verified: `"joined incident 019ff695-...".`) still produced `landfall status` output of a bare `🔴 landfall` with no incident id, no counts — because **four other, unrelated `landfall serve` processes were already running in the same workspace directory** (long-lived MCP connections from earlier sessions, none joined to the new incident). Root-caused to `src/hooks/socket.mjs`'s `queryHookSockets`: the fan-out returns the **first** socket that answers `{ok: true, ...}`, with no logic to prefer a session that is actually joined to an incident (`incidentId != null`) over an idle one, and no way for the caller to indicate which session's status it actually wants. `formatStatusLine()` (`src/status.mjs`) then correctly renders whatever it was handed — the bug is entirely in which session gets selected, not in the formatting or the socket protocol itself.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — The plugin's declared tool surface stays honest release over release (Priority: P1)

A `landfall-cli` maintainer cuts a release (`RELEASING.md`'s existing 3-step process). Whatever tools the real MCP server (`src/mcp.mjs`) actually exposes are reflected, without a separate manual step someone has to remember, in both `.claude-plugin/plugin.json`'s description and every shipped agent definition's declared `tools:` list that names `mcp__landfall__*` tools. An investigator using any shipped Claude Code subagent type that is meant to participate in vetting can actually call `stage_claim`/`corroborate_claim`/`contest_claim`/`flag_context` — not just have them mentioned in a paragraph of prose it can't act on.

**Why this priority**: This is the one with a confirmed, reproduced, real-world consequence today — an investigator using the shipped `landfall-investigation-dashboard` agent cannot participate in the corroboration flow that `20260812-010632-incident-harness-edge-investigator` just built and shipped, at all, right now, on the current release.

**Independent Test**: Diff `agents/investigation-dashboard.md`'s declared tool list (and any other shipped agent definition naming `mcp__landfall__*` tools) against `src/mcp.mjs`'s real `tools/list` response at the same commit; assert they match. Diff `.claude-plugin/plugin.json`'s description-embedded tool list the same way.

**Acceptance Scenarios**:

1. **Given** the real MCP server's tool registry, **When** `agents/investigation-dashboard.md`'s `tools:` frontmatter is compared against it, **Then** every `mcp__landfall__*` tool the server exposes is present (today: 5 are missing — `upload_artifact`, `flag_context`, `corroborate_claim`, `contest_claim`, `stage_claim`).
2. **Given** a Claude Code session using the `landfall-investigation-dashboard` agent, **When** it calls `stage_claim` or `corroborate_claim` after joining a real war room, **Then** the call succeeds (today: `Error: No such tool available`).
3. **Given** `.claude-plugin/plugin.json`'s description-embedded tool list, **When** compared against the real server's `tools/list`, **Then** it names all 15, not 10.
4. **Given** the real MCP server's tool registry changes in a future release (a tool added or removed), **When** the next release is cut without anyone manually remembering to update the plugin/agent-definition files, **Then** [NEEDS CLARIFICATION: should this be a structural test that fails CI/the release step when the two drift (matching this repo's own established `no-monorepo-coupling.test.mjs`-style discipline), or is an explicit RELEASING.md checklist step + code review sufficient? The two have very different maintenance costs and failure modes — a missed manual step is exactly how Bug 1's current drift happened in the first place]. This is the ONLY sync mechanism in scope — it does not extend to `.claude-plugin/plugin.json`'s own `version` number, which per the Context correction above is a separate, unconfirmed-as-broken question.

---

### User Story 2 — `landfall status` reports on the session you actually mean, or says nothing (Priority: P2)

An investigator with multiple `landfall serve` processes running in the same workspace (a common real state — long-lived MCP connections from an editor/agent config, plus a freshly-joined session for a new incident) runs `landfall status` or has it rendered as a Claude Code statusline. The line shown reflects the session that is actually relevant — not whichever idle, unrelated session happened to answer the socket fan-out fastest.

**Why this priority**: Real and reproduced, but lower-stakes than Bug 1 — a misleading status line is a UX/trust problem (SC-012's "silent absence, never an error line" contract is technically still honored — the bug is that it isn't silent when it arguably should be, or isn't showing the right thing when it does answer), not a hard block on a capability someone needs.

**Independent Test**: Start two `landfall serve` processes in the same workspace, join only one of them to an incident, run `landfall status`, assert the output reflects the joined session (or, per the resolved clarification below, whatever the intended disambiguation rule produces) — not the idle one.

**Acceptance Scenarios**:

1. **Given** two `landfall serve` processes in the same workspace, one joined to an incident and one not, **When** `landfall status` is run, **Then** its output is deterministic and reflects the intended session per the resolved disambiguation rule (today: nondeterministic — whichever socket answers first).
2. **Given** the same setup, **When** `landfall status` is run repeatedly in quick succession, **Then** it returns the same answer each time (today: not guaranteed, since fan-out ordering isn't stable).
3. **Given** only unrelated/idle `landfall serve` processes exist in the workspace (none joined to anything), **When** `landfall status` is run, **Then** [NEEDS CLARIFICATION: what should the disambiguation rule actually be — prefer the most-recently-joined session, prefer a session matching some workspace/cwd signal already available, require an explicit `--pid`/session-selector flag when more than one exists, or concatenate/summarize across all joined sessions rather than picking one? Each implies different code and a different answer to "what does status even mean when there are several"].

---

### Edge Cases

- **Zero `landfall serve` processes running at all.** Must remain silent (empty stdout, exit 0) — this already works correctly per T051's existing coverage and MUST NOT regress while fixing either bug above.
- **Exactly one `landfall serve` process, joined.** Must keep working exactly as today (already correct, per the live test's own confirmation earlier in this session) — the fix for US2 is scoped to the multiple-sessions case only.
- **A shipped agent definition that intentionally should NOT have write/vetting tools** (e.g., a hypothetical read-only reporting agent) — US1's "stay in sync" mechanism must not force every agent definition to declare every tool; it should flag drift for agents that are *supposed* to track the full surface (like `investigation-dashboard.md`, whose own plugin.json description explicitly says it "specializes in maintaining the investigation's dashboard widgets" as a full participant) without wrongly flagging a deliberately narrower agent as "missing" tools it was never meant to have.
- **The plugin marketplace cache staleness itself** (Claude Code not picking up a new plugin version automatically) — named in Context above as a genuine open question about whether it's even fixable from this repo. If investigation during planning confirms it's purely a Claude Code platform behavior outside `landfall-cli`'s control, that finding should be recorded plainly as an out-of-scope/external-dependency limitation, not silently dropped.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `agents/investigation-dashboard.md`'s declared `tools:` list MUST include every `mcp__landfall__*` tool the real MCP server (`src/mcp.mjs`) exposes as of the commit it ships in, specifically including `stage_claim`, `corroborate_claim`, `contest_claim`, and `flag_context`.
- **FR-002**: `.claude-plugin/plugin.json`'s tool-enumerating description text MUST reflect the real, current MCP tool list. (Note: this is about the description's tool-name prose, not the manifest's `version` field — see the Context correction on why those are kept separate.)
- **FR-003**: `RELEASING.md` MUST be updated to include whatever mechanism resolves FR-001–002 (a checklist step, an automated check, or both — per the resolved Clarification), scoped to the tool-list sync only.
- **FR-004** *(deferred to planning, not asserted here)*: whether `.claude-plugin/plugin.json`'s `version` field should change on any trigger at all — and if so, whether that's what actually influences the observed Claude Code plugin-cache staleness — is a research question for planning, not a requirement this spec commits to. Do not implement a version-bump mechanism for this field until that research confirms it's the right lever.
- **FR-005**: `landfall status` (and the underlying `queryStatus`/`queryHookSockets` it depends on) MUST select which session's status to report using a deterministic, documented rule when more than one `landfall serve` process is running in the same workspace — not "whichever socket answers the fan-out first."
- **FR-006**: The existing, already-correct behaviors MUST NOT regress: silent (empty stdout, exit 0) when zero sessions exist; correct, unambiguous output when exactly one session exists; the existing socket-timeout/last-known-cache fallback (SC-012, already shipped) for a genuinely slow-but-real single session.
- **FR-007**: Whatever disambiguation rule FR-005 establishes MUST be covered by a test that starts multiple sessions (mirroring this spec's own live-reproduction setup) and asserts the correct one is selected.

### Key Entities

- **Plugin/agent tool-surface declaration**: the set of `mcp__landfall__*` tool names asserted as available in `.claude-plugin/plugin.json`'s description and in any shipped `agents/*.md`'s `tools:` frontmatter — currently hand-maintained prose/frontmatter with no check against the real server registry.
- **Multi-session disambiguation rule**: whatever signal `landfall status` uses to pick one session's state to report when several exist in one workspace — not yet designed; this spec's Clarifications section is where that gets decided.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A Claude Code session using the `landfall-investigation-dashboard` agent can successfully call `stage_claim`, `corroborate_claim`, `contest_claim`, and `flag_context` against a real joined war room, with no tool-availability error.
- **SC-002**: `.claude-plugin/plugin.json`'s description-embedded tool list names all 15 real tools, not 10.
- **SC-003**: Given two or more `landfall serve` processes running in one workspace with exactly one joined to an incident, `landfall status` deterministically reports on that joined session across repeated invocations.
- **SC-004**: The existing zero-session (silent) and single-session (correct) `landfall status` behaviors pass their existing test coverage unmodified.
- **SC-005**: A structural or process check exists (per the resolved Clarification on FR-003) such that a future tool added to `src/mcp.mjs` without a corresponding update to the plugin/agent-definition files is caught before or during the next release, not discovered by a live user hitting "no such tool available" again.
- **SC-006**: The npm→tag→Homebrew release pipeline's already-confirmed-working state (10/10 clean releases) is unaffected by any change made here — nothing in this feature touches `RELEASING.md`'s steps 1-6 or `bump-homebrew-tap.yml`.

## Assumptions

- The fixes for both bugs live in `landfalls-ai/landfall-cli` (confirmed: `.claude-plugin/plugin.json`, `agents/investigation-dashboard.md`, `src/hooks/socket.mjs`, and `src/status.mjs` all live there) — this is not a monorepo-side change, and does not need a corresponding `landfalls-ai/landfall` PR the way the parent feature's other CLI work did, unless planning discovers otherwise.
- The Claude Code plugin-marketplace cache-refresh behavior itself (separate from the checked-in manifest content) may be partially or fully outside this repo's control — planning should investigate and record the actual boundary rather than assume either way.
- `landfall status`'s existing single-session and zero-session behaviors are correct and are not being redesigned — only the multiple-session case is in scope.
- No new npm dependency is needed for either fix (a manifest/frontmatter sync and a socket-selection logic change are both achievable with what the CLI already has).

## Out of Scope

- Making the Claude Code plugin cache auto-refresh, if that turns out to be a platform-level behavior outside `landfall-cli`'s control (see Assumptions) — this spec fixes what's checked into the CLI repo; it does not attempt to change Claude Code itself.
- Any change to the monorepo (`landfalls-ai/landfall`) — both bugs and their fixes are entirely within `landfall-cli`, based on direct investigation during specification.
- Redesigning `landfall status`'s output format or the statusline integration itself — only which session's data it reports on is in scope.
