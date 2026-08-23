# Feature Specification: Go/Cobra/Viper CLI Rewrite

**Feature Branch**: `20260822-golang-cli-rewrite`
**Created**: 2026-08-23
**Status**: Draft
**Input**: User description: "Rewrite the landfall-cli (currently Node.js, distributed via Homebrew as `landfall`, tracked in this monorepo as the `external/landfall-cli` submodule) as a Go CLI using Cobra and Viper — a full 1:1 rewrite done in place in the same repo, landing before the separate background war-room bridge feature, which will be built on the rewritten CLI. Grounded in `specs/20260822-golang-cli-rewrite/inventory.md` (full source inventory + port plan) and `phase0-result.md` (the realtime-protocol spike, already run and passed against production)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Existing installs upgrade with zero breakage (Priority: P1)

An incident responder who already has `landfall` installed via Homebrew upgrades to the Go-rewritten version. Every command they already use — `login`, `serve`, `join`, `note`, `install`, `hooks *`, `status`, `connect aws`, `remediation approve` — behaves identically: same exit codes, same stdout/stderr split, same config and credential file locations, same MCP tool surface presented to their coding agent. Nothing they already registered (a Claude Code MCP entry, a Cursor hook, a Codex config) needs to be re-configured, and no script or automation that shells out to `landfall` and checks its exit code breaks.

**Why this priority**: this is the entire point of doing a rewrite instead of a new tool — behavioral parity is the product. A rewrite that changes observable behavior is a regression, not a rewrite.

**Independent Test**: Install the current Node CLI, register it with a real coding-agent harness and run a full session (join, a few tool calls, leave). Upgrade to the Go binary in place. Repeat the same session and diff the observable behavior (exit codes, stdout/stderr content, config file state).

**Acceptance Scenarios**:

1. **Given** a machine with the current Node CLI installed and configured, **When** it is upgraded to the Go binary via the normal Homebrew path, **Then** the cached session, instance nomination, and every registered hook/MCP entry continue to work without modification.
2. **Given** any existing command invocation and its current documented exit code, **When** run against the Go binary, **Then** the exit code and stdout/stderr channel placement are identical.
3. **Given** a workspace where a Node `landfall serve` is already running, **When** a Go `landfall hooks stop` is invoked from the same directory, **Then** it finds and correctly queries that process's socket (and vice versa for the reverse pairing).

---

### User Story 2 - The realtime/push path keeps working end to end (Priority: P1)

An agent has a room joined via `landfall serve`. When another participant updates the incident, the doorbell fires, the staged digest reaches the agent's next prompt, and the `Stop` hook correctly refuses (or allows) a conclusion based on real room state — exactly as it does today.

**Why this priority**: this is the load-bearing path the whole hook subsystem exists to serve, and the one area where the current implementation has no fallback if it breaks (no background polling exists today; losing the socket connection silently kills the entire push half of the product).

**Independent Test**: Join a real incident with the Go `serve`, generate an update from a second participant, and confirm the doorbell/digest/Stop-refusal chain fires exactly as with the Node implementation.

**Acceptance Scenarios**:

1. **Given** a Go `landfall serve` connected to a real incident, **When** another participant posts an update, **Then** the doorbell file transitions and the next `UserPromptSubmit` hook delivers the digest.
2. **Given** unconsumed room events, **When** the agent tries to conclude its turn, **Then** the `Stop` hook refuses exactly as today, with equivalent message content.

---

### User Story 3 - The team can maintain and release the CLI going forward (Priority: P2)

A Landfall engineer adds a new command or config option using Cobra/Viper idioms, and the release pipeline produces an installable binary through the same Homebrew tap users already use.

**Why this priority**: real, but secondary to not breaking anyone during the transition — a rewrite that improves maintainability but ships broken to existing users has failed at its primary job.

**Independent Test**: Cut a release from the rewritten codebase and confirm `brew install landfall` succeeds on a clean macOS and Linux machine with no local Go toolchain.

**Acceptance Scenarios**:

1. **Given** a tagged release of the Go CLI, **When** the release pipeline runs, **Then** it publishes platform binaries the Homebrew tap can install without a local build step.
2. **Given** a clean machine with no Go installed, **When** a user runs `brew install landfall`, **Then** they get a working binary.

---

### Edge Cases

- What happens to an in-flight `landfall serve` session if a machine is upgraded mid-incident (old process still running, new binary now on PATH)?
- Does round-tripping `hooks install` then `hooks uninstall` on a real, hand-edited `~/.claude/settings.json` (or `~/.cursor/hooks.json`, etc.) leave the file exactly as found, aside from the managed entries?
- What happens when a user with a cached Node-written `credentials.json` runs the Go binary for the first time — does silent refresh work unmodified?
- What happens on a platform the rewrite does not support (see FR-012)?
- What happens when the realtime socket connection drops — does the CLI degrade the same way today's does (HTTP reads keep working, but the push path goes fully quiet), or does the rewrite improve on this?
- Two processes (one Node, one Go) running `serve` against the same workspace at once — do their sockets coexist correctly under the existing per-PID socket-naming scheme?

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The rewritten CLI MUST implement every command in the current surface (`login`, `logout`, `instance` [show/set/reset], `serve`, `join`, `note`, `leave`, `status`, `install`, `uninstall`, `connect aws`, `remediation approve`, `hooks` [install/uninstall/policy/stop/file-changed/user-prompt-submit/pre-tool-use]) with equivalent behavior.
- **FR-002**: The CLI MUST preserve the current exit-code convention for every command: 0 success, 1 fatal error, 2 usage/config error or unreachable instance.
- **FR-003**: The CLI MUST preserve the current stdout/stderr channel split exactly: stdout is reserved for machine-readable output (`serve`'s MCP JSON-RPC, the hook protocols, `status`'s statusline, install/uninstall report lines); stderr is for human-readable logging. No incidental log line may land on stdout.
- **FR-004**: The CLI MUST preserve today's instance-resolution precedence — per-endpoint environment variables outrank a `--url`/env-nominated instance, which outranks the persisted config file, which outranks the hosted default — even though this differs from a config library's native precedence order.
- **FR-005**: The CLI MUST keep credential storage separate from general persisted configuration: same file location, same 0600 permission mode, same silent-refresh behavior, never merged into the same file or lifecycle as the user's instance nomination.
- **FR-006**: The MCP server MUST preserve the current wire contract exactly: newline-delimited JSON-RPC framing, the pinned protocol version, the full existing tool surface, and today's specific error semantics (an unknown tool name is a JSON-RPC protocol error; a tool handler that throws is a successful result carrying an error flag, not a protocol error).
- **FR-007**: The local hook-socket IPC MUST preserve its verb contract, its directory-permission access-control model, and MUST derive the same per-workspace identifier from the same working directory as the current implementation, so a Go and a Node install can find each other's running sessions during a mixed-fleet transition period.
- **FR-008**: The realtime client MUST connect to the same push channel with the same authenticated handshake, and MUST preserve the current event-filtering and echo-suppression behavior.
- **FR-009**: Commands that write into configuration files owned by other tools (coding-agent settings, MCP registrations) MUST NOT drop unknown keys, corrupt the file, or produce changes beyond the specific entry being managed.
- **FR-010**: The rewritten CLI's test suite MUST reach behavioral parity with the current suite (358 cases): pure-logic tests translated mechanically, and the subset that spawns the real binary kept runnable against either implementation during the transition, including the two existing structural guard tests (no reference back into the parent monorepo; no hardcoded production hostname outside the single module responsible for instance resolution).
- **FR-011**: The release pipeline MUST produce an installable binary through the existing Homebrew tap for at least macOS and Linux, with no local build step required on the installing machine.
- **FR-012**: Windows support for the hook subsystem's local socket IPC is **out of scope for this rewrite** (v1 targets macOS and Linux only). No current CI covers the Windows code path and no test exercises it today, so there is no parity bar to port against; revisit as a separate follow-up if real demand appears.
- **FR-013**: The Claude Code plugin MUST keep its current self-contained launch model — the plugin package ships a platform-specific binary itself, preserving today's zero-extra-install experience — rather than switching to a PATH-reliant `command: 'landfall'` invocation that would regress plugin-only users who never ran the Homebrew installer.
- **FR-014**: Configuration-file equality checks (for the present/outdated/conflict/absent classification used by install/uninstall) MUST use order-insensitive comparison on the parsed structure, not a serialization-based comparison. This is a deliberate, documented behavior change from today's key-order-sensitive comparison: some installs that were previously misclassified may reclassify once on upgrade, but the fail-mode is "reported as a conflict, never auto-touched" — never data loss — and the new semantic is the more correct one (a user's own key reordering should not manufacture a conflict).

### Key Entities *(include if feature involves data)*

- **Command surface**: the full set of CLI subcommands and their individual input/output/exit-code contracts.
- **Instance**: the resolved Landfall deployment a given invocation targets (web/api/docs URLs, display name), and the precedence used to resolve it.
- **Credential session**: the cached access/refresh token pair, its expiry, and the instance that issued it.
- **Hook registration**: a per-harness, per-host entry written into a third-party configuration file, with a present/outdated/conflict/absent lifecycle across install and uninstall.
- **Bridge session**: the in-memory state of a running `serve` process — its cursor position, pending event queue, and attention/divergence snapshots.
- **Release artifact**: a platform-specific installable binary and its corresponding Homebrew formula entry.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the current command surface has an equivalent Go command producing identical exit codes and stdout/stderr channel placement, verified by the ported test suite.
- **SC-002**: An existing installation upgrades via the normal Homebrew path with zero manual intervention and no loss of cached session, instance configuration, or registered hooks/MCP entries.
- **SC-003**: The ported test suite reaches parity with the current suite's coverage (358 cases fully ported, or each gap explicitly justified against the source inventory's own "what not to port" findings).
- **SC-004**: A hook command run from one implementation (Go or Node) successfully finds and queries a `serve` session run by the other, unmodified, from the same working directory.
- **SC-005**: A fresh install on a clean macOS and a clean Linux machine, each with no Go toolchain present, succeeds via `brew install landfall` and produces a working binary.
- **SC-006**: Round-tripping install then uninstall against a real third-party configuration file leaves it byte-identical to its pre-install state outside the specific entries added and removed.

## Assumptions

- The rewrite lands as real commits inside the `external/landfall-cli` submodule (tracking `landfalls-ai/landfall-cli`), driven end-to-end by this monorepo's spec-kit process. That submodule intentionally has no spec-kit of its own — the two repos are strictly coupled even though they keep separate git histories, so spec-driven work for the CLI runs from here.
- Phase 0 of the underlying research (whether a Go client can even speak the realtime server's protocol) is already resolved and is not re-opened by this spec — see `specs/20260822-golang-cli-rewrite/phase0-result.md`.
- The current 358-test Node suite is the authoritative parity bar; new Go-only tests are additive, not a replacement acceptance bar.
- This feature is a prerequisite for, and lands before, the separate background war-room bridge feature (`specs/20260822-092836-warroom-background-bridge/`), which will be built against the rewritten CLI rather than the current Node one.
- The CLI's own release lifecycle (its GitHub Actions workflows, and the `landfalls-ai/homebrew-landfall` tap) is a real constraint this spec must plan around, not something it can route around by declaring distribution out of scope.
