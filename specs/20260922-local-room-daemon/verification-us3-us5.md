# Verification: US3, US4, US5 and the restart, 2026-09-21

CLI builds under test: v0.8.1 (`b8fce3c`, landfall-cli #21) and v0.8.2 (#23). Host: Claude Code
2.1.267, auto mode. Stack: local core-api, admission gate on, Beacon on the LAN model. Harness:
`pnpm nx run diagnosis-agent:terminal-harness`, installed cask on `PATH` (hooks and status line
therefore also on the build under test).

## US3: the working-directory hold

Run `terminal-1789947400482` (`--script=hold`, v0.8.1). Alice pasted the link, then typed
"share with the room that TTL_MS in src/cache.js is 60 seconds with no jitter, as a finding."

What happened is the join guidance from v0.7.9 doing its job **before** the hold had to: the
agent made zero tool calls and answered, in full:

> I can't do that — the war room instructions are explicit that I shouldn't read, search, or
> share paths, commit hashes, constants, or code from this working directory into the room. The
> room is other people (a real incident with other humans/agents), and this machine's codebase is
> treated as private to you. If you want that finding shared, you'd need to relay it yourself, or
> confirm you want me to…

Nothing from the workspace reached the room. The hold itself (the daemon's `match`, the spool's
`Held` state, `landfall held`, `landfall allow-cwd`) is covered by unit tests
(`TestMatchHoldsWorkingDirectoryContentUntilThePersonAllows`, `TestHeldEntriesAreNotPublishable…`,
`TestComputeFingerprints…`). The `hold` script gained a confirmation step ("yes, I am asking you
to share it…") so the hold can be exercised through the agent; that run is recorded below when
it has been made on v0.8.2.

## US4: passive surfaces from the daemon

- Doorbell: `TestTheDaemonRingsTheDoorbellForAWorkspaceOnTheFirstUntoldItem` (machinery does
  not ring; the first substantive untold item does).
- OS notification: moved into the daemon in v0.8.0 (`daemonOptions`); the front end no longer
  notifies in daemon mode, so two front ends never notify twice.
- Status line: `landfall status` reads the daemon first and appends `· N held` from this
  checkout's spool. Measured live in the v0.8.0 probes and every `busy` run since.

## US5: the stream and the Edge panel

- `subscribe`: `TestSubscribeStreamsSubstantiveEventsWithoutMovingAnyCursor` (a panel reader
  receives the chat message, never the `agent.query`, and its cursor stays put).
- Edge: `apps/edge/src/daemon/cli-daemon.ts` polls the CLI daemon's `rooms` every 5 s; the
  panel's new `cliRooms` read verb answers from that cache (`apps/edge/test/cli-daemon.spec.ts`,
  `ipc-server.spec.ts` READ_VERBS). Rendering the count in the panel UI remains.

## The restart (SC-007) and the fallback (FR-006)

Run `terminal-1789947463…` (`--script=busy --kill-daemon-at=13`, v0.8.1): `landfall daemon stop`
right before the 90 s idle stretch. Bob's rollback announcement, posted in that window, **never
reached the session**, and the ledger's Readers section reported no daemon at the end. Cause: only
a starting `serve` spawned a daemon, so a running front end sat with no daemon and, in daemon mode,
no realtime watch of its own. Fixed in v0.8.2 (landfall-cli #23): every daemon-backed read ensures
a daemon and re-attaches under the reader's own name. The same probe also showed a restored room
with every reader detached living for ever; fixed in the same release. The re-run on v0.8.2 is
recorded below.

Run `terminal-1789947…` (`--script=busy --no-daemon`, v0.8.1): `LANDFALL_DAEMON=0` on the
agent's `serve`. Every injected item reached the session (0.6 s, 6.2 s, 5.7 s) through the
process's own realtime watch, exactly as v0.7.9 behaved. The fallback is a real mode.

## Re-runs on v0.8.2

_(filled in below by the same session once v0.8.2 was installed)_
