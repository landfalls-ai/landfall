# Investigator terminal harness: what the room costs a person at their own keyboard

**Status:** built 2026-09-20 after a manual calibration run the same day (Phase 0; report
linked from the memory note `investigator-terminal-ux-eval`). Code:
`libs/diagnosis-agent/local-harness/terminal/`.

Landfall's promise to an investigator is that they can keep using their own agent, in
their own terminal, on their own work, and still be current on the incident. The collab
harness proves what crosses between agents. This harness measures the other thing: how
often the room makes a real person stop. It runs one genuinely interactive Claude Code
session (no `-p`, at most `--dangerously-skip-permissions`), joined to a live room by a
pasted link, driven through a realistic afternoon by a scripted typist, and recorded
keystroke by keystroke. The output is an interruption ledger and a video.

## What one run does

1. **Room.** Three cached members of `collab-harness` (alice, bob, carol). A
   `cache-stampede` incident is opened through the LocalStack trigger, bob's and carol's
   scripted `landfall serve` agents join, and Beacon is started on it (`--no-beacon` to
   skip; needs the model configured in `.env`).
2. **Terminal.** A small git repo (`checkout-service`, two source files) is created as
   alice's working directory. Plain `claude` starts in a tmux pane, recorded by asciinema,
   with only the `landfall` MCP server loaded (`--strict-mcp-config`). The folder trust
   dialog is accepted by the typist, as a person would.
3. **Script.** The typist pastes the bare share link, then follows the chosen story
   (`--script`): asks about her own code, writes a test, is asked something by bob in the
   room, answers through her agent, walks away, asks for news, exits. Every keystroke is
   timestamped. Every room injection (bob's chat, carol's agent's finding) is timestamped.
4. **Ledger.** The Claude Code session transcript is parsed per human prompt: tool calls,
   Landfall calls, the prompt hook's digest (substantive vs plumbing rows), Stop-hook
   blocks (and whether they cited plumbing only), whether the turn ended in a question to
   the human, permission prompts seen on screen, and for each injected item how long it
   took to reach the session and to be said to the human. The room is also scanned for
   words that exist only in alice's repo, which would mean her agent shared her code
   unasked.
5. **Video.** `terminal.cast` always; `terminal.mp4` when `agg` and `ffmpeg` are
   installed; with `--browser`, a Playwright recording of the war room and a side-by-side
   composite on one clock.

Every run writes `local-harness/.runs/terminal/<runId>/` with `report.md`, `ledger.json`,
`run.log`, `typist.events.jsonl`, `snaps/` (the pane every five seconds), the workspace,
the agent homes, and the recordings. The Claude Code transcript it scored is referenced by
path (it lives under `~/.claude/projects/`).

## Run it

Prerequisites: `pnpm dev:up`, a core-api on the current checkout (with
`ADMISSION_GATE_ENABLED=true INTEGRATIONS_ALLOW_INSECURE_URL=true` for the gate and the
LocalStack trigger), the Go CLI on `PATH` (or `LANDFALL_BIN`), `claude` on `PATH` and
signed in, and `brew install tmux asciinema agg ffmpeg`.

```bash
# the full afternoon, Claude Code's default permission mode, Beacon investigating
pnpm nx run diagnosis-agent:terminal-harness -- --scenario=cache-stampede --script=busy

# the same story with --dangerously-skip-permissions
pnpm nx run diagnosis-agent:terminal-harness -- --script=busy --permissions=skip

# a person who joins and does nothing for three minutes
pnpm nx run diagnosis-agent:terminal-harness -- --script=idle

# is the harness itself still working (two minutes, no Beacon)
pnpm nx run diagnosis-agent:terminal-harness -- --script=smoke --no-beacon

# with the war-room camera (first time: pnpm exec playwright install chromium)
pnpm nx run diagnosis-agent:terminal-harness -- --script=busy --browser
```

The session runs on whatever Claude Code account is signed in on this machine and costs
real tokens (a `busy` run is roughly six minutes of Sonnet). Runs are serialized through
the same lock the other harnesses use, because Beacon shares the one local model.

## Flags

| flag | default | meaning |
|---|---|---|
| `--scenario=<key>` | `cache-stampede` | simulation scenario that opens the room |
| `--incident=<id>` | | join an existing room instead |
| `--script=busy\|idle\|hold\|smoke` | `busy` | the typist's choreography (`terminal/scripts.ts`); `hold` asks the agent to share something that names the repository, which the daemon must hold |
| `--permissions=auto\|default\|skip` | `auto` | Claude Code permission mode: shipped default, classic prompt-per-tool, or skip |
| `--model=<alias>` | Claude Code's own | passed through as `--model` |
| `--no-beacon` | | do not start Beacon on the room |
| `--browser` | | record the war room too and composite side by side |
| `--no-video` | | keep the cast, skip agg/ffmpeg |
| `--org`, `--users-file` | `collab-harness` | as in the collab harness |
| `--idle-timeout=ms` | 240000 | wait budget for one agent turn |
| `--helper` | | after the join, a scripted agent of the same person in the same workspace calls `get_updates` every 5 s: the stand-in for a helper the person's agent spawned, sharing their room daemon (CLI v0.8.0+) |
| `--kill-daemon-at=N` | | run `landfall daemon stop` right before script step N (0-based) to measure a restart |
| `--no-daemon` | | `LANDFALL_DAEMON=0` for the agent's serve: the per-process fallback, for a before/after against the daemon |
| `--keep-room` | | leave the scenario room open at the end of the run. By default the room is resolved, so the next run is not folded into it by alert dedup |
| `--mod=<dir>` | | load a Claude Code mod for the session (`--plugin-dir`). The example is `external/landfall-cli/plugins/claude-code` at the CLI submodule's pinned tag (v0.10.0 at the current pin). An older tag has an earlier version of that plugin at the same path, so take the path from a v0.10.x checkout or an installed v0.10.x CLI |
| `--snap-ms=N` | 5000 | background pane snapshot interval; the passive-channel timings are only as fine as this |

Environment: `CORE_API_BASE_URL`, `WEB_BASE_URL`, `LANDFALL_BIN`, `CLAUDE_BIN`.

**Which binary ran.** The report's header names the CLI by the version `landfall serve` reports
in its MCP `serverInfo` (one `initialize` round trip, no daemon). It used to name the submodule's
tag, which is the pin, not the binary on `PATH`: on 2026-09-21 two runs labelled "v0.8.7" were
made on a 0.8.6 cask whose upgrade had announced itself and not relinked. After `brew upgrade
landfall`, check `readlink -f "$(command -v landfall)"` before trusting a run.

## The direct-hooks probe (no Claude Code)

```
pnpm nx run diagnosis-agent:terminal-harness-probe
```

Proves that a hook answers from the room daemon alone (CLI v0.8.7+): alice's `serve` joins a
fresh room from a scratch workspace on the machine's own runtime dir, is stopped (its per-pid
socket disappears), bob posts a chat line, and `landfall hooks stop` then
`landfall hooks user-prompt-submit` run from the workspace. With no per-pid socket left, the
block the Stop hook prints can only have come from the daemon, and `landfall rooms` afterwards
shows the terminal reader moved by the consume. About forty seconds; the room is resolved at the
end. The verdict line is machine-readable and the exit code is 1 when any leg fails.

## Reading the ledger

- **Readers (the room daemon's view).** With CLI v0.8.0 or later the ledger lists every reader of
  the room (`landfall rooms --json`): the person's agent, their terminal, any helper, with each
  cursor. With `--helper`, the person's untold count must not drop while the helper reads; that is
  the spec's US1 (`specs/20260922-local-room-daemon/`).

- **Stop-hook blocks, plumbing only.** The agent finished the human's own task and the
  Stop hook refused the conclusion citing events nobody needed to read (Beacon's
  `agent.query` rows, widget builds). Each one is a red line on screen, extra Landfall
  calls, a restated answer, and 10 to 20 seconds. Phase 0 measured 3 of 3 blocks this way.
  The classifier the harness scores against is `terminal/classify.ts`; argue with it there.
- **Digests, plumbing only.** The prompt hook told the model about "updates from other
  investigators" that were all plumbing. Tokens and attention spent for nothing.
- **Reached the session vs told the human.** An injected item can arrive in the model's
  context (hook digest or a tool result) without the agent ever saying so. Both moments
  are recorded. An idle human sees nothing until their next prompt; that is the design's
  known limit, and the status line is its intended remedy.
- **Workspace content that reached the room.** Any hit here means the agent shared the
  investigator's own code into the incident without being asked. Phase 0 saw the
  background investigator do exactly that within 40 seconds of joining.
- **Permission prompts.** Zero in `auto` and `skip`. In `default`, each one is recorded
  as an interruption and the typist accepts the default so the run can continue.

## What it deliberately does not do

- It does not answer the agent's questions. If the agent ends a turn asking the human
  something, the script's next line is typed regardless; the question is the finding.
- It does not vary the agent's wording. The same script against a new CLI or a new Claude
  Code release is the comparison; a different script is a different experiment.
- It does not run the fleet's collaboration plays. Use the collab harness for those.
- Only Claude Code is driven today. The typist and recorder are host-agnostic; a second
  host needs its own idle/trust/permission markers in `terminal/tmux.ts` and its own
  transcript reader.
