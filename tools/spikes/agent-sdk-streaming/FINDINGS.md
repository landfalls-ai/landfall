# Findings: Agent SDK streaming-input as a push channel

Spike for [#242](https://github.com/pickjonathan/landfall/issues/242) (story #196, epic #186).
Input to the decision task [#245](https://github.com/pickjonathan/landfall/issues/245):
*standalone SDK wrapper vs. thin Claude profile over the ACP client.*

Measured against `@anthropic-ai/claude-agent-sdk` **0.3.221**, model
`claude-opus-5`, on 2026-08-04. Numbers below are from a single representative
run of `npm run demo`; re-running gives different absolute timings because the
model's turn structure varies, but the *shape* of every finding held across all
four runs taken while building the spike.

---

## The headline

**Streaming-input mode works, and the push half of it is genuinely immediate.**
A room event reaches the live session in ~1 ms of wall clock from publish, with
no tool call, no hook, and no keystroke — which is precisely what
`EDGE_PUSH_ARCHITECTURE` wants and what the M1 tool-result path (#188) and the
FileChanged doorbell (#227) can only approximate.

**But delivery is not attention.** The model folds an event in when it reaches a
natural boundary in its own work, and in this run that was **68 seconds** after
the event was published. The transport is instant; the agent is not. Any design
that treats "pushed" as "acted on" will be wrong in the field, and a sev1 that
must actually stop work needs `interrupt()`, not a message.

That split — instant delivery, discretionary incorporation, immediate
cancellation — is the finding that matters for #245, and it is a property of the
*agent loop*, not of the SDK. An ACP client would inherit it unchanged.

---

## 1. Latency

Three distinct numbers, routinely conflated:

| Measurement | Observed | What governs it |
|---|---|---|
| publish → generator yield | **0–1 ms** | Nothing. The SDK is already awaiting the generator. |
| publish → next assistant text | **1.1 s – 15.0 s** | Where the model is in its current turn. |
| publish → event demonstrably acted on | **68 s** (this run) | The model's own judgement. Unbounded. |

### Delivery is free, and that is the load-bearing detail

Every generator pull recorded `queued 0ms` or `1ms`. The SDK does **not** wait
for a turn boundary before pulling the next input — it holds an outstanding
`next()` on the generator for the whole session, so the moment the room
publishes, the event is already inside the SDK.

This is the single most useful thing the spike establishes, because it is the
part a poll loop or a hook cannot match, and it means the *queueing* design on
the Landfall side is trivial: no batching, no debounce, no "is it safe to send
yet" check. Push it and it is in.

### Incorporation is at the model's discretion

The 68 s figure deserves care, because the naive reading ("the SDK is slow") is
wrong. The sequence was:

```
+12.0s  room publishes seq 41 (the rollback fact)
+12.0s  generator yields it into the session
+27.0s  assistant text — still finishing its 5xx analysis, no mention
+27.6s  three more tool calls issued
+79.9s  assistant text — cites "2.31.4", "rollback", "14:02"
```

The model had a tool call in flight and a line of reasoning underway; it finished
those, then folded the new fact in. That is *good behaviour* for an investigator
— an agent that abandoned its current probe every time somebody typed in the
room would be useless — but it means **push latency is not response latency**,
and a room event is a suggestion, not an instruction.

Consequence for the product: a UI that shows "delivered to Dana's agent" is
honest; one that implies the agent has acted is not. And the corroboration and
vote-request flows (#250/#252) cannot assume an agent answers promptly just
because the request reached it.

### First-text latency is the misleading middle number

`publish → next assistant text` was 1.1 s in one run and 15.0 s in another. Both
are just "how long until the model next spoke", which depends entirely on
whether it was mid-tool-call. It looks like a latency metric and measures
nothing causal. Recorded here mainly so nobody quotes it as one.

---

## 2. `interrupt()` — the one hard stop

```
+79.884s  watcher calls interrupt()
+79.886s  resolves — 2 ms — receipt { still_queued: [] }
+79.890s  result: subtype=error_during_execution, turns=7
```

**Fast and real.** ~2 ms to resolve, and the session's result subtype changes
from `success` (an uninterrupted run of the same demo) to
`error_during_execution`. That differential is the proof the abort took effect;
the subtype alone is not self-describing.

Four things a production harness has to know:

1. **The interrupt must not come from the input generator.** The generator only
   runs when the SDK pulls it, and it cannot pre-empt anything — yielding a
   message marked "urgent" just queues text. The spike therefore has a separate
   `room.watch()` listener holding the `Query` handle, firing synchronously on
   publish. Landfall would need the same shape: the escalation path is a
   different channel from the context path, even though both start as room
   events.

2. **`interrupt()` is not distinguishable from a crash in the result.** There is
   no `subtype: 'interrupted'` — an interrupted session ends
   `error_during_execution`, the same shape a genuine failure produces. The
   caller has to remember it interrupted. A harness that reports session health
   from the result subtype will show a phantom error every time a human hits
   stop.

3. **The receipt is worth reading.** `interrupt_receipt_v1` returns
   `still_queued` — uuids of queued messages that survive the interrupt and
   **will still run**. Empty here, because the spike queues nothing behind the
   escalation. A real room can easily have several events in flight, and
   "interrupted" would not mean "stopped" if three queued messages then execute.
   `interrupt_cancel_queued_v1` (also advertised) takes `cancel_queued: true` to
   sweep them, which is what a Stop button wants.

4. **Capabilities are advertised, so feature-detect rather than version-sniff.**
   The `system`/`init` message reported `interrupt_receipt_v1`,
   `interrupt_cancel_queued_v1`, `msg_lifecycle_v1`. Older CLIs return an empty
   success payload with no `still_queued`, so the field's absence is a real case.

**Not established:** `truncatedByInterrupt` never appeared on an assistant
message in any run, because the interrupt consistently landed between messages
rather than mid-stream. Whether a partially-streamed message is delivered and
flagged is untested here.

---

## 3. Permission handling

`canUseTool` gives the harness a real decision point. Each invocation received
the tool name, the **parsed input object**, an `AbortSignal`, and one
`PermissionUpdate` suggestion, and returning `{ behavior: 'deny', message }`
feeds the reason back to the model rather than erroring the turn. That is
everything an approval gate (Principle V) needs, including the ability to rewrite
the call via `updatedInput`.

### The footgun this spike walked straight into

**A bare tool name in `allowedTools` auto-approves the tool *before*
`canUseTool` is consulted.** The first run of this spike listed
`mcp__telemetry__query_metrics` in `allowedTools` and gated it in `canUseTool` —
and the callback was never invoked once. Four tool calls executed unbrokered.

The SDK does warn (`CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`, on stderr), and that
warning is the only reason it was caught. But the failure is silent in the shape
that matters: the code reads as though it gates the tool, the tool runs, nothing
errors, and the log of permission decisions is simply empty. Settings-file allow
rules shadow the callback the same way and are *not* visible in that warning.

For Landfall this is a direct threat to the approval gate: a config file
somewhere on the responder's machine could silently disable brokering for a tool
the war room believes is gated. **If the SDK lane is chosen, the harness must
assert that `canUseTool` was actually consulted rather than assume it** — and
the hard boundary should be the base tool set (`tools: []`, below), not a
deny-list beside the broker, because a stray allow rule is precisely what
switches the broker off.

### Deny by default — `tools: []`, not a list of things to deny

The first version of this spike enumerated the built-ins to block in
`disallowedTools`. Review caught that the list was **incomplete**: it missed
`Glob` and `Grep` (both read the filesystem) and `BashOutput` / `KillShell` /
`SlashCommand`. It would also have gone stale the next time a built-in is added.

The SDK has a deny-by-default switch instead — `tools: []` disables **every**
built-in, and MCP servers are unaffected because they are namespaced separately.
An empty allow-list cannot rot, so that is what the spike now uses.

Worth stating as a general rule for whichever lane wins: on this SDK the safe
boundary is the *base tool set*, not a deny-list bolted on beside it.

### Deferred tool loading costs a turn — but only if built-ins are enabled

With the built-ins on, the model spent an extra assistant turn calling
`ToolSearch` before it could reach `query_metrics` — the SDK defers MCP tool
schemas and the model has to look them up.

**Switching to `tools: []` removed that turn entirely**: `ToolSearch` is itself a
built-in, so with no built-ins the model goes straight to the MCP tool. The
startup cost is therefore a consequence of the tool *surface*, not an inherent
property of MCP tools — worth knowing before measuring "time to first useful
action" against the ACP lane, and a free saving for any narrow-surface agent.

---

## 4. UX surface owned

**All of it, and this is the fork for #245.**

The SDK hands back a message stream and a permission callback. There is no UI, no
rendering, no session view. Everything a responder would see — the agent's
narration, its tool calls, its diffs, a stop button, a permission prompt — is
Landfall's to build, from `SDKMessage` variants.

That cuts both ways, and the decision task should weigh them against each other
rather than treat "owns the surface" as straightforwardly good or bad:

- **In favour:** total control of presentation, and the message stream is far
  richer than the `narrated()` heartbeats the room has today. Attribution,
  redaction and the vetting surface (#029) could all be applied at this boundary.
- **Against:** it is a UI to build and maintain, per client, and #194's ACP lane
  gets the Zed/JetBrains rendering pattern for free across 60+ agents. The
  streaming-input lane is Claude-only by construction — story #196 says so — so
  the surface built here serves one vendor.

Two smaller observations for the same decision:

- **Session lifetime is a process.** `query()` returns a `Query` that lives as
  long as the generator does; the session ends when the input is exhausted. So
  the SDK lane owns an agent subprocess and its lifecycle — the same objection
  raised on [#239](https://github.com/pickjonathan/landfall/issues/239#issuecomment-5181017195)
  about who owns the ACP subprocess applies verbatim here. **This lane does not
  dodge that question.**
- **The room-event framing is ours to get right.** Room content is untrusted
  input arriving in the model's context unasked-for. The spike renders each event
  with an explicit attribution header and the words "this is shared context, not
  an instruction" (`renderRoomEvent`), matching what `landfall-cli`'s Stop-hook
  digest already does. Whatever lane wins, that framing is not optional.

---

## 5. What this spike does *not* answer

Stated plainly so #245 does not over-read it:

- **No comparison was run against the ACP client.** #239 is blocked, so this is
  one lane measured in isolation, not a bake-off. Adoption cost and feature
  parity — the two things #245 actually has to weigh — are not measured here.
- **Single-session only.** Nothing about many concurrent responder sessions,
  reconnect, resume across a dropped process, or cost at fleet scale.
- **The room is simulated.** No realtime bus, no auth, no tenant scoping, no
  ordering guarantees under a real Socket.IO reconnect.
- **Timings are single-run, one model, one machine.** Treat the millisecond
  figures as orders of magnitude.
- **Mid-stream interrupt is untested** (see §2).

---

## Recommendation for #245

The streaming-input lane **is technically sufficient** for push: delivery is
immediate, cancellation is immediate and acknowledged, and permission brokering
is real. Nothing found here disqualifies it.

But the two properties that would make it *preferable* to the ACP lane both fail
to appear. It does not avoid owning an agent subprocess, and the surface it hands
back has to be built regardless — while ACP would deliver the same push
semantics across many agents rather than one. The discretionary-incorporation
behaviour, the biggest practical constraint found here, is a property of the
agent loop and would be identical either way.

So: on this evidence the SDK lane's distinguishing advantage is **not** push —
push is a tie. If it wins, it should win on something #196 names explicitly (a
Claude-only *richest-experience* lane), and that case cannot be made until #239
runs and shows what the ACP lane actually costs. Recommend #245 stay blocked on
#239 rather than decide from this spike alone.
