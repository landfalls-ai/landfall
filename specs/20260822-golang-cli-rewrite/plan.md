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
harness for the subset that spawns the real binary, kept runnable against either implementation
for the transition window per inventory.md §F's sequencing notes. Both structural guard tests
(no monorepo coupling; no hardcoded hostname outside the instance-resolution module)
re-expressed as Go tests or a `golangci-lint` custom rule.

**The real-binary-spawning subset (corrected during senior review).** Re-derived by grepping
the suite for `bin/landfall.mjs` at commit `a5f8399`, rather than taken from the earlier draft's
list. The actual set is:

- `test/help.test.mjs`
- `test/hooks/pre-tool-use.test.mjs`
- `test/instance-mismatch.test.mjs`
- **all 13 `test/install/*.test.mjs`**, which spawn via the shared `test/install/helpers.mjs`

An earlier draft named `help`, `hooks-cli`, `prod-policy-cli`, `install-cli`. That was wrong in
both directions: `test/hooks/hooks-cli.test.mjs` and `test/hooks/prod-policy-cli.test.mjs` call
`runHooksInstall`/`runHooksPolicy` **in process** and spawn nothing, while `pre-tool-use`,
`instance-mismatch` and the *entire* `install/` directory (not just `install-cli`) do spawn.
This materially changes the retained-harness scope — task sizing must use the corrected list.

### The 358-case bar is not green today — read before treating it as pass/fail

Verified by actually running `npm test` against a clean checkout of the submodule at
`a5f8399` (v0.5.0 + 1 commit) on macOS. **358 cases confirmed** (the count in FR-010/SC-003 is
correct). But with the default macOS `$TMPDIR`, **15 fail**, and neither inventory.md nor any
prior artifact records this. Both causes must be understood before "make the suite pass" is a
usable acceptance criterion:

1. **14 failures are environmental** — macOS's 104-byte `sun_path` limit. The default
   `$TMPDIR` (`/var/folders/<30-char id>/T/`) makes the tests' runtime-dir socket paths ~112
   bytes, so `listen()` fails, `startHookSocket` correctly returns `null` (non-fatal by
   design), and the tests then `stat` a socket that was never created. Running
   `TMPDIR=/tmp npm test` takes the suite to **357 pass / 1 fail**. See
   `contracts/socket-ipc.md`'s new `sun_path` section — Go has the identical limit, so this is
   a port constraint, not just a test-harness quirk.
2. **1 failure is a genuine pre-existing test bug**, macOS-only:
   `test/hooks/stop-hook.test.mjs:266` asserts
   `notEqual(workspaceKey('/tmp'), workspaceKey(os.tmpdir() === '/tmp' ? '/usr' : '/tmp'))`.
   On Linux `os.tmpdir()` is `/tmp`, so it compares `/tmp` vs `/usr` and passes. On macOS
   `os.tmpdir()` is `/var/folders/…`, so the ternary yields `/tmp` and the assertion compares
   the key against itself. The *production* code is correct; only the test is wrong.

**Implication for tasks**: the parity baseline must be captured as
`TMPDIR=/tmp npm test` → 357/358, with `stop-hook.test.mjs:266` explicitly listed as a known
pre-existing failure to fix (not port) during the translation. A task list that says "all 358
must pass" without this will send an implementer hunting 15 phantom regressions on a Mac.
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
| VI. Monorepo & Framework Discipline (NestJS) / Go restricted to hot-path services | **PASS — constitution amended (v1.5.0) + deviation recorded (OD-4)** | The Platform Constraints section permitted Go "only for a narrow, profiled hot-path service" as of v1.4.1, quoted verbatim below. A full CLI rewrite is neither narrow nor a service in that sense. Two supporting points, both re-checked against source during senior review: (a) **feature 050 is a precedent for an accepted Principle VI deviation on this exact artifact, not evidence that VI never applied to it** — `specs/050-extract-cli-homebrew/plan.md` records VI as "**Violated, deliberately and explicitly**" with its own Complexity Tracking entry, and its stated reason is repo *visibility* (Homebrew needs unauthenticated read; the monorepo is and must stay private), not "it isn't a backend service." What 050 *does* support directly is the narrower framework half: "NestJS framework discipline was never applicable to a plain Node CLI in the first place" (050 plan.md:71). So the precedent is that this artifact has already been granted a recorded, justified VI deviation once — which strengthens, rather than sidesteps, the case for granting a second one here; (b) the actual, operator-directed rationale for Go — a single static binary with no runtime dependency for the end user installing via Homebrew — is a real, industry-standard reason to choose Go for a CLI, just not the "hot-path performance" framing the constitution's text currently names. Recorded as a justified deviation below, with a recommendation to close the documentation gap via a small constitution amendment rather than leave every future CLI-touching plan re-litigating the same tension. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | This plan follows specify → plan → (mandatory senior review) → tasks → implement. FR-010 and this plan's Testing section make the existing 358-test suite the explicit, measurable parity bar rather than a fresh test suite written from intent — directly satisfying "requirements and success criteria MUST be testable and measurable." |
| Integration requirements (4-part + local-runnability DoD) | **N/A** | This feature re-implements the *client* for Landfall's own existing MCP/Edge Bridge integration — it does not add or materially change an externally-facing third-party integration (telemetry source, cloud account type, comms provider, auth provider, source-control provider). Same reasoning specs/119-local-investigation-harness's Constitution Check used to mark this gate N/A. |

**Result**: One deviation (Principle VI / Go restriction), justified, recorded in Complexity
Tracking below, and resolved via constitution amendment (v1.5.0, OD-4). No other gate blocks
Phase 0.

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
│   ├── realtime/                 # Socket.IO client wiring (live.mjs: watchIncident,
│   │                              # describeEvent), validated by the Phase 0 spike
│   ├── client/                   # HTTP edge-API client (client.mjs) + share-link
│   │                              # redemption (link.mjs: redeemShareLink)
│   ├── hooks/                    # socket IPC (net.Listen("unix", …)), doorbell, stage,
│   │                              # policy, declare, digest, confirm (tty), spec,
│   │                              # input.go (the ONE bounded stdin read), run.go (event
│   │                              # dispatch), the four hook handlers, protocol.go
│   │                              # (EXIT2 / CURSOR_JSON output shaping), the hook-list
│   │                              # merge core (merge.mjs — NOT the install json-merge
│   │                              # core; see data-model.md, they are separate on purpose)
│   │   └── hosts/                # the hook-HOST registry: claude-code, codex, cursor.
│   │                              # Deliberately a shorter, different list than
│   │                              # install/harnesses — a host needs a lifecycle-hook
│   │                              # surface, which Claude Desktop / VS Code / Windsurf
│   │                              # lack. Drives --host and EXIT2-vs-CURSOR_JSON.
│   ├── install/                  # harness registry (6 adapters: claude-code,
│   │                              # claude-desktop, codex, cursor, vscode, windsurf),
│   │                              # the json-merge core ONLY, platform detection,
│   │                              # interactive prompt, report/outcome formatting
│   │                              # (map[string]any throughout — see data-model.md D.3)
│   └── narrate/                  # pure narration + attention/divergence formatting
│                                  # (narrate.mjs, attention.mjs) + context-render.mjs
│                                  # (feature 116's war-room context frame/delta/search
│                                  # renderers — pure, no I/O, no clock)
├── test/                         # go test, ported 1:1 from the Node suite's structure where
│                                  # practical, so a reviewer can diff old-vs-new coverage
├── go.mod / go.sum
└── .goreleaser.yml               # NEW — Phase 8, replaces the source-tarball Homebrew formula
```

**Structure Decision**: Single Go module inside the existing `external/landfall-cli`
submodule. No monorepo `apps/`/`libs/` placement — this is deliberately outside that
convention, consistent with why the CLI was extracted to its own repo in feature 050 in the
first place (see Constitution Check, Principle VI row).

**Coverage check (added during senior design review)**: the tree above was re-checked against
all 48 real source files at `a5f8399`; every one now has a named home. An earlier draft was
missing homes for `hooks/hosts.mjs` + its three host adapters, `context-render.mjs`,
`link.mjs`, `hooks/{digest,confirm,spec,input,run}.mjs`, and
`install/{platform,prompt,report}.mjs`, and placed **both** merge cores in `internal/install`,
contradicting data-model.md (which correctly splits them: `install/json-merge.mjs` →
`internal/install`, `hooks/merge.mjs` → `internal/hooks`). The real source layout confirms
data-model.md; the tree above is corrected to match.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Go used for a full CLI rewrite, not "a narrow, profiled hot-path service" (Platform Constraints & Standards' stated Go carve-out) | The CLI is a `brew install`-able single-binary developer tool. Feature 050 already moved it out of the monorepo under an explicitly recorded, justified Principle VI deviation (050's own Constitution Check reads "Violated, deliberately and explicitly"), and established on the record that "NestJS framework discipline was never applicable to a plain Node CLI in the first place" — so this artifact already sits outside VI's framework half by accepted precedent, and outside its monorepo half by accepted deviation. The operator-directed motivation for Go here is real and industry-standard for CLIs: one static binary, no runtime dependency for the end user, removing today's implicit Node-must-be-present requirement — just not the "hot-path performance" framing the constitution's text currently names. | Keeping the rewrite in Node/TypeScript would nominally avoid touching the Go carve-out, but was rejected by explicit, repeated operator direction — the language/toolchain choice **is** this feature, not an implementation detail available for this plan to substitute away. **Recommendation**: a small constitution amendment (v1.5.0) broadening the stated Go rationale to explicitly cover "a distributed single-binary CLI" alongside "narrow profiled hot-path service" would close this documentation gap for good, rather than leaving every future CLI-touching plan re-justify the same tension from scratch. Flagged here for the operator to accept as a per-feature deviation, amend the constitution, or both. |

## Open decisions raised by the senior design review (operator input needed)

These surfaced while verifying the plan's claims against the live source at `a5f8399`. Each
is a genuine fork the review deliberately did **not** default on its own. None blocks
`/speckit.tasks`, but each should be answered before the task it governs is executed.

**OD-1 — RESOLVED: fixed upstream, `landfalls-ai/landfall-cli#1`.** Operator confirmed the
review's lean. While fixing it, a **second, previously unreported bug** was found in the same
family: `test/hooks/file-changed.test.mjs:338`'s fake client fixture predates #30 (feature
116's context-frame/context-delta migration) — `get_brief` now calls `client.getContextFrame`
and the wrapper's `flushPending` requires `client.getContextDelta` to exist at all
(`tools.mjs:425` no-ops silently otherwise), so this test's actual "in-band flush" assertion
never ran for real. Both stubs added, matching the shape every other test in the suite already
uses for `getContextDelta` mocks. **Verified locally, twice, before and after**: default macOS
`$TMPDIR` was 344/358 (not the review's reported 357/358 — the second bug was still failing at
review time and went unreported), `TMPDIR=/tmp` is now a clean **358/358**, confirmed stable
across three consecutive runs. The senior review's own reported baseline was itself incomplete;
recorded here rather than silently trusting it, in the same spirit the review applied to the
prior research docs. PR: `landfalls-ai/landfall-cli#1`, not yet merged — the parity baseline
this plan cites (358/358 under `TMPDIR=/tmp`) holds only once it lands.

**OD-2 — RESOLVED: strict parity only.** Operator overrode the review's lean. The Go CLI MUST
suppress Cobra's native help routing entirely (an explicit pre-parse ahead of `Execute()`,
per `contracts/cli-commands.md`'s trap 1) so `--help`/`-h`/`help` behavior — including its
argv-anywhere matching, pinned by `test/help.test.mjs` — is byte-identical to today, with no
incidental new capability from Cobra's per-command help. `landfall connect aws --help`
producing today's top-level help text (not *aws*-specific help) is the correct, intended
behavior for this port, not a gap to fix.

**OD-3 — RESOLVED: drop `NOT_LANDFALL`.** Confirmed genuinely dead against `src/instance.mjs`
(defined, handled in `describeFailure`, never produced by `probe()`) — dropping it loses no
real behavior. `data-model.md`'s existing default stands; no change needed.

**OD-4 — RESOLVED: both.** This plan's Complexity Tracking deviation record stands as-is, AND
the constitution is amended to v1.5.0 in the same commit as this resolution — see
`.specify/memory/constitution.md`'s v1.5.0 Sync Impact Report. The Go carve-out now explicitly
names "a distributed single-binary CLI" alongside "a narrow, profiled hot-path service," so
this plan's deviation is fully on-constitution rather than merely justified against an
unamended one, and future CLI-touching plans don't re-litigate the same tension from scratch.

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
