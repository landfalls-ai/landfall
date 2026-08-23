# Tasks: Go/Cobra/Viper CLI Rewrite

**Input**: Design documents from `specs/20260822-golang-cli-rewrite/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/*.md, quickstart.md
(all present) — plus `inventory.md`/`phase0-result.md` as the underlying source-of-truth
research these were built from.

**Tests**: Included and REQUIRED, not optional — FR-010/SC-003 make the existing 358-test
Node suite the explicit acceptance bar (constitution Principle VII), so every phase below
ports its slice of that suite alongside the implementation it covers.

**Organization**: Tasks are grouped by user story (spec.md's US1/US2/US3) so each can be
implemented and validated independently once Foundational is done. Because this is a 1:1
rewrite of an already-fully-inventoried codebase (not new-feature design), most tasks map
directly to a named file/concern in `inventory.md` and a named section of `contracts/*.md` —
follow those citations rather than re-deriving behavior.

**Location**: All implementation paths are inside the `external/landfall-cli` submodule
(`landfalls-ai/landfall-cli`), per plan.md's Project Structure — NOT this monorepo's
`apps/`/`libs/`. Work here happens as commits/PRs in that submodule's own history, following
the established two-PR rhythm (CLAUDE.md), even though this task list itself is planned from
the monorepo per operator direction (this submodule intentionally has no spec-kit of its own).

**Operator decisions already resolved** (plan.md OD-1..OD-4 — do not re-litigate):
strict `--help` parity (no Cobra native per-command help), `NOT_LANDFALL` dropped, Windows
out of scope (spec FR-012), plugin keeps a self-contained shipped binary (spec FR-013),
config-equality moves to order-insensitive comparison (spec FR-014), constitution v1.5.0
already amended to cover this rewrite. **OD-1's upstream fix is `landfalls-ai/landfall-cli#1`,
not yet merged** — T040 depends on it landing for a clean 358/358 baseline.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: US1, US2, or US3 (spec.md priorities). Setup/Foundational/Polish carry no label.

---

## Phase 1: Setup

**Purpose**: Go module scaffold — nothing here is story-specific; every later task depends on
this existing.

- [ ] T001 Initialize the Go module in the submodule: `go.mod` targeting Go 1.23+ (research.md
      D1), replacing `package.json` as the module manifest, in `external/landfall-cli/go.mod`
- [ ] T002 [P] Scaffold `cmd/landfall/main.go` as a thin entrypoint (argv pre-processing hook
      point for T024's bare/URL/`--help` grammar; delegates everything else to
      `internal/cli`), in `external/landfall-cli/cmd/landfall/main.go`
- [ ] T003 [P] Create the `internal/` package skeleton — one directory with a package
      declaration per plan.md's Project Structure (`cli`, `instance`, `auth`, `config`, `mcp`,
      `tools`, `session`, `realtime`, `client`, `hooks`, `install`, `narrate`), in
      `external/landfall-cli/internal/*/`
- [ ] T004 [P] Add `golangci-lint` config (or equivalent) and a `Makefile`/`justfile` with
      `build`/`test`/`lint` targets, in `external/landfall-cli/.golangci.yml`
- [ ] T005 [P] Re-express `test/no-monorepo-coupling.test.mjs`'s guard (no reference to
      `libs/`, `apps/`, or `../../../`) as a Go AST-walking test or lint rule, in
      `external/landfall-cli/internal/guard/no_monorepo_coupling_test.go`
- [ ] T006 [P] Re-express `test/no-hardcoded-address.test.mjs`'s guard (no `landfalls.ai`
      hostname or port-bearing loopback URL outside `internal/instance`) the same way, in
      `external/landfall-cli/internal/guard/no_hardcoded_hostname_test.go`
- [ ] T007 Extend `external/landfall-cli/.github/workflows/test.yml` (or add a new workflow)
      for a Go build+test+lint matrix covering macOS and Linux (spec FR-012's Windows
      descope — no Windows runner needed)

**Checkpoint**: `go build ./...` and `go test ./...` run clean on an empty tree.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared plumbing every command and every user story sits on top of —
instance resolution, credentials, the MCP transport, and the bridge session. **No user story
work can start until this phase is done.**

### Instance resolution

- [ ] T008 [P] Implement `Instance` resolution and its precedence order (per-endpoint env >
      nomination > config file > hosted default — contracts/cli-commands.md, data-model.md),
      in `external/landfall-cli/internal/instance/instance.go`
- [ ] T009 [P] Implement `probe()`/`describeFailure()` reachability classification
      (`OK|UNRESOLVED|REFUSED|LOCAL_DEAD|TIMEOUT`; `NOT_LANDFALL` deliberately dropped per
      OD-3 — genuinely dead in the source), in
      `external/landfall-cli/internal/instance/probe.go`
- [ ] T010 [P] Port `instance.test.mjs` + `instance-mismatch.test.mjs` (16 cases) to
      `external/landfall-cli/internal/instance/instance_test.go` (depends on T008, T009)

### Config (Viper scope)

- [ ] T011 [P] Wire Viper for the persisted instance nomination only — never credentials or
      runtime state (research.md D-per-plan §B), in
      `external/landfall-cli/internal/config/config.go` (depends on T008)

### Auth

- [ ] T012 Implement the login browser-handoff + poll flow (`pollForHandoff`, nonce, 5-minute
      deadline) in `external/landfall-cli/internal/auth/login.go` (depends on T008)
- [ ] T013 [P] Implement `credentials.json` read/write (0600, double-chmod) and silent refresh
      (refresh targets the *minting* instance, not the currently-resolved one) in
      `external/landfall-cli/internal/auth/credentials.go`
- [ ] T014 [P] Implement the three explanation functions (`explainExpiredCredential`,
      `explainInstanceMismatch` — absent instance reads as mismatch, never a match —
      `getCachedOrgSlug`) in `external/landfall-cli/internal/auth/explain.go`
- [ ] T015 [P] Port `cli-refresh.test.mjs` + `cli-handoff-poll.test.mjs` (18 cases) to
      `external/landfall-cli/internal/auth/*_test.go` (depends on T012-T014)

### MCP transport + bridge session core

- [ ] T016 Implement the hand-rolled JSON-RPC stdio transport — newline-delimited, the 5
      methods, the pinned protocol version, the `isError:true`-not-JSONRPC-error semantics
      (contracts/mcp-tools.md) — in `external/landfall-cli/internal/mcp/server.go`
- [ ] T017 Implement the Bridge Session (data-model.md's 4 verified concurrency properties:
      only the current in-flight read writes the snapshot; a concurrent caller joins the
      in-flight read; dirty clears on entry not success; an abandoned 150ms read re-dirties
      at abandon time but writes nothing later — generation counter bumps on **every**
      invalidation including room-switch) in
      `external/landfall-cli/internal/session/session.go`
- [ ] T018 Implement the HTTP edge-API client — every route in contracts (join, heartbeat,
      contribute, leave, uploadArtifact, flagContext, positionClaim, stageClaim, getBrief,
      getContextFrame, getContextDelta, searchContext, getAttention, getDivergence) — in
      `external/landfall-cli/internal/client/client.go`
- [ ] T019 Implement the wrapper equivalent to `narrated()` — the exact 9-step order from
      contracts/mcp-tools.md (`requireClient` → heartbeat → contribute → divergence-dirty →
      handler → flushPending → flushVoteRequests[forces attention refresh] →
      flushDivergenceNudge[does NOT refresh] → compose `asked+nudge+result+delta`) — in
      `external/landfall-cli/internal/tools/wrapper.go` (depends on T017, T018)
- [ ] T020 Implement all 15 MCP tools (`join_war_room` unwrapped; the other 14 wrapped) per
      contracts/mcp-tools.md, in `external/landfall-cli/internal/tools/tools.go` (depends on
      T019) — `propose_action`/`upload_artifact` stay explicit tools, never
      auto-classified from free text (carried forward for the later bridge feature)
- [ ] T021 [P] Implement `narrate.mjs` equivalents (`narrateDoing`, `contributionFor` —
      returns nil for `upload_artifact` and all 4 vetting tools, `eventActor`/`eventText`/
      `formatEventLine`) in `external/landfall-cli/internal/narrate/narrate.go`
- [ ] T022 [P] Implement `attention.mjs` equivalents — vote-request block (caps at 3, dedupes
      on `claimSeq:fresh|stale`), divergence block, `stopBlockers` (only quarantine-on-authored
      + staged-claim-shortfall block; a merely flagged item never blocks) — in
      `external/landfall-cli/internal/narrate/attention.go`
- [ ] T023 Port `tools.mjs`'s `attention.test.mjs` (61) + `edge-bridge.test.mjs` (39) +
      `narrate.test.mjs` (5) — 105 cases — to
      `external/landfall-cli/internal/{tools,session,narrate}/*_test.go` (depends on T016,
      T019, T020, T022)

**Checkpoint**: Foundation ready — `internal/mcp`+`internal/tools`+`internal/session` can
answer `initialize`/`tools/list`/`tools/call` against a real session end to end. User story
work can begin.

---

## Phase 3: User Story 1 - Existing installs upgrade with zero breakage (Priority: P1) 🎯 MVP

**Goal**: Every command in the current surface has a Go equivalent with byte-identical exit
codes, stdout/stderr placement, and config/credential file behavior.

**Independent Test**: Install the current Node CLI, register it with a real coding-agent
harness, run a full session. Upgrade to the Go binary in place. Repeat the session, diff
observable behavior.

### Command tree + core commands

- [ ] T024 [US1] Implement the Cobra root command: argv pre-processing for the
      bare-URL-as-serve grammar and `--link` splicing (contracts/cli-commands.md), **and** an
      explicit pre-parse that suppresses Cobra's native help routing so `--help`/`-h`/`help`
      stays byte-identical to today's argv-anywhere behavior (OD-2 — strict parity, no
      per-command Cobra help), in `external/landfall-cli/internal/cli/root.go` (depends on
      T002)
- [ ] T025 [P] [US1] Implement `login`/`logout`/`instance [show|set|reset]` commands in
      `external/landfall-cli/internal/cli/{login,logout,instance}.go` (depends on T012-T014)
- [ ] T026 [US1] Implement `serve` (doorbell, bridge session wiring, hook socket bind,
      SIGINT/SIGTERM shutdown, stdio MCP loop — realtime stubbed behind an interface for now,
      see T051-T052) in `external/landfall-cli/internal/cli/serve.go` (depends on T016, T020,
      T029, T030)
- [ ] T027 [P] [US1] Implement `join`/`note`/`leave` in
      `external/landfall-cli/internal/cli/{join,note,leave}.go` (depends on T018)
- [ ] T028 [P] [US1] Port `help.test.mjs` (3 cases, all 3 spellings against the real binary)
      to `external/landfall-cli/internal/cli/help_test.go` (depends on T024)

### Hook socket, doorbell, stage, status

- [ ] T029 [US1] Implement the unix-socket IPC server+client — 3 verbs only, workspace-key
      hash **byte-identical** to the Node formula (`sha256(realpath(cwd)).hex[:16]`, no
      `filepath.Clean` on the fallback path), the `sun_path` length handling (contracts
      /socket-ipc.md's new section), `peek`'s required `settleAttention()` await — in
      `external/landfall-cli/internal/hooks/socket.go` (depends on T017)
- [ ] T030 [P] [US1] Implement the doorbell (0→non-empty edge marker, content-free, `wx`-flag
      `.gitignore`) in `external/landfall-cli/internal/hooks/doorbell.go`
- [ ] T031 [P] [US1] Implement the stage (`pending-digest.json`, per-socket peek answers, not
      rendered text, `STAGE_VERSION` handling) in
      `external/landfall-cli/internal/hooks/stage.go`
- [ ] T032 [US1] Implement `status` (two honest outcomes: no socket = nil, never read stale
      cache; sockets timing out = fall back to `status-cache.json`; always exits 0) in
      `external/landfall-cli/internal/cli/status.go` (depends on T029)
- [ ] T033 [P] [US1] Port `socket.mjs`'s wire tests + `status.test.mjs` (11) to
      `external/landfall-cli/internal/hooks/socket_test.go`,
      `external/landfall-cli/internal/cli/status_test.go` (depends on T029, T032)

### Hook handlers

- [ ] T034 [US1] Implement `stop` (peek→block→consume order; two termination guards; union
      across sockets, dedupe on `(incidentId, seq)`; 12-line/10000-byte digest cap) in
      `external/landfall-cli/internal/hooks/stop.go` (depends on T029)
- [ ] T035 [P] [US1] Implement `file-changed` (exit 0/stderr-only, consumes nothing, clears
      doorbell only after successful stage) in
      `external/landfall-cli/internal/hooks/filechanged.go` (depends on T031)
- [ ] T036 [P] [US1] Implement `user-prompt-submit` (`chooseDelivery`'s union-not-ranked rule —
      do not "simplify" it) in
      `external/landfall-cli/internal/hooks/userpromptsubmit.go` (depends on T031, T029)
- [ ] T037 [P] [US1] Implement the prod-policy engine (`INTENT_CATEGORIES`, literal-only
      matching, no-command-line-in-payload invariant) + `hooks policy` command in
      `external/landfall-cli/internal/hooks/policy.go`
- [ ] T038 [US1] Implement `pre-tool-use` (observe-only, gate order, resolve-before-prompt) +
      `declare.go` (own cached credential, direct POST, never through the socket) in
      `external/landfall-cli/internal/hooks/{pretooluse,declare}.go` (depends on T037, T013)
- [ ] T039 [US1] Implement the two output protocols — `EXIT2` and `CURSOR_JSON` — in
      `external/landfall-cli/internal/hooks/protocol.go`
- [ ] T040 [P] [US1] Port `stop-hook.test.mjs`(26) + `file-changed.test.mjs`(35) +
      `user-prompt-submit` coverage + `pre-tool-use.test.mjs`(12) + `prod-policy.test.mjs`(17)
      + `cursor-adapter.test.mjs`(20) — 110+ cases — to
      `external/landfall-cli/internal/hooks/*_test.go` (depends on T034-T039).
      **Blocked on `landfalls-ai/landfall-cli#1` merging** for the corrected 358/358 baseline
      (OD-1) — port against its fixed assertions, not the pre-fix versions.

### Install / uninstall

- [ ] T041 [US1] Implement the single-key JSON merge core — `map[string]any` throughout,
      never a typed struct, **order-insensitive** equality per FR-014/OD-4's resolved
      decision (a real behavior change from today, documented) — in
      `external/landfall-cli/internal/install/jsonmerge.go`
- [ ] T042 [US1] Implement the list-element hook-merge core — 4 states only
      (`present|outdated|conflict|absent`), install all-or-nothing, uninstall selective,
      prune-emptied-parent — in `external/landfall-cli/internal/install/hooksmerge.go`
- [ ] T043 [P] [US1] Implement the 6 MCP-harness adapters: one table-driven type for the 4
      near-identical ones (Cursor/Windsurf/Claude Desktop/VS Code's fallback — inventory §E.4),
      Claude Code (CLI-delegating write + plugin install) and Codex (TOML feature flag,
      targeted text edit not a parse) bespoke, in
      `external/landfall-cli/internal/install/harnesses.go` (depends on T041)
- [ ] T044 [P] [US1] Implement the 3 hook hosts (Claude Code incl. `statusLine` combine, Codex
      incl. `enableFlagText`, Cursor) in
      `external/landfall-cli/internal/hooks/hosts.go` (depends on T042)
- [ ] T045 [US1] Implement `install`/`uninstall` (login gate on install only, `--yes`/`--only`/
      `--dry-run`, prompt-as-async-iterator semantics, report format) in
      `external/landfall-cli/internal/cli/{install,uninstall}.go` (depends on T043)
- [ ] T046 [US1] Implement `hooks install`/`hooks uninstall` in
      `external/landfall-cli/internal/cli/hooksinstall.go` (depends on T044)
- [ ] T047 [P] [US1] Port all 13 `install/*.test.mjs` + `idempotent-and-nondestructive`(8) +
      `hosts.test.mjs`(9) + `claude-code-host.test.mjs`(7) + `hooks-cli.test.mjs`(7) — ~55
      cases — to `external/landfall-cli/internal/{install,hooks}/*_test.go` (depends on T045,
      T046)

### `connect aws` + `remediation approve`

- [ ] T048 [P] [US1] Implement `connect aws` (checksum-pinned CloudFormation template,
      argv-array-only subprocesses, collision-check-before-registration) in
      `external/landfall-cli/internal/cli/connect_aws.go`
- [ ] T049 [P] [US1] Implement `remediation approve` — **human-CLI-only, never reachable as
      (or from) an MCP tool** (Constitution Check Principle V; the corroboration-gate override
      must not be something an agent can call on its own initiative) — in
      `external/landfall-cli/internal/cli/remediation.go`
- [ ] T050 [P] [US1] Port `connect.test.mjs`(18) + `remediation.test.mjs`(16) to
      `external/landfall-cli/internal/cli/{connect_aws,remediation}_test.go` (depends on T048,
      T049)

**Checkpoint**: User Story 1 complete — every command has a Go implementation, testable
end-to-end independently of US2 (realtime) and US3 (distribution). This is the MVP.

---

## Phase 4: User Story 2 - The realtime/push path keeps working end to end (Priority: P1)

**Goal**: The doorbell → staged digest → `Stop`-hook-refusal chain fires exactly as today
when connected to the real Socket.IO gateway.

**Independent Test**: Join a real incident with the Go `serve`, generate an update from a
second participant, confirm the chain fires end to end — see quickstart.md's "real realtime
check."

- [ ] T051 [US2] Wire `zishang520/socket.io-client-go` + `engine.io-client-go` per
      `phase0-result.md`'s validated handshake/auth/subscribe approach, in
      `external/landfall-cli/internal/realtime/client.go` (depends on T017, T018)
- [ ] T052 [US2] Integrate the realtime watch into `serve` (the `keepLive()`-equivalent: on
      `connect`, subscribe; on event, enqueue onto the session; on `connect_error`, log and
      fall back to `get_updates` pulls, matching today's degrade-silently behavior) in
      `external/landfall-cli/internal/cli/serve.go` (depends on T026, T051)
- [ ] T053 [P] [US2] Implement echo-suppression (drop events where `payload.agentInstanceId`
      equals this client's own) and the `QUIET_TYPES` filter (heartbeat/joined/left/
      ticket.redeemed) in `external/landfall-cli/internal/realtime/filter.go`
- [ ] T054 [US2] Run quickstart.md's "real realtime check" against a live incident — join,
      trigger an update from a second `landfall serve` or `landfall note`, confirm
      doorbell→digest→Stop-refusal end to end (manual/integration validation; not a unit test)
      (depends on T052, T053)
- [ ] T055 [P] [US2] Port the `live.mjs`-equivalent client tests plus
      `edge-bridge.test.mjs:679`'s "realtime unavailable ⇒ behaves exactly as today, silently"
      case to `external/landfall-cli/internal/realtime/client_test.go` (depends on T051, T053)

**Checkpoint**: User Stories 1 AND 2 both work independently. This is the full behavioral
parity target.

---

## Phase 5: User Story 3 - The team can maintain and release the CLI going forward (Priority: P2)

**Goal**: A tagged release produces installable binaries through the existing Homebrew tap,
with no local build step for the end user.

**Independent Test**: Cut a release from the rewritten codebase; `brew install landfall`
succeeds on a clean macOS and Linux machine with no local Go toolchain.

- [ ] T056 [US3] Write `.goreleaser.yml` (macOS + Linux binaries, matching spec FR-012's
      Windows descope) in `external/landfall-cli/.goreleaser.yml`
- [ ] T057 [US3] Rewrite the `landfalls-ai/homebrew-landfall` formula for a compiled-binary
      install (bottle or prebuilt release asset) replacing today's source-tarball formula —
      the single biggest distribution change per inventory.md §9 — in
      `external/homebrew-landfall/Formula/landfall.rb` (separate submodule/repo; its own PR)
- [ ] T058 [US3] Replace/retire `bump-homebrew-tap.yml`'s single-tarball-checksum flow for the
      new multi-asset release shape, in
      `external/landfall-cli/.github/workflows/release.yml` (depends on T056)
- [ ] T059 [US3] Implement the Claude Code plugin's self-contained binary shipping (FR-013's
      resolved decision — the plugin ships a platform-specific binary itself, not a
      PATH-reliant `command: 'landfall'`) in
      `external/landfall-cli/.claude-plugin/plugin.json` + its packaging step (depends on
      T056)
- [ ] T060 [P] [US3] Wire `serverInfo.version` (and the plugin manifest's version) via
      `-ldflags -X` to the real build version — drop the stale hardcoded `0.2.0` literal
      (inventory §E.5) — in `external/landfall-cli/cmd/landfall/main.go`
- [ ] T061 [P] [US3] Validate a fresh install on a clean macOS and a clean Linux machine, each
      with no Go toolchain present, via `brew install landfall` (SC-005) (depends on T057)

**Checkpoint**: All three user stories independently functional. The CLI is releasable
through the tap users already use.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Validation that spans stories, plus the deferred follow-ups from the senior
design review.

- [ ] T062 [P] Cross-language socket parity check (SC-004): a Go `hooks stop` finds a Node
      `serve`'s socket and vice versa, from the same working directory — document the result
      in `external/landfall-cli/specs`-equivalent or this feature's own notes
- [ ] T063 [P] Real config-file round-trip diff validation (SC-006): `hooks install` then
      `hooks uninstall` against a real (or realistic copy of) `~/.claude/settings.json`,
      confirm only the managed entries changed
- [ ] T064 [P] Binary-size trim follow-up: evaluate dropping the unused
      QUIC/WebTransport/msgpack/brotli transitives `socket.io-client-go` pulled in (flagged in
      `phase0-result.md`, not a blocker) — either a build-tag exclusion or a narrower
      hand-rolled subset per inventory.md §C.4 option 2
- [ ] T065 Bump the `external/landfall-cli` submodule pointer in this monorepo once
      `landfalls-ai/landfall-cli#1` and this feature's implementation PR(s) are merged
      upstream — the two-PR rhythm's second half
- [ ] T066 [P] Validate zero-intervention upgrade-in-place (SC-002; US1 Acceptance Scenario 1
      — flagged as an unvalidated gap by `/speckit.analyze`'s C1 finding, not covered by T061's
      fresh-install check or T062/T063's isolated socket/config checks). On a real machine with
      the **current Node CLI already installed and used for real** — logged in
      (`landfall login`), at least one real MCP registration and one real hook registration
      present (e.g. via `landfall install`/`landfall hooks install` against a real
      `~/.claude.json`/`~/.claude/settings.json`) — replace only the `landfall` binary on PATH
      with the Go build, touching no config or credential file. Confirm, without re-running
      `login` or `install`: `landfall status`/`instance` read the existing cached session and
      instance nomination correctly; the already-registered MCP entry and hook entries are
      unchanged and still work (a coding agent using them notices nothing); `credentials.json`
      is read, and silent refresh still succeeds against it. Document the result alongside the
      other SC validations (T062/T063's location). Best run after T056-T058 exist (a real
      release binary), but only strictly depends on T045, T046, T012-T014 (real install +
      real login machinery) — does not require the full release pipeline to execute.
- [ ] T067 Run `quickstart.md` end to end as the final acceptance gate (build, `go test ./...`,
      cross-language socket check, real config diff, real realtime check, the T066
      upgrade-in-place check)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **US1 (Phase 3)**: Depends on Foundational only. The MVP — delivers full command parity on
  its own.
- **US2 (Phase 4)**: Depends on Foundational. T052 touches `serve.go` (T026, from US1) to wire
  in the realtime watch — the one deliberate cross-story integration point; US2 is otherwise
  independently testable (T051, T053, T055 have no US1 dependency).
- **US3 (Phase 5)**: Depends on Foundational + Setup only (distribution is orthogonal to
  runtime behavior) — independently sequenceable, though releasing anything meaningful
  obviously wants US1 (and ideally US2) done first.
- **Polish (Phase 6)**: Depends on whichever of US1/US2/US3 it validates (T062/T063/T066 → US1,
  T067 → all three).

### Parallel Opportunities

- Setup: T002-T006 in parallel after T001.
- Foundational: T008-T009, T011, T013-T014 in parallel; T015 after T012-T014; the MCP/session
  block (T016-T022) has real internal sequencing (see task list) but T021-T022 run parallel
  to each other and to T018.
- US1: T025/T027/T028 in parallel after their deps; the hook-handler block T035-T037 in
  parallel after T029-T031; T043-T044 in parallel; T048-T050 fully parallel (no shared files
  with the rest of US1).
- US2 and US3 can be staffed in parallel with each other and with US1 once Foundational is
  done (US2's T052 is the only task that touches a US1 file).

---

## Parallel Example: User Story 1's hook-handler block

```bash
# After T029 (socket) + T031 (stage) are done, these run independently:
Task: "Implement file-changed hook handler in internal/hooks/filechanged.go"
Task: "Implement user-prompt-submit hook handler in internal/hooks/userpromptsubmit.go"
Task: "Implement the prod-policy engine + hooks policy command in internal/hooks/policy.go"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Setup → Foundational (CRITICAL, blocks everything).
2. US1 in full — this alone delivers "every command works, byte-identical" which is the
   entire point of a 1:1 rewrite. A responder could upgrade to a US1-only build and lose
   nothing except live push (US2 falls back to `get_updates` pulls, exactly as today's
   documented degrade-silently behavior) and a compiled-binary release (US3).
3. **STOP and VALIDATE**: run the full ported test suite plus quickstart.md's cross-language
   socket check.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → full command parity, testable and mergeable as its own milestone.
3. US2 → realtime restored to live-push (not just degrade-to-polling).
4. US3 → the binary actually ships to users through the tap.
5. Polish → cross-cutting validation and the submodule-pointer bump that makes this monorepo
   see the new CLI at all.

### Notes specific to this rewrite (not generic advice)

- This is a **port**, not new design — when a task's behavior is ambiguous, the answer is in
  `inventory.md` (cited per-task above) or `contracts/*.md`, not a fresh decision.
- Every test-porting task should port the **assertion text**, not just structure — 249 of the
  current suite's assertions are `assert.match` against exact user-facing prose
  (inventory.md §D.5). Consider one `messages.go` holding every user-facing string, so drift
  shows up in a single diff.
- T040 is explicitly gated on an external PR merging — don't silently work around a stale
  upstream baseline instead of waiting for or chasing that merge.
