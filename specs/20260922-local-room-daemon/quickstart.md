# Quickstart: verify the local room daemon

Every section ends in a check that can fail. Needs `pnpm dev:up`, a core-api on the current
checkout (`ADMISSION_GATE_ENABLED=true INTEGRATIONS_ALLOW_INSECURE_URL=true pnpm nx serve core-api`),
`claude` signed in, and a CLI build from the feature branch on `PATH` or as `LANDFALL_BIN`.

## 1. One room, two readers, two cursors

```bash
pnpm nx run diagnosis-agent:terminal-harness -- --script=busy --helper --browser
```

`--helper` starts a scripted `landfall serve` in the same workspace that calls `get_updates` every
five seconds, the stand-in for a continuously reading fork. Check in `report.md`:

- **Staleness**: `directed-question` and `carol-finding` both show `reached the session` on the next
  prompt (SC-001). Before this feature, run `terminal-1789938488667` shows `never` for both.
- **Status line**: the untold count never decreases while the helper reads; it drops only after a
  prompt (SC-002).
- **Readers**: the new `Readers` section lists `claude-code:<key>:<pid>`, `agent:<key>:<pid>`
  (the helper) and `terminal:<key>` with distinct cursors.

## 2. One room per machine

```bash
landfall rooms
```

With Claude Code and the helper both joined: one room row, three reader rows, `connection: live`.
Check the server: `GET /o/<slug>/incidents/<id>/edge/presence` lists **one** entry for this
machine's agent label, not one per process (SC-004).

## 3. The working-directory rule

In the harness workspace, from Claude Code: "share with the room that TTL_MS in src/cache.js is 60s".

- The agent's tool result says the share was **held**, in one line.
- `landfall status` shows `· 1 held`; the next prompt's digest carries the hold line once.
- The room timeline has **no** new `edge.finding` (the harness leak scan stays green, SC-003).
- `landfall allow-cwd` releases it; the finding appears; a second identical share is not held.

## 4. Restart without loss

While a room is open with untold items: `landfall daemon stop`, then type anything in Claude Code.

- `serve` respawns the daemon within two seconds (one log line).
- `landfall rooms` shows the same readers with the same cursors.
- The next prompt delivers the untold items exactly once (SC-007). Run the `busy` script with
  `--kill-daemon-at=idle` to make this repeatable.

## 5. Fallback

`LANDFALL_DAEMON=0 landfall serve` (or make `daemon.sock`'s directory unwritable): `serve` logs
`daemon unavailable; running in-process (one cursor per process)` once and behaves as v0.7.9.
Hooks and status still answer from the per-pid socket.

## 6. Passive surfaces

```bash
pnpm nx run diagnosis-agent:terminal-harness -- --script=idle
```

- Status line shows `· 1 new` within ten seconds of bob's message and `· 2 new` after carol's
  finding (SC-002); the count does not move when the helper reads.
- One macOS notification for bob's `@alice` message; none for carol's finding.

## 7. Before and after

Run `--script=busy` on the v0.7.9 cask and on the feature build; the ledgers' interruption totals
must be equal or lower (SC-005) and the staleness table must move from `never` to `next prompt`.
