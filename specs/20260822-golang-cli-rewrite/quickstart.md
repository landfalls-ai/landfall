# Quickstart: Go/Cobra/Viper CLI Rewrite

For engineers picking up a phase from tasks.md. Not an end-user guide (that's the existing
docs site) — this is "how to build, run, and parity-check the Go CLI during the port."

## Prerequisites

- Go toolchain (`brew install go` — this machine validated against go1.27.0 during Phase 0).
- The `external/landfall-cli` submodule initialized: `git submodule update --init external/landfall-cli`.
- The current Node CLI installed and working (`brew install landfall` or the existing dev
  checkout) — you will run it side by side with the Go build throughout the port, not just
  at the end.
- A real Landfall session for integration testing: `landfall login --save` caches credentials
  at `~/.config/landfall/credentials.json` (0600). Silent refresh keeps it usable across a
  work session.

## Building

```bash
cd external/landfall-cli
go build -o landfall-go ./cmd/landfall
```

Run it directly (`./landfall-go <command>`) rather than installing over the real `landfall`
on PATH until a phase's parity checks pass — you want both binaries addressable at once.

## Testing

```bash
go test ./...
```

Ported tests should mirror the Node suite's file names 1:1 where practical (e.g.
`internal/instance/instance_test.go` for `instance.test.mjs`) so a reviewer can diff old vs.
new coverage directly. For the subset that spawns the real binary (help text, hooks CLI,
prod-policy CLI, install CLI — inventory.md §F), point the retained Node harness at either
binary:

```bash
LANDFALL_BIN=./landfall-go node --test test/help.test.mjs
LANDFALL_BIN=$(which landfall) node --test test/help.test.mjs   # same test, Node binary
```

## Parity-checking a phase

Each phase in tasks.md gates on its own subset of the 358-test suite (see plan.md's Testing
section and inventory.md §F's per-phase gate column). Beyond the automated suite:

1. **Cross-language socket check** (Phase 4+): run a Node `landfall serve` in one terminal,
   a Go `landfall-go hooks stop` in another, from the same directory. It must find and
   correctly query the Node process's socket. Then swap: Go `serve`, Node `hooks stop`.
2. **Real config file diff** (Phase 6): before/after `hooks install` / `hooks uninstall`
   against a real `~/.claude/settings.json` (or a throwaway copy), inspected with `git diff`
   or plain `diff` — confirm only the managed entries changed.
3. **Real realtime check** (Phase 3, already validated once in Phase 0 — see
   `phase0-result.md`): join a real incident, generate an update from a second participant
   (another `landfall serve`, or `landfall note` from a second session), confirm the doorbell
   → staged digest → `Stop`-hook-refusal chain fires end to end.

## Referencing prior research

Don't re-derive what's already answered:

- `inventory.md` — the full source inventory and port plan; the per-command/per-tool/
  per-hook tables there are restated as contracts under `contracts/`, but the *rationale* for
  each decision lives in the inventory, not duplicated here.
- `phase0-result.md` — the realtime spike result. The Socket.IO client library choice is
  settled; don't re-spike it.
- `contracts/*.md` — the exact wire/exit-code/output contracts every phase implements against.
