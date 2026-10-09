# Implementation Plan: Local Room Daemon for Real-Time Context Sharing

**Branch**: `20260922-local-room-daemon` | **Date**: 2026-09-21 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260922-local-room-daemon/spec.md`

## Summary

One `landfall daemon` per user per machine owns every joined war room (its realtime connection,
ranked frame, presence, event ring, spool) and knows each reader by name with its own cursor.
`landfall serve` becomes a thin MCP front end that attaches to the daemon; the hooks and
`landfall status` read the daemon as the person's own reader; the daemon holds any share that
names the working directory until the person allows it; and it drives the status line, OS
notification and (Phase 3) the Edge desktop panel from one number. The daemon is spawned on demand
and exits when idle; when it cannot run, `serve` falls back to today's in-process behaviour with
one log line. All of it lives in `landfalls-ai/landfall-cli` (Go), re-homing packages that already
exist there (research R1); the monorepo side is the harness additions that measure it and the
submodule pin.

## Technical Context

**Language/Version**: Go 1.22+ (the CLI's `go.mod`), Cobra/Viper as today
**Primary Dependencies**: existing `internal/realtime` (Socket.IO client), `internal/session`,
`internal/hooks` (socket protocol, workspace key, doorbell, stage), `internal/spool`,
`internal/bridge`, `internal/mcp`; standard library `syscall.Flock` and `exec.Cmd.SysProcAttr{Setsid}` (no new module; `golang.org/x/sys` stays indirect)
**Storage**: `<runtimeDir>/daemon/state.json` (0600 in a 0700 dir) for rooms (including each room's redeemed edge token, which today lives only in the `serve` process's `client.Config.Token` and dies with it), reader cursors and holds; the spool's existing on-disk format. The person's login session stays in `credentials.json` (`internal/auth/credentials.go:34`, a 0600 file; the CLI uses no keychain)
**Testing**: `go test ./...` unit tests per package; a daemon integration test that runs two `serve` front ends against one daemon with a fake room (`internal/session`'s stub client pattern); the monorepo's terminal harness for the before/after ledgers (spec SC-001 to SC-007)
**Target Platform**: macOS and Linux (the CLI's release matrix: darwin/linux, amd64/arm64); Windows out of scope as for the whole CLI
**Project Type**: CLI subcommand + local daemon; monorepo changes limited to the harness and the submodule pin
**Performance Goals**: `status`/`peek` answer in under 50 ms locally (the status line polls every 5 s); attach in under 200 ms when the daemon is up; daemon spawn to first answer under 2 s
**Constraints**: zero new install steps; the MCP tool surface byte-identical in names/inputs/outputs (Edge Minimum-tier fixture); no model anywhere in the CLI; nothing leaves the machine without redaction; static binary (no new native deps)
**Scale/Scope**: one user, a handful of rooms, tens of readers per machine; event ring bounded at `PendingMax` per room

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infrastructure or module. Realtime: existing zishang520 Socket.IO client (`internal/realtime/client.go:33-36`). IPC: the existing one-JSON-line-per-request Unix-socket protocol (`internal/hooks/socket.go:779-803` `serveConn`, `864-893` `SendToSocket`), extended with a versioned daemon socket; gRPC/NATS/D-Bus evaluated and rejected in research R1. Supervision: on-demand spawn (`exec.Cmd` + `SysProcAttr{Setsid}`) + stdlib `syscall.Flock` + idle exit (R7); the Edge daemon holds the same single-instance invariant by `O_EXCL` + `kill(pid,0)` (`apps/edge/src/daemon/single-instance.ts:14-17`), a different mechanism for the same property. |
| II. Security & tenant isolation | PASS | The daemon holds only rooms this user redeemed with their own share link. The room's edge token is persisted in `state.json` at 0600 in a 0700 directory (`hooks.runtimeDir`, `socket.go:152`), the same trust level as the person's login session in `credentials.json` (`internal/auth/credentials.go:34,130-143`; the CLI has no keychain store), so a daemon restart can rejoin without a new link (R6). Redaction stays before disk (`internal/spool/spool.go:126-134` `Redact` at `AcceptKind`). New: the working-directory hold (R4) is default-deny for cwd content and releasable only by a person command that is not on the MCP surface (contracts/person-commands.md). No server route is added; tenant isolation is unchanged. |
| III. Stateless & N-up safe | PASS (client-side, by design) | This is a per-user local process, not a service replica; Principle III's N-up rule applies to services. What does apply: the daemon is safe against two racing spawns (`syscall.Flock` on `daemon.lock`, R7) and against its own restart (cursors written before delivery, R6; replay via `GET …/edge/context/delta?sinceVersion=` at `apps/core-api/src/edge/edge.controller.ts:143-153`, which returns `seq > sinceVersion` plus later-admitted items by design and records a pull, `room-state.port.ts:418-`). No server-side state is introduced. |
| IV. Event-sourced truth & provenance | PASS | The server timeline stays authoritative; the daemon's event ring and every reader cursor are projections of it (data-model.md "Untold set (derived)"). Shares keep `publishedVia: bridge`, `kind`, `sourceQueryFailed` and refs exactly as `internal/bridge/worker.go` sends them today; a hold is recorded in the daemon log with what matched. |
| V. Suggest only, one approval | PASS | No approve/execute surface is added or touched. `propose_action` stays propose-only; the daemon never publishes a proposal on its own (bridge D2 holds: `Classify` cannot return an action). `allow-cwd` is a person's decision about their own data, not an approval of a change. |
| VI. Monorepo & NestJS | PASS (distribution exception, cited) | All daemon code is a subcommand of the already-excepted `landfalls-ai/landfall-cli` binary (constitution VI v2.1.0, feature 050); no new repository, nothing extracted from the monorepo. Monorepo changes: `libs/diagnosis-agent/local-harness/terminal/` (helper step, readers section) and the submodule pin + Edge fixture record. Sequenced as the two-PR rhythm: CLI PRs first, monorepo pin after each release. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/daemon-ipc.md` and `contracts/person-commands.md`. Unit tests follow the packages' existing suites (`internal/session/session_test.go` queue/cursor tests, `internal/hooks/socket_test.go` `fakeSession` verb tests, `internal/spool` state tests); a two-front-end daemon integration test uses `session`'s stub client. The eval is the terminal harness (`libs/diagnosis-agent/local-harness/terminal/`, fixture test `test/local-harness/terminal.test.ts`) with the `--helper`/`--kill-daemon-at` flags added in Phase 0 (R9), scored against spec SC-001 to SC-007 and quickstart §1 to §7. |

**Integration Definition of Done**: not applicable. No externally facing integration is added or
changed (no telemetry source, cloud account, comms/paging, auth or source-control provider).

**Post-design re-check (after Phase 1)**: unchanged. One point sharpened: the Edge desktop daemon
(`apps/edge/src/daemon`) keeps its own control-plane connection today; making it a reader of the CLI
daemon (US5/FR-012) is Phase 3 and touches the monorepo, so it owes its own Constitution row when
tasked (VI: monorepo code, fine; I: reuses the CLI daemon's `status`/`subscribe` verbs rather than
a third view of the room).

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-21 by an independent reviewer
session instructed to verify every reuse and mechanism claim against the live CLI (`c2ba637`) and
monorepo source: 12 findings (4 must-fix, 4 should-fix, 4 notes), all fixed in the same revision;
recorded at the end of `research.md` under "Design review".

## Project Structure

### Documentation (this feature)

```text
specs/20260922-local-room-daemon/
├── plan.md
├── research.md            # R1–R9 + design review record
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── daemon-ipc.md      # verbs, cursor rules, protocol v2
│   └── person-commands.md
└── tasks.md               # /speckit-tasks output
```

### Source Code

```text
# landfalls-ai/landfall-cli (Go) — the feature's code
internal/daemon/                 NEW
├── daemon.go                    lifecycle: lock, listen, idle exit, state load/save
├── room.go                      Room: connection, event ring, frame, presence beat, readers
├── reader.go                    Reader kinds, cursor rules, untold set (addressed-first)
├── ipc.go                       protocol v2 verbs over the hooks socket framing
├── hold.go                      working-directory fingerprints + hold/allow
├── state.go                     state.json persistence
└── *_test.go
internal/mcp/server.go           MODIFIED: decode `initialize` clientInfo (name/version) and hand it to serve (new; not read today)
internal/cli/
├── daemon.go                    NEW `landfall daemon [stop]`
├── rooms.go, held.go, allowcwd.go  NEW person commands
├── serve.go                     MODIFIED: attach-to-daemon path; keeps binding the per-pid v1 socket as a proxy (R11); in-process fallback kept
├── status.go                    MODIFIED: one daemon call; per-pid probing kept as fallback
└── notify.go                    MOVED into daemon (emits from the room's event stream)
internal/hooks/
├── socket.go                    MODIFIED: protocol v2 client helpers; export runtimeDir/maxSocketPathLen; v1 server kept (R10, R11)
└── userpromptsubmit.go, stop.go MODIFIED: query the daemon first, then per-pid sockets
internal/session/session.go      MODIFIED: front-end mode delegates cursor/queue to the daemon
internal/spool/                  MODIFIED: `held` state + Held reason
internal/tools/                  UNCHANGED surface; share handler passes fingerprints at attach

# landfalls-ai/landfall (monorepo)
libs/diagnosis-agent/local-harness/terminal/     (Phase 0, none of these flags exist today)
├── scripts.ts                   `--helper` step; `--kill-daemon-at=<step>`
├── index.ts                     readers section from `landfall rooms`
└── ledger.ts                    Readers table
external/landfall-cli            pin bump per release
apps/edge/test/…                 fixture pin record (surface unchanged)
```

**Structure Decision**: a new `internal/daemon` package owns lifecycle, rooms, readers, IPC and the
hold; `serve`, `status` and the hooks become clients of it with their current code kept as the
fallback path (spec FR-006). This keeps every existing test green during the transition and makes
the fallback a real, tested mode rather than a stub.

## Phases

- **Phase 0 (CLI + harness):** `internal/daemon` skeleton: lock, socket, `attach`/`detach`/`rooms`/
  `status`, state persistence (rooms with tokens, cursors), idle exit; `landfall daemon`;
  `internal/mcp` decodes `initialize` clientInfo. `serve` attaches when the daemon answers, keeps its
  per-pid socket as a proxy, else falls back. Hooks and `status` try the daemon first. **Monorepo, same
  phase:** harness `--helper`, `--kill-daemon-at`, Readers section (R9), so Phase 1 is measurable.
  Measurable: quickstart §2, §4, §5.
- **Phase 1 (CLI):** rooms own the realtime connection, event ring, presence beat and frame;
  reader cursors with the kind rules; `delta`/`peek`/`consume`; addressed-first ordering; doorbell
  per workspace; OS notification moves in. Measurable: quickstart §1, §6; spec SC-001, SC-002.
- **Phase 2 (CLI):** the working-directory hold: fingerprints at attach, `held` spool state,
  `landfall held`/`allow-cwd`/`held drop`, the hold digest line. Measurable: quickstart §3; SC-003.
- **Phase 3 (monorepo):** the Edge desktop daemon attaches as a `panel` reader and shows the same
  untold count (it keeps its own Socket.IO room connection today, `apps/edge/src/daemon/control-plane/
  live-room.ts`; attaching as a reader replaces that with the daemon's `subscribe`); pin bumps with the
  Edge fixture's `source.pin` re-recorded each time. Measurable: spec FR-012, SC-004.
- Each CLI phase is its own PR and release (v0.8.x); each is followed by a monorepo pin PR and a
  harness before/after run recorded in that PR.

## Complexity Tracking

No constitution violations to justify. One deliberate scope note: Phase 3's Edge-panel attach is
kept separate because it is the only part that changes monorepo application code and depends on all
three CLI phases having shipped.
