# Phase 0 Research: Go/Cobra/Viper CLI Rewrite

**Status**: consolidates decisions already established by `inventory.md` (full source
inventory + port plan, read against all 48 source files and 36 test files) and
`phase0-result.md` (the realtime-protocol spike, already run against the real production
gateway). This file does not re-derive that research — it resolves the specific
Technical-Context-level questions `plan.md` needed answered, citing back to those two docs,
and records the two decisions genuinely new at plan time (module layout, contract format).
No `NEEDS CLARIFICATION` markers remain.

## D1: Go version floor

**Decision**: Target Go 1.23+, pin the actual `go.mod` minimum during the Phase 1 scaffold.
**Rationale**: No feature in this port needs a bleeding-edge language feature; the Phase 0
spike already validated end-to-end against a locally installed go1.27.0 with zero version
friction. Picking the floor at scaffold time (rather than now) lets it track whatever the
CI runner image actually ships, rather than guessing.
**Alternatives considered**: Pin to the exact spike version (go1.27.0) — rejected, needlessly
narrow for a floor; pin to an old LTS-style version for maximum compatibility — rejected, no
distribution channel (Homebrew bottles, GitHub Actions runners) forces an old floor here.

## D2: Module layout

**Decision**: `cmd/landfall/main.go` (thin entrypoint) + `internal/<domain>` packages, one
per functional area from inventory.md's file-by-file findings (`cli`, `instance`, `auth`,
`config`, `mcp`, `tools`, `session`, `realtime`, `client`, `hooks`, `install`, `narrate`) —
see plan.md's Project Structure for the full tree.
**Rationale**: Standard, idiomatic Go CLI layout (`cmd/`+`internal/`), which is itself
"buy over build" at the project-structure level — using the ecosystem's own convention
rather than importing this monorepo's NestJS `apps/`+`libs/` shape into a separate Go module
where it doesn't fit. `internal/` blocks accidental import from outside the module, which is
the Go-native equivalent of the existing `test/no-monorepo-coupling.test.mjs` guard's intent
(nothing reaches back into code it shouldn't).
**Alternatives considered**: A flat package (`landfall-cli/`) — rejected, 48 source files'
worth of surface needs the boundary; a hexagonal/ports-and-adapters layout — rejected as
over-structuring for a CLI this size relative to what inventory.md's own file sizes show
(the largest single file, `tools.mjs`, is 880 lines).

## D3: Contract format

**Decision**: Four Markdown contract documents under `contracts/` — `cli-commands.md` (the
command surface: flags, exit codes, stdout/stderr contract, sourced from inventory.md §1's
per-command table), `mcp-tools.md` (the 15-tool JSON-RPC surface, sourced from inventory.md
§2), `hook-protocols.md` (the four hook events' stdin/stdout contracts and the two output
protocols, sourced from inventory.md §3), and `socket-ipc.md` (the three-verb local IPC
protocol, sourced from inventory.md §3's socket section).
**Rationale**: This is a CLI, not a web service — there's no OpenAPI surface to generate.
The plan-template's own guidance names "command schemas for CLI tools" as the right contract
form for this project type. Splitting by protocol boundary (human-facing commands vs.
machine-facing MCP vs. machine-facing hooks vs. machine-facing socket) matches the codebase's
own real boundary (inventory.md's stdout/stderr-split finding: exactly these four surfaces
are the ones with a tested, load-bearing wire format).
**Alternatives considered**: One combined contracts.md — rejected, the four surfaces have
different audiences (a human reading command docs vs. a machine parsing JSON-RPC) and
combining them would bury the machine-contract precision inventory.md already established.

## D4: Realtime library — reconfirmed, not re-litigated

**Decision**: `github.com/zishang520/socket.io-client-go` + `engine.io-client-go`, per
`phase0-result.md`'s already-run spike: handshake, auth, namespace connect, subscribe, and
receiving a real server-pushed event all passed against the production `/realtime` gateway.
**Rationale**: This was the single highest-risk open question in inventory.md §C.4 before
Phase 0 ran. It is now closed. This plan treats it as settled input, not a decision to
re-open.
**Alternatives considered**: See inventory.md §C.4 options 2 (hand-rolled Engine.IO/Socket.IO
subset) and 3 (a polling fallback) — both remain valid *follow-up* considerations (the
15MB/30-transitive-package binary weight the spike surfaced is a real, if soft, cost; a
polling fallback would be a genuine improvement over today's silent-total-loss-of-push
behavior) but neither blocks Phase 0's go/no-go question, which was "can a Go client speak
this protocol at all" — answered yes.

## D5: Test-suite parity strategy

**Decision**: Treat the current 358-test Node suite as the acceptance bar (spec FR-010),
translating pure-function tests mechanically and keeping the real-binary-spawning subset
runnable against either implementation via a small retained Node harness pointed at
`$LANDFALL_BIN`, for the duration of the mixed-fleet transition window (spec FR-007/SC-004).

**Corrected during senior design review** (re-derived by grepping the suite for
`bin/landfall.mjs` at `a5f8399`, not taken from inventory.md §F's closing note): the spawning
subset is `test/help.test.mjs`, `test/hooks/pre-tool-use.test.mjs`,
`test/instance-mismatch.test.mjs`, and **all 13 `test/install/*.test.mjs`** (via
`test/install/helpers.mjs`). `hooks-cli` and `prod-policy-cli` — named in the earlier draft —
run in process and spawn nothing. See plan.md's Testing section for the full correction and for
the separate finding that the 358-case bar is **not green on macOS today** (15 failures: 14 from
the `sun_path` limit, 1 a real pre-existing test bug).
**Rationale**: inventory.md §8 already establishes this suite's shape (626 `assert.equal`,
249 `assert.match` on exact user-facing prose, etc.) as a real, exacting parity bar — writing
a fresh Go-native test suite "from intent" would silently drop the prose-parity and
cross-language socket-discovery guarantees the current suite actually encodes.
**Alternatives considered**: A fresh Go test suite written against the spec alone — rejected
per spec FR-010 and Assumptions (the Node suite is explicitly the authoritative bar, not a
reference).
