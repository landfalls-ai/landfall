# Verification: US1 and US2 (Phase 0 to 2), 2026-09-21

CLI build under test: `landfalls-ai/landfall-cli` `local-room-daemon` at `80bc42e` (released as
v0.8.0, `5aba406`). Host: Claude Code 2.1.267, auto mode. Stack: local core-api with the admission
gate on, Beacon on the LAN model. Harness: `pnpm nx run diagnosis-agent:terminal-harness`.

## US1: what one reader reads is not marked seen for another

Run `terminal-1789945332915` (`--script=busy --helper --browser`): alice's Claude Code joins by
pasting the link; a scripted helper of alice's, in the same workspace, calls `get_updates` every
5 s from the moment her agent joined; bob asks alice a direct question, then announces a rollback;
carol's finding is corroborated by bob while alice is idle for 90 s.

| item | reached alice's session | how | status line showed "new" |
|---|---|---|---|
| bob's directed question | 0.3 s | tool-result delta, her own reader | 36 s later (first status paint after the event) |
| bob's rollback announcement | 91 s | prompt hook, on her next prompt after the idle stretch | 6.4 s |
| carol's corroborated finding | 96 s | same prompt | 5.8 s |

Readers at the end of the run (`landfall rooms`): `alice-helper:e5f7…:7065` cursor 37,
`claude-code:e5f7…:6957` cursor 36, `terminal:e5f7…` cursor 31. Three readers, three cursors. The
status line held `· 6 new` for the whole idle stretch while the helper read every five seconds and
cleared only when alice's own prompt hook delivered (SC-002). Nothing from the workspace reached
the room (SC-003 for this run). Interruptions: one Stop-hook block citing real items, one digest
with six substantive and zero plumbing rows, no permission prompts.

Before (run `terminal-1789938488667`, v0.7.7, a fork reading with the shared cursor): the
rollback and the finding never reached alice's session and her "anything new in the room?" was
answered "No new shared context since seq 52".

The first `--helper` run (`terminal-1789945053323`) exposed three defects fixed in `80bc42e`
before this one: `peek` enrolling the terminal reader into every open room, an idle exit
persisting rooms nobody read (the next daemon rejoined them), and two proxy sockets citing the
same line twice in the Stop hook.

## US2: one room per machine

Live probe (scratch dir, two `landfall serve` front ends with two links to one incident):

- `landfall rooms` listed one room with two agent readers and two terminal readers; the server's
  presence endpoint listed **one** participant for the machine (SC-004).
- `landfall status` from the workspace showed `· 1 new` after a chat message through both the
  daemon socket (new binary) and the per-pid protocol-1 socket (installed v0.7.9 binary).
- Killing both front ends: readers shown detached; the daemon left the room and exited 60 s
  later; `state.json` held the room, its token and every reader's cursor (mode 0600).

Not yet verified live: a daemon restart mid-run with readers attached (SC-007; the unit test
covers the restore path, the harness `--kill-daemon-at` flag is ready), and `LANDFALL_DAEMON=0`
fallback through the harness (unit-tested via the spawn guard; the probe used the daemon path).

## Interruption totals, same `busy` script

| build | Stop blocks (plumbing only) | digests substantive vs plumbing | Landfall lines on screen | fork spawned |
|---|---|---|---|---|
| v0.7.6 | 3 (3) | 5 vs 16 | 73 | yes |
| v0.7.7 | 0 | 1 vs 0 | 9 | yes |
| v0.7.9 | 1 (0) | 1 vs 0 | 40 | no |
| v0.8.0 (daemon) | 1 (0) | 1 vs 0 | 29 | no |
| v0.8.0 with helper | 1 (0) | 6 vs 0 | 38 | no |
