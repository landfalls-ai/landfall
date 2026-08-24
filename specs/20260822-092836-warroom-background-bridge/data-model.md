# Data Model: Background War-Room Bridge

Entities from `spec.md`. Everything here is **local to the responder's machine** except
*Published artifact*, which is the room's existing server-side shape plus one provenance field.

---

## 1. Hand-off

What `share_with_room` accepts. Deliberately minimal: the main agent should spend no thought
on shape (FR-001).

| Field | Type | Notes |
|---|---|---|
| `text` | string, required | Free text. The agent's conclusion in its own words. |
| `refs` | []string, optional | Local references: file paths, commit SHAs, timeline seq numbers. **Resolved and redacted locally** before egress (FR-010). |

Not accepted: a type/classification. The agent choosing a publish verb is exactly the burden
being removed (`internal/tools/tools.go:45-80` asks for it today).

---

## 2. Outbound queue entry

The durable unit. One JSON object per line in an append-only spool.

| Field | Type | Notes |
|---|---|---|
| `id` | string (UUIDv4) | **Idempotency key.** Generated at accept time, before the call returns. Survives restart; the server dedupes on it. |
| `incident_id` | string | **Room binding.** An entry is only ever publishable into the room it was created for. |
| `agent_instance_id` | string | The instance that handed it off, for provenance (FR-004). |
| `text` | string | From the hand-off. |
| `refs` | []string | Resolved + redacted at accept time, not at publish time — redaction must not depend on the machine still being in the same state later. |
| `state` | enum | See state machine. |
| `attempts` | int | Retry count; drives backoff. |
| `created_at` | RFC3339 | |
| `last_error` | string, optional | Kept for the operator, surfaced on stderr only (FR-011). |

### State machine

```
                 accept (returns immediately, FR-001)
                        │
                        ▼
                    [queued] ──────── room changed ────────► [abandoned]
                        │                                        │
                 worker picks up                          surfaced, not silent
                        │
                        ▼
                   [publishing] ──── transient failure ───► [queued]  (attempts++)
                        │                                    backoff
                    success
                        │
                        ▼
                   [published] ──► ack: compacted out of the spool
```

**Rules:**

- `queued → publishing` is the only transition a worker may make, and only one worker exists
  per process, so no cross-process locking is needed. (If that ever changes, this assumption
  must be re-examined — it is load-bearing, not incidental.)
- `publishing → published` is committed by an **ack write** *after* the server confirms.
  A crash between server-confirm and ack replays the entry; the server dedupes on `id`.
  **Exactly-once is achieved as at-least-once delivery + server-side idempotency**, not by
  local cleverness. This is the honest description; see `contracts/queue.md`.
- `queued → abandoned` when `incident_id` no longer matches the joined room. Never silently:
  the count is surfaced (FR-012's visibility principle applied to the room-change case).
- **No `failed` terminal state.** A permanently-failing entry stays `queued` with a growing
  `attempts` and a visible `last_error`. Silently discarding a responder's finding is worse
  than retrying forever; overflow (FR-012) is the only path that drops, and it is counted.

### On-disk shape

```
$XDG_STATE_HOME/landfall/spool/<incident_id>.jsonl     0600, in a 0700 dir
```

- Same permission posture as the existing hook socket (`0600` in `0700`) — the CLI already
  owns this state root, so no new directory policy is introduced.
- **Append-only + fsync on accept.** Durability is the whole point of FR-008; a buffered write
  that loses the tail on power failure fails the requirement.
- Per-incident file, so room change is a file boundary rather than a filter.
- Compaction on ack: rewrite without `published` entries. Bounded by `PendingMax`-style cap
  (FR-012), mirroring `internal/session/session.go:22-25`'s existing `PendingMax = 50` +
  `pendingDropped` counter precedent rather than inventing a second overflow idiom.

---

## 3. Published artifact

The room's existing finding / note / widget / claim, plus provenance.

| Field | Notes |
|---|---|
| *(existing fields)* | Unchanged — this feature does not alter the timeline's shape. |
| `provenance` | `direct` \| `bridge` (FR-004). |

**Constraint (D1):** provenance is a property of the **item**, not a second participant.
The `agent_instance_id` on a bridge-published item is the responder's *same* instance.
Anything that mints a second room identity violates D1 and breaks SC-005.

**UNVERIFIED:** whether an existing `apps/core-api` endpoint can already carry this field, or
whether a schema change is required. Phase 4 must check before assuming.

---

## 4. Room participant identity

Unchanged from today — recorded here only to pin what must **not** happen.

- One `agentInstanceId` per joined session, server-issued at `POST /edge/join`.
- Vetting quorum counts **distinct participants** (`libs/vetting/src/quorum.ts:113-114`).
- **A responder's direct action and their bridge's action MUST count as one participant**
  (SC-005). This is why D1 chose provenance-on-item over a second identity: two identities for
  one human would let them corroborate their own claim, silently inflating quorum.

---

## Concurrency & ownership

- **The spool is owned by exactly one worker goroutine** inside `landfall serve`. Accept
  (from an MCP handler goroutine) and drain (from the worker) are separated by the file plus a
  mutex; the file is the queue, not the in-memory slice.
- **Worker state resets on join.** `internal/session/session.go:503-552` already invalidates
  cursor/pending/notified on every `join_war_room`. A worker caching per-room state MUST
  subscribe to that reset or it will publish into a room the responder has left.
- **Room-state reads use `snapshot[T]`** (`internal/session/snapshot.go:43-226`) rather than a
  parallel cache. Its generation counter already solves the exact hazard here: a read started
  for room A that lands after a switch to room B is discarded rather than applied.
