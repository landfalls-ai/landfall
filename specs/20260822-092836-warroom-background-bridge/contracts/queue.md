# Contract: the durable outbound queue (spool)

Satisfies FR-008 (durable, no loss, no duplicate) and FR-012 (visible overflow).

`research-go-regrounding.md` confirmed **nothing like this exists today** — no spool, no queue,
no idempotency keys anywhere in the Go tree, and the doorbell explicitly documents that it is
*not* a spool. This is new code.

---

## Interface

```go
package spool

// Accept durably records a hand-off and returns its idempotency key.
// MUST fsync before returning: FR-008 is meaningless if a power cut loses the tail.
// MUST NOT perform network I/O — it is on share_with_room's calling path (FR-001).
func (s *Spool) Accept(incidentID, text string, refs []string) (id string, dropped int, err error)

// Next returns the oldest queued entry for this incident, or nil.
func (s *Spool) Next(incidentID string) *Entry

// Ack marks an entry published and schedules compaction.
func (s *Spool) Ack(id string) error

// Fail records a transient failure and bumps attempts for backoff.
func (s *Spool) Fail(id string, err error) error

// Abandon marks entries for a room the responder has left.
// Returns the count so it can be surfaced, never silent.
func (s *Spool) Abandon(incidentID string) (n int, err error)
```

---

## Durability

| Property | How |
|---|---|
| Survives process crash | Append-only JSONL + `fsync` on every `Accept`. |
| Survives power loss | Same. A partially-written trailing line is discarded on read — a torn line is by definition not an accepted entry. |
| No loss on room change | Entries are per-incident files; leaving a room `Abandon`s rather than deletes, and the count is surfaced. |

## Exactly-once — VERIFIED BLOCKED, needs a server change first

**This is at-least-once delivery plus server-side idempotency.** There is no local mechanism
that can make a network publish exactly-once, and claiming otherwise would be false.

- Every entry carries a UUIDv4 `id`, generated at accept time.
- The publish call sends that `id`; the server dedupes on it.
- A crash between server-confirm and local ack **replays** the entry. The duplicate is absorbed
  server-side, not prevented client-side.

### 🔴 The server does not support this today (verified 2026-08-24)

This was flagged UNVERIFIED, then checked. **The assumption is false.**

`apps/core-api/src/edge/edge.service.ts:12-15` — the service generates **a fresh idempotency key
per operation**, which the driver reuses only across *its own internal* retries.
`edge.service.ts:369-377` is explicit that this is safe precisely because
*"there is no outer retry here that would need the SAME key reused across attempts."*
And `POST .../contributions` (`edge.controller.ts:52-56`) destructures
`{ agentInstanceId, kind, ...rest }` — **no client-supplied key is accepted at all.**

The bridge worker **is** that outer retry. As designed, a crash mid-publish yields a duplicate
item in the room, and **SC-004 fails**.

### Required resolution (decide before implementing)

- **(a) RECOMMENDED — accept a client idempotency key on the edge write endpoints.** A
  monorepo-side prerequisite that must land **before** the CLI work, inverting the usual two-PR
  order. Only option that makes the promise true.
- **(b)** Weaken SC-004 to "no hand-off lost; duplicates possible on crash-during-publish", and
  say so plainly in the spec and the room UI.
- **(c)** Narrow the ack window by reconciling against the timeline on restart. Reduces but does
  **not** eliminate duplicates — must not then be described as exactly-once.

Until this is resolved, **SC-004 is not achievable** and the queue contract's exactly-once claim
is aspirational, not implemented.

## Overflow (FR-012)

- Bounded, mirroring the existing `PendingMax = 50` + `pendingDropped` idiom
  (`internal/session/session.go:22-25, :198-205`) rather than inventing a second overflow style.
- On full: drop the **oldest** queued entry, increment a counter, and surface the count on the
  next `share_with_room` return and on stderr.
- **Never silent.** A responder must never believe a finding reached the room when it did not.

## Crash recovery

On `serve` start, for the joined incident:

1. Read the spool file, discarding a torn trailing line.
2. Entries in `publishing` → reset to `queued` (the process that owned them is gone).
3. Entries in `published` but not yet compacted → compact out.
4. Resume draining.

**Test obligation (SC-004):** induce a real restart mid-queue — start `serve`, accept N
hand-offs, `SIGKILL` (not a graceful stop, which would prove nothing about durability), restart,
assert all N publish exactly once. Do this against a stub publish endpoint that records `id`s,
so duplicates are detectable rather than assumed absent.
