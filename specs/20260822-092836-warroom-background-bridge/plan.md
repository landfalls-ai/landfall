# Implementation Plan: Background War-Room Bridge

**Branch**: `20260822-092836-warroom-background-bridge` · **Date**: 2026-08-24
**Spec**: `spec.md` (D1-D7 settled — do not re-litigate)
**Mechanism reference**: `research-go-regrounding.md` — **authoritative**. `research.md` and
`pre-spec-research.md` are background only; all ~69 of their `.mjs` citations are dead.

---

## Technical Context

| | |
|---|---|
| **Language** | Go 1.24 (`external/landfall-cli`), TypeScript/NestJS (monorepo share) |
| **Primary deps** | Existing only — Cobra, Viper, `zishang520/socket.io-client-go`. **No new runtime dep is proposed.** |
| **Storage** | New: a durable on-disk outbound queue. **NOT under `$XDG_RUNTIME_DIR`** — that is where the hook socket lives (`internal/hooks/socket.go:151-162`) and it is tmpfs on Linux, **wiped on reboot**, which would build FR-008's exact failure mode. `$XDG_STATE_HOME` is **not read anywhere in this codebase** (verified: zero matches), so it cannot be described as "the existing state dir" either. **The implementer must choose and justify a genuinely durable path** (`$XDG_STATE_HOME` with an explicit `~/.local/state` fallback is the conventional answer) and prove durability survives a reboot, not just a process restart. Caught by the §4.5 review. No DB, no server-side queue. |
| **Testing** | `go test ./...` + `-race`; the queue's crash-recovery path gets an induced-restart test (SC-004). Existing suites must stay green. |
| **Target platform** | macOS + Linux (Windows out of scope, matching the CLI's own FR-012) |
| **Scale** | One responder, one room, one process. Queue bounded (FR-012). Not a multi-tenant server component. |
| **Depends on** | `landfall-cli >= v0.6.2` — live push (D7). Below v0.6.2 the watcher is a no-op and FR-005's primary path does not exist. |

### Verified mechanism baseline

Every claim below was read in the Go source at submodule HEAD (v0.6.2):

- **The three piggyback tiers** (NOT suppressed — D8 leaves them draining; only their *content*
  narrows) all live in one wrapper,
  `internal/tools/wrapper.go:44-110` (`(*bridge).narrated`): heartbeat (`:53-55`), optional
  durable contribution (`:59-71`), handler (`:74`), **appended** `flushPending` (`:83, :98-100`),
  **prepended** `flushVoteRequests` (`:89, :105-107`), **prepended divergence nudge**
  (`:91-94, :101-103, :141-152`). Recorded because the §4.5 review proved the coupling matters:
  these tiers drain the same queue as the prompt/`Stop` tiers, so blocking them here would have
  moved the interruptions rather than removed them.
- **Reusable coalesced-read primitive**: `internal/session/snapshot.go:43-226` — generic
  `snapshot[T]` with a generation counter (superseded reads discard their answers),
  `begin`/`refresh`/`refreshAsync`/`refreshIfStale`/`settle`/`invalidate`/`markDirty`.
- **Reusable lifecycle**: `liveSession` start/stop-per-join under a mutex,
  `internal/cli/serve.go:118-175`. `join_war_room` can re-target mid-process.
- **Live push feed** (D7): `internal/cli/realtime_watcher.go` (new in v0.6.2) adapts
  `internal/realtime` to the `liveWatcher` seam; default wired at `internal/cli/serve.go:256-258`.
- **stdout is the MCP wire** (FR-011): `internal/cli/serve.go:16-21` sets `ui.Out = io.Discard`.

---

## Constitution Check

| Principle | Verdict | Notes |
|---|---|---|
| **I. Buy/Adopt Over Build (CNCF-first)** | ⚠️ **Justified deviation** | See below. |
| **II. Security & Multi-Tenant Isolation** | ✅ | No new listener (the no-network-listener property is preserved — worker lives inside `serve`). Queue is local, `0600` in a `0700` dir, matching the hook socket's existing posture. FR-010 keeps redaction local, *before* egress. |
| **III. Scale & Statelessness** | ✅ (n/a shape) | Single-user local process, not a service. Queue is bounded (FR-012) with a visible drop counter rather than unbounded growth. |
| **IV. Event-Sourced Truth & Audit** | ✅ | The room timeline stays the source of truth. The queue is a local *outbox*, never a second history. Provenance (FR-004) is recorded on the published item, which strengthens audit. |
| **V. Human-in-the-Loop** | ✅ **Load-bearing** | D2: the classifier MUST NOT emit `action`. `propose_action` stays an explicit main-agent tool so a human — not an inference — initiates an approval-gated act. FR-009 blocks direct publish of inferred content. |
| **VI. Monorepo & Framework Discipline** | ✅ | CLI work in the CLI repo (Go, its own history) per the two-PR rhythm; monorepo share stays NestJS/React. |
| **VII. Spec-Driven, Test-Backed** | ✅ | Every FR maps to a task with a test. SC-004/SC-005 are explicitly test-verified, not inspected. |

### Deviation: hand-rolled durable queue (Principle I)

**What OSS was evaluated and why rejected** (Principle I requires this record):

| Option | Rejected because |
|---|---|
| Embedded KV (bbolt, Badger, SQLite) | A new runtime dependency in a **distributed single binary** that currently has none for storage. Binary size and cross-compile surface both grow for a queue whose steady state is "a handful of small JSON items, usually empty". |
| NATS JetStream (CNCF, already used server-side) | Requires a broker reachable from the responder's laptop. The whole point is to survive offline; adding a network dependency to the offline-durability mechanism is self-defeating. |
| Server-side queue | Contradicts FR-010 — redaction must happen locally *before* anything leaves. |
| **Chosen: append-only JSON-lines spool + fsync, on the local filesystem** | Smallest thing that satisfies FR-008. Crash recovery is "re-read the file", and duplicate suppression is D9's local reconciliation rather than a per-item remote key. **The path must be chosen deliberately** — see Storage above; the CLI's existing state dir is `XDG_RUNTIME_DIR`, which is tmpfs and wrong for this. |

This is a genuine deviation from buy-over-build and is recorded as such. The justification is
that every "buy" option imports a dependency or a network hop that the offline requirement
(FR-008 + edge cases) specifically forbids. Revisit if the queue ever needs more than
append/read/ack.

---

## Project Structure

### `landfalls-ai/landfall-cli` (Go — the bulk; own PR, lands first)

```
internal/mirror/            NEW (D9) — the durable local materialization
  mirror.go                 timeline + confidence-ranked findings + context frame; survives
                            restart (reconciliation depends on it); RANKS, never reasons
internal/bridge/            NEW — the worker
  reconcile.go              D9 restart reconciliation — what unblocks SC-004
  worker.go                 lifecycle inside serve, mirroring liveSession's mutex pattern
  classify.go               D5: deterministic, model-free; MUST NOT emit `action` (D2)
  publish.go                classified publish + provenance (FR-004)
  vetting.go                FR-006: vetting + divergence for content the worker published
internal/spool/             NEW — the durable queue
  spool.go                  append/read/ack, fsync, idempotency key, bounded + drop counter
  spool_test.go             crash recovery, exactly-once, overflow (FR-008, FR-012)
internal/tools/
  tools.go                  MODIFY — add share_with_room; keep join_war_room, propose_action,
                            upload_artifact, pull-reads (D3, D4); rewrite EdgeAgentInstructions
                            (:45-80) to stop asking the agent to do room bookkeeping
  wrapper.go                UNCHANGED under D8. The rejected design suppressed its three
                            piggyback tiers here; the §4.5 review showed that moves the
                            interruptions to the prompt/Stop tiers rather than removing them.
                            The channels stay open and the WORKER narrows what is in the queue.
                            This deletes the riskiest edit in the original plan.
internal/cli/
  serve.go                  MODIFY — start/stop the worker alongside liveSession (:118-175)
internal/hooks/
  spec.go                   MODIFY — trigger-tier entry, Hosts: claude-code only (D6)
```

### `landfalls-ai/landfall` monorepo (narrower; lands after)

```
apps/core-api/src/edge/     provenance on published items (FR-004) if not already expressible
apps/web/src/features/warroom/   surface provenance in the room UI (SC-003)
apps/docs/                  document the new agent-facing contract
```

**Sequencing** follows the established two-PR rhythm: CLI-side lands and releases first
(the monorepo only points at a submodule commit), monorepo-side follows.

---

## Phases

**Phase 1 — Spool + local mirror (no behaviour change).** `internal/spool`, `internal/mirror`,
and D9 restart reconciliation. Nothing wired to `serve` yet.
*Checkpoint*: SC-004 provable in isolation under `-race`, **including a `SIGKILL` placed after
server-confirm but before local ack** — the window reconciliation exists for.

**Phase 2 — Worker skeleton.** `internal/bridge.Worker` started/stopped by `serve` on join,
following `liveSession`'s pattern; consumes the push feed (D7) with poll fallback (FR-005);
logs to stderr only (FR-011). Drains the spool, publishing with existing tools.
*Checkpoint*: a hand-off written directly to the spool reaches the room; `join_war_room`
re-targeting resets worker state cleanly.

**Phase 3 — `share_with_room` + the surface split.** Add the tool (returns without network I/O)
and move the publish/vetting verbs to the worker. **No wrapper suppression** (D8).
*Checkpoint*: US1 scenarios 1-5 pass, measured **end-to-end across all channels** — with the room
busy with `substantive` activity nothing reaches the agent, while genuinely `addressed` content
still does, and an idle session's queue keeps draining (FR-002c).

**Phase 4 — Classification + provenance.** D5 classifier (never `action`), FR-004 provenance.
*Checkpoint*: US2 + US3; SC-005's one-participant quorum test passes.

**Phase 5 — Vetting/divergence participation** (FR-006) and the trigger-tier hook (D6).
*Checkpoint*: worker votes on its own published content without touching the main agent.

**Phase 6 — Monorepo share**: provenance UI, docs.

---

## Complexity Tracking

| Item | Why it is worth it |
|---|---|
| Hand-rolled spool | See the Principle I deviation table. Every alternative imports a dep or a network hop the offline requirement forbids. |
| Two publish paths (worker narrates, main agent does not) | FR-002 requires the main agent's results be clean while the room still sees activity. The split is the feature, not accidental complexity. |
| Worker lifecycle tied to join | Not optional: `internal/session/session.go:503-552` already resets cursor/pending/notified on every join, so a worker holding per-room state MUST reset with it or publish into the wrong room. |

---

## Known gaps carried into implementation

- **T060 (live realtime check) has never been run.** FR-005's primary path (push) is
  unit- and mutation-tested but not exercised against a real incident. This should be closed
  early in Phase 2 rather than at the end — if push misbehaves against the real gateway, the
  worker's inbound design is what changes.
- **Provenance may need a server-side field.** Whether an existing endpoint can already express
  "bridge-published" is UNVERIFIED here; Phase 4 must check `apps/core-api/src/edge/` before
  assuming a schema change is needed.
