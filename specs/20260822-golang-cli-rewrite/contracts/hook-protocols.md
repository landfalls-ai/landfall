# Contract: Hook event handlers

Source: inventory.md §3. Every hook reads one bounded stdin read (250ms deadline, 1MB cap,
empty string for a TTY/no stream) performed once by the entrypoint and passed in — no handler
performs its own independent read.

## Registered events

| id | Hosts | Matcher | Purpose |
|---|---|---|---|
| `stop` | claude-code, codex, cursor | none | Refuse a conclusion while unconsumed room context or a blocker exists |
| `file-changed` | claude-code only | literal filename `room_events` | Wake on the doorbell, stage a digest |
| `user-prompt-submit` | claude-code only | none possible | Deliver the staged digest as `additionalContext` |
| `pre-tool-use` | claude-code, codex | `Bash` | Match a command against the prod policy allow-list, confirm, declare intent |

## Output protocols (two, selected per host)

**EXIT2** (Claude Code, Codex, any unknown `--host`): exit 2 with the message on stderr to
block; stdout stays empty on the allow path — nothing is written at all.

**CURSOR_JSON** (Cursor): exit 0 **always**. Exactly one JSON object on stdout — block is
`{"followup_message": "…"}`, allow is `{}`. Cursor's `stop` is a notification hook and cannot
refuse; `followup_message` is resubmitted as the next user message.

## `stop`

Order: **peek → block → consume**, so a crash between reporting and consuming leaves events
queued (never silently dropped). Two independent termination guards: the host's own
stop-loop-active signal, and consume-after-block (never consume without having reported).
`isConcludedTurn()` treats an aborted/errored turn as "did not conclude" — never nags, never
consumes, on an interrupted turn.

Blockers union across every socket in the workspace (over-reporting a sibling window is
recoverable; under-reporting is the bug). Dedupe key is `(incidentId, seq)`, not `seq` alone —
two `serve` processes in one checkout can be in different incidents with colliding seqs.
Output caps at 12 digest lines, trimmed oldest-first to fit `HOOK_OUTPUT_MAX = 10000` bytes,
keeping the "+N earlier, call get_updates with sinceSeq=N" pointer truthful as it trims.

## `file-changed`

Exit 0, stderr only, **consumes nothing** (Claude Code discards this event's output).
Stages the digest, prints one nudge line, clears the doorbell only after a successful stage.

## `user-prompt-submit`

Exit 0 always. Emits
`{hookSpecificOutput: {hookEventName: "UserPromptSubmit", additionalContext}}` on stdout.

Delivery rule (`chooseDelivery`) — **the two sources are unioned per session, never ranked**:
a session that answered its own socket peek speaks for itself (including "nothing owed",
which retires its staged entry); a session that did not answer is spoken for by its staged
entry. Ranking either way silently drops or duplicates events — this rule has a three-round
bug history in the current source; do not "simplify" it during the port.

## `pre-tool-use`

Exit 0 always — this hook observes, it does not gate (a non-zero exit here would block the
tool call). Gate order is the privacy design: is-it-a-shell-command check (returns immediately
for any non-shell tool — no policy read, no terminal, no network) → load policy → match
command → resolve target *before* prompting (so an unsendable intent never interrupts anyone)
→ confirm on tty → send intent.

**Invariant**: nothing derived from the command line is ever put in the outbound payload. A
rule's category/entity-hints are literals the engineer wrote; the command line is only ever
an input to a boolean decision.
