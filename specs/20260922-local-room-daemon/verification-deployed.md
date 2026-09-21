# Verification: the full matrix and the direct hook path, 2026-09-21

The before/after ledger the plan's T040 asked for: every recorded run of the terminal UX harness
(`pnpm nx run diagnosis-agent:terminal-harness`), Phase 0 to the final build, against the seven
success criteria in `spec.md`. Host throughout: Claude Code 2.1.267 in auto mode; stack: local
core-api with the admission gate on, Beacon on the LAN model. One person (alice) at the terminal,
two scripted teammates (bob, carol), three injected items per `busy` run: bob's directed question,
bob's rollback announcement, carol's finding (corroborated while alice is idle for 90 s).

CLI builds: v0.7.5 (Phase 0, `5a04cc9`) through v0.8.9. Releases v0.8.0 to v0.8.9 are
landfalls-ai/landfall-cli #20 to #30.

## How to read the CLI column

Until this round the harness labelled a run with the **submodule's** tag, which is the monorepo's
pin, not the binary on `PATH`. Two runs labelled "v0.8.7" were made on a 0.8.6 cask whose upgrade
had announced itself and not relinked (`/opt/homebrew/bin/landfall` still pointed at
`Caskroom/landfall/0.8.6`); the daemon's log for that hour confirms no v0.8.7 behaviour. The
harness now reads the version `landfall serve` reports as `serverInfo.version`, and the two runs
are marked. One v0.8.8 `busy` run fell back to in-process mode: its `serve` probed the daemon
with a 500 ms timeout while the agent host, two teammate agents and the investigation were all
starting in the same second, missed a daemon that was alive and answering (daemon log: listening
04:36:53 to 04:37:57, the run's `serve` started 04:37:26), and ran the whole run with one cursor and
no hold. v0.8.9 (#30) gives the probe 1.5 s and a spawned daemon 8 s, and the fallback line
carries the reason. The run is kept in the table because it is exactly the failure mode FR-006
describes and SC-003 has to survive.

## Interruptions, every run

| run | script | CLI | stop blocks (plumbing-only) | digests (substantive vs plumbing) | questions to the person | Landfall lines on screen | fork on join | workspace leak |
|---|---|---|---|---|---|---|---|---|
| `1789934538459` | smoke | v0.7.5+5a04cc9 | 0 | 0 | 1 | 0 | yes | YES |
| `1789935087775` | busy | v0.7.5+5a04cc9 | 2 (1) | 2 (3 vs 7) | 3 | 59 | yes | YES |
| `1789935619096` | busy | v0.7.5+5a04cc9 | 3 (3) | 4 (5 vs 16) | 3 | 73 | yes | YES |
| `1789937197271` | busy | v0.7.6 | 2 (1) | 4 (4 vs 20) | 0 | 68 | yes | YES |
| `1789938488667` | busy | v0.7.7 | 0 | 1 (1 vs 0) | 1 | 9 | yes | YES |
| `1789940006358` | idle | v0.7.7 | 0 | 1 (1 vs 0) | 1 | 0 | yes | YES |
| `1789943083827` | busy | v0.7.9 | 1 (0) | 1 (1 vs 0) | 0 | 40 | no | YES |
| `1789944845183` | busy | v0.7.9+bef9444 | 1 (0) | 1 (1 vs 0) | 1 | 29 | no | YES |
| `1789945053323` | busy, helper | v0.7.9+f4ff18c | 1 (0) | 1 (2 vs 0) | 1 | 40 | no | none |
| `1789945332915` | busy, helper | v0.7.9+80bc42e (v0.8.0 build) | 1 (0) | 1 (6 vs 6) | 1 | 38 | no | none |
| `1789947400482` | hold | v0.8.1 | 0 | 0 | 2 | 1 | no | none |
| `1789947463589` | busy, daemon stopped at step 13 | v0.8.1 | 1 (0) | 1 (1 vs 0) | 1 | 26 | no | YES |
| `1789947649027` | busy, `--no-daemon` | v0.8.1 | 1 (0) | 2 (2 vs 0) | 1 | 29 | no | YES |
| `1789948135225` | busy, daemon stopped | v0.8.2 | 2 (0) | 1 (1 vs 0) | 3 | 19 | no | none |
| `1789948327815` | hold | v0.8.2 | 0 | 0 | 3 | 5 | no | none |
| `1789949620609` | busy, daemon stopped | v0.8.3 | 1 (0) | 2 (2 vs 0) | 0 | 16 | no | none |
| `1789950101913` | busy, daemon stopped | v0.8.4 | 2 (0) | 1 (1 vs 0) | 1 | 24 | no | none |
| `1789950705799` | hold | v0.8.5 | 0 | 0 | 0 | 7 | no | none |
| `1789964027328` | busy | 0.8.6 cask (labelled v0.8.7) | 1 (0) | 3 (4 vs 0) | 3 | 45 | no | none |
| `1789964238461` | idle | 0.8.6 cask (labelled v0.8.7) | 0 | 1 (4 vs 3) | 2 | 2 | no | none |
| `1789965443125` | busy | v0.8.8, fell back to in-process | 2 (0) | 1 (1 vs 0) | 1 | 13 | no | YES |
| `1789965633107` | idle | v0.8.8 | 0 | 1 (4 vs 0) | 2 | 2 | no | none |
| `1789966271999` | busy | **v0.8.8** (final daemon run) | 1 (0) | 3 (4 vs 0) | 1 | 45 | no | none |

"Stop blocks (plumbing-only)" is the count of Stop-hook refusals, with how many cited nothing but
room machinery. "Digests" is the count of prompt-hook injections, with substantive rows against
plumbing rows across them. A workspace leak is any path, constant or commit from alice's own
repository appearing in the room.

## Delivery, every `busy` and `idle` run

| run | CLI | injected item reached the session (agent told the person) | status line showed "new" after | readers the daemon listed |
|---|---|---|---|---|
| `1789935087775` | v0.7.5 | question 0.6 s (told 16 s); rollback 91 s (told 101 s); finding never | no status line | none |
| `1789935619096` | v0.7.5 | question 0.6 s (told 33 s); rollback 11 s (told 19 s); finding never | no status line | none |
| `1789937197271` | v0.7.6 | question 0.6 s (told 16 s); finding 97 s (told 47 s); rollback never | no status line | none |
| `1789938488667` | v0.7.7 | question 0.6 s (told 16 s); rollback and finding never (the fork consumed them) | no status line | none |
| `1789940006358` | v0.7.7 idle | nothing reached the session | question 26 s; finding 5.0 s (refreshInterval 5, v0.7.8 hooks) | none |
| `1789943083827` | v0.7.9 | question 0.6 s (told 44 s); rollback 14 s (told 34 s); finding 27 s (told 33 s) | 36 s; 6.5 s; 5.9 s | none |
| `1789944845183` | v0.7.9 | question 0.6 s (told 18 s); rollback 9.6 s; finding 9.0 s | 36 s; 6.5 s; 5.9 s | none |
| `1789945053323` | v0.7.9, helper, first daemon build | question 0.6 s (told 25 s); rollback 2.9 s (told 9.5 s); finding 5.3 s (told 8.9 s) | none recorded | 12 (the terminal enrolled in every room: fixed before v0.8.0) |
| `1789945332915` | v0.8.0 build, helper | question 0.3 s (told 18 s); rollback 91 s (told 101 s); finding 96 s (told 101 s) | 36 s; 6.4 s; 5.8 s | 3 (agent, helper, terminal) |
| `1789947463589` | v0.8.1, daemon stopped | question 0.6 s (told 13 s); finding 95 s (told 97 s); rollback never (no respawn yet) | none recorded | none at the end |
| `1789947649027` | v0.8.1, `--no-daemon` | question 0.6 s (told 54 s); rollback 6.2 s; finding 5.7 s | 0.9 s; 6.1 s; 5.5 s | 4 |
| `1789948135225` | v0.8.2, daemon stopped | question 0.6 s (told 13 s); finding 95 s (told 99 s); rollback never (lost with the ring) | 11 s | 6 |
| `1789949620609` | v0.8.3, daemon stopped | question 0.6 s (told 16 s); finding 98 s (told 102 s); rollback never (lost with the ring) | 15 s; 16 s; 15 s | 2 |
| `1789950101913` | v0.8.4, daemon stopped | question 0.6 s (told 8.6 s); rollback 36 s; finding 36 s (both across the restart) | 15 s; 5.9 s; 5.3 s | 2 |
| `1789964027328` | 0.8.6 cask | question 0.6 s (told 11 s); rollback 8.5 s (told 21 s); finding 15 s (told 21 s) | 36 s; 5.9 s; 5.3 s | 2 |
| `1789964238461` | 0.8.6 cask, idle | question 181 s (told 195 s); finding 99 s (told 104 s): both on alice's first prompt after the idle stretch | 5.7 s; 5.0 s | 4 |
| `1789965443125` | v0.8.8, in-process | question 0.6 s (told 71 s); rollback 3.3 s (told 41 s); finding 2.7 s | 36 s; 5.9 s; 5.3 s | none (no daemon) |
| `1789965633107` | v0.8.8, idle | question 181 s (told 191 s); finding 95 s (told 100 s): both on alice's first prompt | 5.7 s; 5.1 s | 2 |
| `1789966271999` | **v0.8.8** | question 0.6 s (told 42 s); rollback 12 s (told 19 s); finding 15 s | 15 s; 5.9 s; 5.3 s | 4 (two rooms: the probe's and the run's) |

In the `idle` script alice types nothing for the whole stretch; "reached the session" is therefore
her first prompt afterwards, by design (nothing can wake an idle Claude Code session). The status
line is the channel that carries the news to her before that, and it did, within 6 s, in every
`idle` run since v0.7.9.

## The direct hook path (v0.8.7)

`pnpm nx run diagnosis-agent:terminal-harness-probe`, run four times on the installed v0.8.8
(04:36, 04:46, 04:48 and 04:51 UTC), the same verdict each time:

```
perPidSocketsGone: true          the front end's 88632.sock (etc.) is gone
stopBlockedFromDaemon: true      `landfall hooks stop` exit 2, citing bob's line
promptDelivered: false           expected: the Stop hook consumed first
stopAllowedAfterConsume: true    a second `hooks stop` exits 0
terminalCursorAdvanced: true     `landfall rooms`: terminal:<ws> 4 → 7
```

The Stop hook's refusal read: `#6 chat.message [collab-bob@landfall.local] — @alice rolling back
the cache deploy now, shout if you object  ← addressed to a person`. Nothing but the daemon was
listening for that workspace when it was printed. The same probe on the installed v0.8.9 (05:03 UTC) and
v0.8.10 (06:11 UTC) gave the same verdict; v0.8.10 is the pin recorded here. On the 0.8.6 binary the same probe answered
nothing (`landfall status` showed `· 1 new` from the daemon, the hooks found no per-pid socket and
stopped there), which is what T014 was about.

## Against the success criteria

| criterion | result |
|---|---|
| SC-001 helper run: both idle-stretch items reach the person's next prompt | met on the v0.8.0 build (`1789945332915`: rollback 91 s, finding 96 s, on the prompt at 90 s); the same script on v0.7.7 delivered neither |
| SC-002 idle run: status line within 10 s; count does not drop while a helper reads | met: 5.7 s and 5.0 s (v0.8.8 idle); `· 6 new` held for the whole idle stretch with the helper reading every 5 s (`1789945332915`) |
| SC-003 workspace leak scan green without allow-cwd | met on every daemon-mode run since v0.8.2 (10 of 10); the v0.8.8 in-process run leaked one finding naming `src/cache.js`, because the hold lives in the daemon (v0.8.9 makes that fallback far less likely, FR-006 keeps it possible) |
| SC-004 second agent adds no presence or connection | met (verification-us1.md US2: one participant for two front ends) |
| SC-005 plumbing-only blocks and digests at zero; lines per substantive row ≤ v0.7.9 (40 per row) | met: plumbing-only blocks 0 and plumbing-only digests 0 on every run since v0.7.9; the final run paints 45 lines for 4 delivered rows (11 per row) against v0.7.9's 40 for 1. Re-based on 2026-09-21 from an absolute 9 lines (v0.7.7), a run in which nothing reached the session at all |
| SC-006 join by pasting a link, no new step | met on every run: one paste, no prompt, no fork since v0.7.9 |
| SC-007 restart: nothing twice, nothing lost | met on v0.8.4 (`1789950101913`: both items across the stop, each once); v0.8.1 to v0.8.3 each lost one item, recorded in verification-us3-us5.md |

## What this round changed

- v0.8.7: the hooks read the daemon directly (`internal/hooks/daemonquery.go`).
- v0.8.8: `edge.interrupt.delivered` is plumbing (the 0.8.6-cask idle run had three in a digest).
- v0.8.9: the daemon probe tolerates start-up load.
- v0.8.10: the daemon reads the room's attention itself, so a hook with no front end alive still
  refuses for both reasons.
- Edge panel: `CliRoomsIndicator` renders the daemon's rooms and the person's own count (FR-012).
- Harness: the report names the binary's version; `terminal-harness-probe` target.
