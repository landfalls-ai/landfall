# Implementation Plan: Go/Cobra/Viper CLI Rewrite

**Branch**: `20260822-golang-cli-rewrite` | **Date**: 2026-08-23 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260822-golang-cli-rewrite/spec.md`

## Summary

Rewrite `landfall-cli` (Node.js today, `external/landfall-cli` submodule tracking
`landfalls-ai/landfall-cli`) as a Go CLI using Cobra for commands and Viper for
configuration, in place in the same repo, with 1:1 behavioral parity as the acceptance bar.
Grounded entirely in prior research — `inventory.md` (full 48-file/36-test-file source
inventory + a detailed port plan) and `phase0-result.md` (the realtime-protocol spike,
already run against the real production gateway, verdict **GO**) — this plan sequences that
port plan's 9 phases into implementable work, resolves the remaining Technical Context
questions the inventory left open, and defines the contracts (CLI command surface, MCP tool
schema, hook I/O protocols, socket IPC protocol) that Phase 1 onward must hold to as the
parity bar. Lands before, and is a prerequisite for, the background war-room bridge feature.

## Technical Context

**Language/Version**: Go 1.23+ (module targets a recent stable Go toolchain; the Phase 0
spike ran and passed against a locally installed go1.27.0 — no known reason to require
bleeding-edge; the actual `go.mod` minimum is pinned during the Phase 1 scaffold to the
oldest version providing every stdlib feature the port needs, e.g. `net.Conn.SetDeadline`,
`crypto/rand`, `encoding/json`).
**Primary Dependencies**: `spf13/cobra` (commands), `spf13/viper` (config, scoped per
inventory.md §B — it owns persisted instance config only, never credentials or runtime
state); `zishang520/socket.io-client-go` + `zishang520/engine.io-client-go` (realtime,
validated end-to-end in the Phase 0 spike against production); `golang.org/x/term`
(raw-mode single-keystroke confirm, replacing `/dev/tty` handling); `github.com/pkg/browser`
(login's browser-open step); stdlib `net/http`, `net` (unix domain sockets), `encoding/json`,
`crypto/sha256`/`crypto/rand`, `os/exec` (never a shell string — argv arrays only, matching
today's `spawn(..., {shell:false})` discipline). The MCP server itself is hand-rolled per
inventory.md §C.1 — no SDK dependency (five-method, newline-delimited JSON-RPC, with tested
error semantics an SDK would not reproduce by default).
**Storage**: N/A (local files only — `credentials.json` 0600, Viper-owned `config.json`,
runtime-dir sockets/stage/doorbell files under 0700 directories; no database, no remote
storage owned by the CLI itself).
**Testing**: `go test` (stdlib, table-driven), translating the current suite's 358 cases —
mechanically for the ~90% that are pure-function tests, and via a small retained Node-based
harness for the subset that spawns the real binary (`help`, `hooks-cli`, `prod-policy-cli`,
`install-cli`), kept runnable against either implementation for the transition window per
inventory.md §F's sequencing notes. Both structural guard tests (no monorepo coupling; no
hardcoded hostname outside the instance-resolution module) re-expressed as Go tests or a
`golangci-lint` custom rule.
**Target Platform**: macOS and Linux. Windows is explicitly out of scope for this rewrite
(spec FR-012) — no current CI or test coverage exists for the win32 hook-IPC branch to port
against.
**Project Type**: Single project — a CLI, built and versioned inside the existing
`external/landfall-cli` submodule (`landfalls-ai/landfall-cli`), not a new repo.
**Performance Goals**: Not a throughput/hot-path feature. The operative goal is "no
perceptible regression vs. today's Node CLI" (Go's near-instant process startup is expected
to *improve* on Node's interpreter startup, but this is incidental, not the port's driving
rationale — see Constitution Check below). Success is measured by behavioral parity
(SC-001–SC-006), not a numeric performance target.
**Constraints**: Preserve byte-for-byte the exit-code convention, the stdout/stderr channel
split, and the workspace-key hash derivation (so a Go and a Node install can find each
other's sockets during a mixed-fleet transition — spec FR-002/003/007). Credentials file
0600, socket/stage directories 0700, unchanged from today. Binary size is a soft constraint:
the Phase 0 spike's library choice pulled in ~30 transitive packages for a 15MB binary
(QUIC/WebTransport/msgpack/brotli, none of which this CLI uses) — flagged for a follow-up
trim pass, not a gate on this plan.
**Scale/Scope**: A single-user, single-invocation local CLI process — not a scale/throughput
system. "Scope" here means source surface: ~7,672 lines across 48 files and 358 tests,
sequenced across the 9 phases below.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design below.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | The CLI itself is core (PRODUCT_PLAN §4.5–4.6's Edge Bridge, the two-way MCP surface), not infrastructure plumbing — building/maintaining it is in scope for "core-only engineering." Cobra/Viper are the buy-over-build choice applied at the library level for command parsing and config, replacing today's hand-rolled `parseArgs`. The MCP transport is deliberately hand-rolled (not an SDK) per inventory.md §C.1 — justified there against the actual tested surface (5 methods, pinned protocol version, specific error semantics an SDK would not reproduce), not a build-over-buy default. |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to the tenant/authz model — the CLI is a thin client over the existing edge API and never makes an authorization decision itself. FR-005 requires credential handling to stay byte-for-byte (0600 file, silent refresh, separate lifecycle from config) so no regression in secret handling. |
| III. Built for Scale & Statelessness | **N/A** | The CLI is a local, single-user client process, not a backend service — this principle targets `apps/*` services behind a load balancer. Not applicable to a developer's local tool. |
| IV. Event-Sourced Truth & Auditability | **N/A at this layer** | The CLI never owns the event log or projections — it's a client of `apps/core-api`'s edge API, which remains the source of truth and audit owner. The rewrite must not change what gets attributed to whom server-side (FR-006's MCP contract preservation covers this). |
| V. Human-in-the-Loop for State-Changing Actions | **PASS, with an explicit must-preserve** | `remediation approve`'s corroboration-gate override MUST remain reachable only as a human-typed CLI command, never exposed as (or reachable from) an MCP tool — inventory.md §7 records the current code's own explicit rationale for this (an MCP tool is, by construction, something an agent can call on its own initiative, which would let an agent talk itself past a human approval gate). FR-001 requires this command's behavior to port unchanged; this row makes the *reason* explicit as a constitution-level constraint, not just a feature-parity detail. |
| VI. Monorepo & Framework Discipline (NestJS) / Go restricted to hot-path services | **FLAGGED — see Complexity Tracking** | The Platform Constraints section permits Go "only for a narrow, profiled hot-path service." A full CLI rewrite is neither narrow nor a service in that sense. However: (a) `landfall-cli` was already extracted out of the monorepo's NestJS-service world entirely in feature 050, specifically because a `brew install`-able artifact cannot live there and isn't a backend service to begin with — Principle VI's literal "deployable service" framing was never a clean fit for it even in its current Node/TypeScript form (hand-rolled, no NestJS, no framework); (b) the actual, operator-directed rationale for Go here — a single static binary with no runtime dependency for the end user installing via Homebrew — is a real, industry-standard reason to choose Go for a CLI, just not the "hot-path performance" framing the constitution's text currently names. This is recorded as a justified deviation below, with a recommendation to close the documentation gap via a small constitution amendment rather than leave every future CLI-touching plan re-litigating the same tension. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | This plan follows specify → plan → (mandatory senior review) → tasks → implement. FR-010 and this plan's Testing section make the existing 358-test suite the explicit, measurable parity bar rather than a fresh test suite written from intent — directly satisfying "requirements and success criteria MUST be testable and measurable." |
| Integration requirements (4-part + local-runnability DoD) | **N/A** | This feature re-implements the *client* for Landfall's own existing MCP/Edge Bridge integration — it does not add or materially change an externally-facing third-party integration (telemetry source, cloud account type, comms provider, auth provider, source-control provider). Same reasoning specs/119-local-investigation-harness's Constitution Check used to mark this gate N/A. |

**Result**: One flagged deviation (Principle VI / Go restriction), justified and recorded in
Complexity Tracking below. No other gate blocks Phase 0.

## Project Structure

### Documentation (this feature)

```text
specs/20260822-golang-cli-rewrite/
├── spec.md               # Feature spec (/speckit.specify)
├── inventory.md           # Pre-existing: full source inventory + port plan (research input)
├── phase0-result.md       # Pre-existing: realtime spike result (research input)
├── plan.md                # This file (/speckit.plan)
├── research.md            # Phase 0 output — resolves remaining Technical Context questions
├── data-model.md          # Phase 1 output
├── contracts/              # Phase 1 output — CLI/MCP/hook/socket contracts
│   ├── cli-commands.md
│   ├── mcp-tools.md
│   ├── hook-protocols.md
│   └── socket-ipc.md
├── quickstart.md          # Phase 1 output
├── checklists/
│   └── requirements.md
├── spike/                  # Pre-existing: throwaway Phase 0 spike code
└── tasks.md                # Phase 2 output (/speckit.tasks — NOT created by this command)
```

### Source Code (repository root)

The rewrite lives inside the existing `external/landfall-cli` submodule
(`landfalls-ai/landfall-cli`), replacing its Node source in place. Layout follows standard Go
CLI convention (a `cmd/`-plus-`internal/` shape, not this monorepo's NestJS `apps/`+`libs/`
convention, since this is a separate Go module in a separate repo):

```text
external/landfall-cli/            # git submodule → landfalls-ai/landfall-cli
├── cmd/
│   └── landfall/
│       └── main.go               # thin entrypoint; argv rewrite for the bare/URL-as-serve
│                                  # grammar (plan.md Technical Context; inventory.md §A note 1)
├── internal/
│   ├── cli/                      # Cobra command tree (one file per command group)
│   │   ├── root.go
│   │   ├── login.go / logout.go / instance.go
│   │   ├── serve.go / join.go / note.go / leave.go
│   │   ├── status.go
│   │   ├── install.go / uninstall.go
│   │   ├── connect/ (aws.go)
│   │   ├── remediation.go
│   │   └── hooks/ (install.go, uninstall.go, policy.go, stop.go, filechanged.go,
│   │               userpromptsubmit.go, pretooluse.go)
│   ├── instance/                 # instance resolution + probe/describeFailure (inventory §7)
│   ├── auth/                     # login flow, credentials file, silent refresh
│   ├── config/                   # Viper wiring, scoped per inventory.md §B
│   ├── mcp/                      # hand-rolled JSON-RPC stdio server (inventory §C.1)
│   ├── tools/                    # the 15-tool bridge surface + narrated()-equivalent wrapper
│   ├── session/                  # bridge session state incl. the D.1 generation-counter
│   │                              # coalescing fix for attention/divergence
│   ├── realtime/                 # Socket.IO client wiring, validated by the Phase 0 spike
│   ├── client/                   # HTTP edge-API client
│   ├── hooks/                    # socket IPC (net.Listen("unix", …)), doorbell, stage,
│   │                              # policy, declare, the four hook handlers, protocol.go
│   │                              # (EXIT2 / CURSOR_JSON output shaping)
│   ├── install/                  # harness registry + json-merge / hooks-merge cores
│   │                              # (map[string]any throughout — see data-model.md D.3)
│   └── narrate/                  # pure narration + attention/divergence formatting
├── test/                         # go test, ported 1:1 from the Node suite's structure where
│                                  # practical, so a reviewer can diff old-vs-new coverage
├── go.mod / go.sum
└── .goreleaser.yml               # NEW — Phase 8, replaces the source-tarball Homebrew formula
```

**Structure Decision**: Single Go module inside the existing `external/landfall-cli`
submodule. No monorepo `apps/`/`libs/` placement — this is deliberately outside that
convention, consistent with why the CLI was extracted to its own repo in feature 050 in the
first place (see Constitution Check, Principle VI row).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Go used for a full CLI rewrite, not "a narrow, profiled hot-path service" (Platform Constraints & Standards' stated Go carve-out) | The CLI is a `brew install`-able single-binary developer tool. It was already extracted out of the monorepo's NestJS-service world in feature 050 specifically because it isn't a backend service — Principle VI's "deployable service" framing was never a clean fit even for its current Node form. The operator-directed motivation for Go here is real and industry-standard for CLIs: one static binary, no runtime dependency for the end user, removing today's implicit Node-must-be-present requirement — just not the "hot-path performance" framing the constitution's text currently names. | Keeping the rewrite in Node/TypeScript would nominally avoid touching the Go carve-out, but was rejected by explicit, repeated operator direction — the language/toolchain choice **is** this feature, not an implementation detail available for this plan to substitute away. **Recommendation**: a small constitution amendment (v1.5.0) broadening the stated Go rationale to explicitly cover "a distributed single-binary CLI" alongside "narrow profiled hot-path service" would close this documentation gap for good, rather than leaving every future CLI-touching plan re-justify the same tension from scratch. Flagged here for the operator to accept as a per-feature deviation, amend the constitution, or both. |

## Post-Design Constitution Re-Check

*Re-evaluated after Phase 1 (data-model.md, contracts/, quickstart.md).*

No new violation surfaced by the detailed design. Two things worth confirming explicitly:

- **Principle V** (`data-model.md`'s "Bridge Worker Registration" entity, `contracts/mcp-tools.md`):
  the 15-tool MCP surface is ported as-is, `remediation approve` stays off it — the human-only
  approval path is preserved, not just asserted.
- **Principle IV** (provenance): the CLI's realtime/HTTP client contracts (`contracts/mcp-tools.md`'s
  wrapper ordering, `contracts/socket-ipc.md`'s no-write-verb boundary) confirm the CLI never
  gains a new way to write room state that bypasses the server's own audit/attribution — every
  write still goes through the same `client.Contribute`/`client.Heartbeat`-equivalent calls
  the server already attributes and audits.

Constitution Check gate: **PASS, with the one recorded Go deviation carried forward** —
ready for the mandatory senior design review ahead of `/speckit.tasks`.
