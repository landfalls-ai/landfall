# Contract: the background worker

Lives **inside `landfall serve`** — no daemon, no PID file, no start/stop command. This
preserves the decided no-network-listener property (`EDGE_AGENT_INTEGRATION.md` §6.1.1) and is
`research.md` R2, re-verified as still correct in Go.

---

## Lifecycle

Mirrors `liveSession` (`internal/cli/serve.go:118-175`) exactly, and for the same reason:
`join_war_room` can re-target the session mid-process, arriving on an MCP handler goroutine
while shutdown may be running on another.

```go
type Worker struct {
    ui   *UI            // stderr only — FR-011
    spool *spool.Spool

    mu     sync.Mutex
    cancel context.CancelFunc
}

func (w *Worker) start(ctx context.Context, sess *session.Session, cl session.EdgeClient, cfg client.Config)
func (w *Worker) stop()   // idempotent; called by shutdown AND by the next join
```

**Rules:**

- `start` MUST `stop()` first — same guard as `liveSession.start`'s `l.stop()` at `serve.go:131`.
- On join re-target, per-room state resets. Not optional: `internal/session/session.go:503-552`
  already invalidates cursor/pending/notified on every join, so a worker caching room state
  will publish into a room the responder has left if it does not reset with it.
- **stderr only** (FR-011) — `serve`'s stdout is the MCP wire (`internal/cli/serve.go:16-21`
  sets `ui.Out = io.Discard`). A worker with progress output is one careless `fmt.Println` away
  from corrupting the JSON-RPC stream.

## What the worker is FOR (D8)

**It is a consumer that keeps the queue drained, not a wall that stops it draining.**

That distinction is the whole feature after the §4.5 review. The rejected design blocked the
delivery channels; blocking them stops `session.pending` from draining, and the prompt/Stop tiers
then fire instead (`internal/hooks/userpromptsubmit.go:25-30`). The worker must therefore be
*more* eager than the old design, not less.

Per-item disposition, using the classification the server already computes
(`libs/context-frame/src/delta.ts:76-83`):

| Class | Who handles it |
|---|---|
| `routine` | Already dropped server-side (`delta.ts:104-111`). Nothing to do. |
| `substantive` | **The worker.** Absorb it: publish, vet, answer divergence on the responder's behalf. It must not sit in the queue waiting for `flushPending` to render it to the agent. |
| `addressed` | **The main agent**, in band, as today. A vote awaited on the responder's own claim or a flag on their context is exactly what they need to see. Suppressing it is a defect. |

**FR-002c — drain while idle.** The worker MUST keep consuming even when the main agent makes no
tool calls. If it only works when the agent is active, an idle session's queue fills and the
prompt-submit and `Stop` tiers silently become the delivery path, which is the failure mode this
whole redesign exists to avoid.

## Inbound feed (FR-005)

**Primary: the live push watch.** Available since v0.6.2 —
`internal/cli/realtime_watcher.go` wires `internal/realtime` into the `liveWatcher` seam,
defaulted at `internal/cli/serve.go:256-258`. The worker consumes the same events the session
already enqueues; it does not open a second socket.

**Fallback: poll.** Push is best-effort **by design** — a socket that cannot come up logs one
stderr line and changes nothing else. So the worker MUST also poll `GetContextDelta` on its own
schedule, and the main agent MUST NOT be able to tell which path is active.

**Not negotiable:** the worker must work with the watcher disabled. `noopWatcher` still exists
precisely as the explicit pull-only mode, and a test should run the worker against it.

## The local mirror (D9)

The worker maintains a **durable local materialization** of the incident: timeline, findings
ranked by the server's own confidence/quorum data, and the current context frame. The worker
pushes into it as activity arrives; the coding agent reads from it.

This is not additional work bolted onto D8 — it is what "absorbing the `substantive` tier"
concretely means. The worker has to consume those items anyway; the mirror is where they land.

**Two properties it must have, for two different reasons:**

1. **Durable across restart** — because restart reconciliation depends on it (below). A mirror
   that is rebuilt from scratch on every start cannot answer "did my entry land before the
   crash?"
2. **Ranked, not reasoned** — sort on the server's existing confidence/quorum data. **No model.**
   There is none anywhere in the CLI (verified repo-wide) and D5 keeps it that way; local
   inference would be a separate decision.

### Restart reconciliation (this is what unblocks SC-004)

For every spool entry still in `publishing` at startup:

```
look up the mirror for an event authored by this agentInstanceId, after the crash point,
matching this entry
  ├─ found     → the publish landed before the crash. Ack. No duplicate.
  └─ not found → republish.
```

Exact if the entry id rides a payload passthrough field; heuristic on
`agentInstanceId` + text + time window otherwise (`libs/edge-consolidation/src/events.ts:19-30`
shows what payloads currently carry — no client id today).

**Do not describe this as server-side idempotency.** It is at-least-once delivery plus local
reconciliation, and the distinction matters if anyone later changes the mirror's durability.

## Room-state reads

Use `snapshot[T]` (`internal/session/snapshot.go:43-226`), not a parallel cache.

Its generation counter already solves this feature's exact hazard: a read started for room A
that lands after a switch to room B is **discarded rather than applied**. Rebuilding that
correctly beside it would be duplicated subtlety with a second chance to get it wrong.

## Publishing

1. Take the oldest `queued` entry for the joined incident.
2. Classify (D5 — deterministic, model-free; **MUST NOT emit `action`**, D2; ambiguous → `note`).
3. Publish via the existing tool path, so the room sees normal narration.
4. Attach provenance `bridge` (FR-004) under the **same** participant identity (D1).
5. `Ack` on server confirm; `Fail` + backoff otherwise.

**Backoff:** exponential with a cap, and **no terminal failure state** — a permanently-failing
entry keeps retrying with a visible `last_error` rather than being discarded. Dropping a
responder's finding silently is the worst available outcome; overflow (FR-012) is the only
path that drops, and it counts what it dropped.

## Vetting & divergence (FR-006)

The worker participates for content **it** published: `stage_claim`, `corroborate_claim`,
`contest_claim`, `flag_context`, and answering divergence nudges — none of it routed through
the main agent.

**D1 constraint, restated because it is easy to violate here:** the worker votes as the
responder's *same* participant identity. It must never be possible for the worker and the main
agent to both count toward one quorum
(`libs/vetting/src/quorum.ts:113-114` counts distinct participants). **SC-005 must be a test**,
not a review comment.

## Activity lane

The worker owns the *descriptive* activity lane (narrating hand-offs and its own publishes).
Bare liveness is already handled by the existing 15s `beat()`
(`internal/cli/serve.go:180-193`), so presence does not go dark when the main agent stops
narrating — this refines `research.md` R9, which feared it would.
