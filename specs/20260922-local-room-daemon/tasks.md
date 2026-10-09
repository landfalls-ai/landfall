# Tasks: Local Room Daemon for Real-Time Context Sharing

**Input**: Design documents from `/specs/20260922-local-room-daemon/`
**Prerequisites**: plan.md, spec.md, research.md (R1–R11 + design review), data-model.md, contracts/daemon-ipc.md, contracts/person-commands.md, quickstart.md
**Tests**: Included. The CLI's packages each carry a `_test.go` suite and the constitution (VII) asks for test-backed delivery; the terminal harness is the eval.
**Organization**: grouped by user story. Two repositories are involved: `external/landfall-cli` (Go, `landfalls-ai/landfall-cli`, its own PRs, each followed by a release) and this monorepo (harness + pin). Paths below are prefixed `cli:` or `mono:`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 … US5 from spec.md

## Phase 1: Setup

- [x] T001 Create `cli:internal/daemon/` package with `doc.go` stating the reversal of the hook socket's design notes (research R10) and the reader-kind cursor rules (data-model "Reader")
- [x] T002 [P] Export `RuntimeDir` and `MaxSocketPathLen` from `cli:internal/hooks/socket.go` (today `runtimeDir` at :152, `maxSocketPathLen` at :201) and add `DaemonSocketPath(ws Workspace) string` = `<RuntimeDir>/daemon.sock` with the same length check
- [x] T003 [P] Add `Held` to the spool state enum in `cli:internal/spool/entry.go:55-60` with a `Held *HeldReason{Matched []string; HeldAt time.Time}` field; extend the state-transition tests in `cli:internal/spool/spool_test.go` so `Held → Queued`, `Held → Abandoned` (reason `dropped by person`) and room-change `→ Abandoned` are the only exits
- [x] T004 [P] Decode `initialize` params in `cli:internal/mcp/server.go:139-149` into `InitializeParams{ProtocolVersion string; ClientInfo struct{Name, Version string}}`, expose it through a `Server.OnInitialize(func(ClientInfo))` option, and add `cli:internal/mcp/server_test.go` cases for a request with and without `clientInfo` (design review finding 1)
- [x] T005 [P] Add `mono:libs/diagnosis-agent/local-harness/terminal/` flags `--helper` (a scripted `landfall serve` in the same workspace calling `get_updates` every 5 s via `McpProcess`) and `--kill-daemon-at=<step-index>` (runs `landfall daemon stop` before that script step) in `scripts.ts`/`index.ts`, and a `Readers` section in `ledger.ts` fed from `landfall rooms --json`; extend `mono:libs/diagnosis-agent/test/local-harness/terminal.test.ts` for the new ledger section (research R9)

## Phase 2: Foundational (blocks every story)

- [x] T006 Implement `cli:internal/daemon/state.go`: `State{V int; Rooms map[string]RoomState}` with `RoomState{Config client.Config (token included); CwdAllowed bool; Readers map[string]ReaderState}`, atomic write to `<RuntimeDir>/daemon/state.json` (0600, dir 0700, write-temp-rename), load with version check; tests for round trip and a corrupt file being renamed aside rather than crashing the daemon
- [x] T007 Implement `cli:internal/daemon/reader.go`: `Reader{Name, Kind (agent|terminal|panel|push), Host, WorkspaceKey, Cursor, AttachedAt, LastSeenAt, Connected}`, `Untold(room) []client.Event` = events with `seq > Cursor` and `!realtime.IsPlumbing(type)`, ordered addressed-first (a `chat.message` whose text contains `@`), and `advance(kind, upTo)` enforcing the kind rules from data-model (a terminal cursor moves only on `consume` from a terminal caller); table tests
- [x] T008 Implement `cli:internal/daemon/room.go`: `Room{Key, Config, AgentInstanceID, Connection, events ring (PendingMax), Frame, Readers, CwdAllowed, LastReaderLeftAt}`; `Open(ctx, cfg)` joins via `client.New(cfg).Join`, starts the presence `beat` (move from `cli:internal/cli/serve.go`) and `realtime.Watch` feeding the ring; `Attach/Detach(reader)`; `Frame()` cached 30 s; tests with `session`'s stub client pattern
- [x] T009 Implement `cli:internal/daemon/ipc.go`: listener on `DaemonSocketPath`, `SocketProtocolVersion = 2` answers, verbs `attach`, `detach`, `rooms`, `status`, `peek`, `consume`, `frame`, `delta` per `contracts/daemon-ipc.md`, one JSON line per request reusing `hooks.serveConn`'s framing; caller kind bound to the connection at `attach`; a `consume` naming another kind's reader is refused; tests per verb with a fake room
- [x] T010 Implement `cli:internal/daemon/daemon.go`: `syscall.Flock(LOCK_EX|LOCK_NB)` on `<RuntimeDir>/daemon.lock`, state load, listen, idle exit 60 s after the last reader detaches with an empty spool, `stop` verb, SIGTERM handling, log to `<RuntimeDir>/daemon.log`; `cli:internal/cli/daemon.go` registers `landfall daemon [stop]` in `root.go`; test that a second start exits 0 with "already running"
- [x] T011 Implement the attach path in `cli:internal/cli/serve.go`: try `DaemonSocketPath`; if absent spawn `landfall daemon` detached (`exec.Cmd{SysProcAttr: &syscall.SysProcAttr{Setsid: true}}`, stdio to `daemon.log`) and retry for 2 s; on success run in **front-end mode** (session delegates queue/cursor to the daemon, reader name `<host|LANDFALL_AGENT_LABEL|agent>:<workspaceKey>:<pid>` using T004's clientInfo); on failure log `daemon unavailable; running in-process (one cursor per process)` once and run today's path (FR-006); `LANDFALL_DAEMON=0` forces the fallback; test both branches with a fake spawner
- [x] T012 Keep the per-pid v1 hook socket in front-end mode as a proxy (research R11): `hooks.StartHookSocket`'s `SocketSession` is satisfied by a `daemonSession` adapter whose `Pending/PendingForHuman/Cursor` read the daemon's `peek` for `terminal:<workspaceKey>` and whose `Consume` forwards `consume`; test that a v1 `peek`/`consume` through the per-pid socket moves only the terminal reader
- [x] T013 `landfall status` (`cli:internal/cli/status.go`) asks the daemon `status` for `WorkspaceKey(cwd)` first and falls back to today's per-pid probing; the line gains `· M held` and `· disconnected` per `contracts/person-commands.md`; update `status_test.go`
- [x] T014 (v0.8.7, landfall-cli#28: `internal/hooks/daemonquery.go`, daemon first, per-pid answers merged per incident) Hooks (`cli:internal/hooks/userpromptsubmit.go`, `stop.go`, `filechanged.go`) query the daemon socket first with reader `terminal:<workspaceKey>` (prompt hook, `consume` after delivery) and the agent reader's model cursor for `stop` (research R3), falling back to per-pid sockets; existing tests keep passing, new tests cover the daemon-first path with a fake daemon socket

## Phase 3: US1 — What one reader reads is not marked seen for another (P1)

**Goal**: two readers on one room, two cursors; a helper's reads never advance the person's.
**Independent test**: quickstart §1 (`--helper`): both injected items reach the person's next prompt; the status count does not decrease while the helper reads.

- [x] T015 [US1] Front-end tool-result flush in `cli:internal/tools/wrapper.go` calls the daemon `delta` for **its own** reader instead of `session.FlushPending`; render with `narrate.RenderDelta` unchanged; test that two front ends attached to one fake room each receive the full delta once
- [x] T016 (v0.8.7 with T014; the Stop hook reads the terminal reader, as the proxy did; since v0.8.10 the daemon reads the room's attention itself, so a hook needs no front end alive for either reason to refuse) [US1] The prompt hook's digest for `terminal:<workspaceKey>` comes from `peek` (addressed first, plumbing excluded) and `consume` advances only that reader; the Stop hook reads the agent reader named by the hook's cwd+pid; tests in `cli:internal/hooks/userpromptsubmit_test.go` and `stop_test.go` with a fake daemon
- [x] T017 [US1] Daemon `rooms` verb output and `landfall rooms [--json]` (`cli:internal/cli/rooms.go`) listing room, reader name, kind, host, cursor, connected (FR-015); golden test of the table
- [x] T018 [US1] Harness run: `mono:` `pnpm nx run diagnosis-agent:terminal-harness -- --script=busy --helper --browser` against a feature build (`LANDFALL_BIN`); record the ledger path and the Staleness + Readers tables in `specs/20260922-local-room-daemon/verification-us1.md` (SC-001, SC-002)

## Phase 4: US2 — One room per machine, found the same way every time (P1)

**Goal**: a second `serve` attaches; one connection, one presence entry; exits and restarts are clean.
**Independent test**: quickstart §2, §4, §5.

- [x] T019 [US2] `attach` for an existing `roomKey` attaches instead of opening; presence `beat` and `realtime.Watch` run once per room; test that two attaches produce one `Join` and one watcher
- [x] T020 [US2] Detach on `serve` exit and on connection drop (socket close) with the 60 s idle clock; last-reader detach leaves the room (`client.Leave`) after the grace; tests with a fake clock
- [x] T021 [US2] Restart: on start, rejoin every persisted room with its stored token and replay via `delta?sinceVersion=<lowest cursor>`; readers reattach by stable name prefix and keep their cursors; test with a fake room that a killed-and-restarted daemon delivers nothing twice (SC-007)
- [x] T022 [US2] `landfall daemon stop` verb + harness `--kill-daemon-at` run; record quickstart §4 outcome in `verification-us2.md`; confirm `GET …/edge/presence` shows one entry per label (SC-004)
- [x] T023 (harness --no-daemon run: every item reached through the process's own watch; Readers reports no daemon) [US2] Fallback verification: `LANDFALL_DAEMON=0` and an unwritable runtime dir both produce the one-line notice and today's behaviour; hooks and status still answer from the per-pid socket (quickstart §5); test + record

## Phase 5: US3 — What leaves the machine is the person's decision (P2)

**Goal**: shares naming working-directory content are held until the person allows; redaction unchanged.
**Independent test**: quickstart §3; the harness leak scan green without an allowance (SC-003).

- [x] T024 [P] [US3] `cli:internal/daemon/hold.go`: `Fingerprints{Paths, Commits, Names}` matching per data-model ("WorkspaceFingerprints"); `Match(text) []string`; table tests including a path shorter than 8 chars not matching and a commit hash matching
- [x] T025 [P] [US3] Front end computes fingerprints at attach (`git ls-files` capped 5,000, last 50 commit hashes short+long, dir name, manifest name) in `cli:internal/cli/fingerprints.go` and sends them with `attach`; tests on a temp git repo
- [x] T026 [US3] Daemon `share` verb: redact (`spool.Redact`, unchanged position), then match; on a match write the spool entry as `Held` with `Matched` and return `{held:true, matched}`; the front end's `share_with_room` answers the agent "held — nothing left this machine; the person can release it with `landfall allow-cwd`" (wording in contract); tests for held, released, and `cwdAllowed` rooms passing straight through
- [x] T027 [US3] Person commands `landfall held [--room]`, `landfall allow-cwd [--room]`, `landfall held drop <id>` (`cli:internal/cli/held.go`, `allowcwd.go`); `allow-cwd` flips `CwdAllowed`, moves every `Held` entry to `Queued` and nudges the worker; these verbs are refused from an `agent`-kind connection; tests
- [x] T028 [US3] The hold digest line: `status` reports `held`, the prompt hook emits the one-line notice once per room while holds exist (contract wording); tests
- [x] T029 (v0.8.5 hold run: shared as a finding, held by the daemon, relayed to the person, status line `1 held`, `landfall held` lists it, nothing reached the room) [US3] Harness run: quickstart §3 recorded in `verification-us3.md`; leak scan green (SC-003)

## Phase 6: US4 — The passive surfaces are live (P2)

**Goal**: status line, OS notification and doorbell come from the daemon; machinery never counts.
**Independent test**: quickstart §6 (`idle` script).

- [x] T030 [P] [US4] Move `cli:internal/cli/notify.go` into `cli:internal/daemon/notify.go`; the room's event stream calls `Maybe` for addressed chat; rate limit and `LANDFALL_NOTIFY=0` unchanged; move its test
- [x] T031 [P] [US4] Daemon writes the `hooks.Doorbell` for every workspace with a terminal reader (`RingOnEdge` semantics unchanged) in `room.go`; test the edge-only ring
- [x] T032 [US4] `status` verb returns per room `{incidentId, untold, held, votesAwaited, connection}` for the terminal reader; `FormatStatusLine` renders `· disconnected` when `connection != live`; tests
- [x] T033 (idle run on the daemon build: `terminal-1789965633107`, v0.8.8, status line 5.7 s and 5.1 s, digest 4 substantive / 0 plumbing; recorded in verification-deployed.md) [US4] Harness `idle` run recorded in `verification-us4.md`: status line within 10 s (SC-002), one notification, machinery never counted

## Phase 7: US5 — Other hosts and a future push plug into the same place (P3)

**Goal**: a second host is a distinct reader; the panel can subscribe.
**Independent test**: two hosts joined from one machine show two readers with distinct cursors.

- [x] T034 [US5] `subscribe` verb (the one long-lived connection, research R10): streams substantive events as `{seq,event}` lines; cursor moves only on explicit `consume`/`delta`; test with two subscribers
- [x] T035 [US5] Reader names from `clientInfo.name` (T004) mapped to `claude-code | cursor | codex | unknown`; `landfall rooms` shows the host; test the mapping table
- [x] T036 (Edge daemon polls the CLI daemon and serves the panel's cliRooms read; the panel's status bar renders it, `CliRoomsIndicator.tsx`) [US5] `mono:apps/edge/src/daemon/` attaches to the CLI daemon as a `panel` reader over `DaemonSocketPath` when present, reading `status`/`subscribe` instead of its own `control-plane/live-room.ts` connection for rooms the CLI daemon owns; falls back to today's path when absent; tests in `mono:apps/edge/test/`; record FR-012 in `verification-us5.md`

## Phase 8: Polish & cross-cutting

- [x] T037 [P] `cli:README.md` and `cli:docs/`: the daemon, `landfall rooms/held/allow-cwd`, `LANDFALL_DAEMON=0`, where `state.json` lives and what it holds (the room token, 0600)
- [x] T038 [P] `mono:.specify/local-investigation-harness/TERMINAL-UX-QUICKSTART.md`: `--helper`, `--kill-daemon-at`, the Readers section
- [x] T039 (v0.8.0 to v0.8.7 released, each with a pin bump: #2257 v0.8.0, #2258 v0.8.1 to v0.8.6, this PR v0.8.7; a single v0.8.x line rather than one per phase) CLI releases: Phase 0/2 as v0.8.0, US1+US2 as v0.8.1, US3 as v0.8.2, US4 as v0.8.3, US5 (CLI side) as v0.8.4; after each, `mono:` pin bump PR with `apps/edge/test/fixtures/minimum-tier-tool-surface.json` `source.pin` re-recorded and `require-cli-submodule.ts` `CLI_PINNED_COMMIT` updated (tool surface unchanged, counts 17/19/12/20)
- [x] T040 (full matrix over every recorded run in verification-deployed.md, against SC-001 to SC-007) Before/after ledger: `busy` and `idle` on the v0.7.9 cask and on the final build, table in `specs/20260922-local-room-daemon/verification-deployed.md` against SC-001 to SC-007; update spec `Status` line to Implemented with PR numbers

## Dependencies

- Phase 1 → Phase 2 → US1 (T015–T018) and US2 (T019–T023) in either order; US3 needs T009/T011; US4 needs T007–T009; US5 needs T004, T009 and all of US1/US2; T036 additionally needs a released CLI (T039).
- T039 runs between phases; T040 last.

## Parallel opportunities

- Phase 1: T002, T003, T004, T005 are independent files.
- Phase 2: T006/T007 can proceed together; T008 needs T007; T009 needs T007–T008; T010 needs T006, T009; T011–T014 need T009.
- US3: T024 and T025 in parallel, then T026.
- US4: T030 and T031 in parallel.

## Implementation strategy

MVP is Phase 1 + Phase 2 + US1 + US2 (T001–T023): one daemon, per-reader cursors, clean lifecycle, released as v0.8.0/v0.8.1 and measured with the harness `--helper` run. US3 (the hold) and US4 (passive surfaces) follow as their own releases; US5 last. Every CLI phase is one PR in `landfalls-ai/landfall-cli` followed by a monorepo pin PR, the two-PR rhythm every CLI-touching feature since 050 has used.
