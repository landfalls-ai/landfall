# Quickstart: verifying the Background War-Room Bridge

How to actually exercise this locally. Written to be *run*, not read — every section ends in a
check that can fail.

**Prerequisite:** `landfall-cli >= v0.6.2`. Below that, live push does not exist
(`serve` defaulted to a no-op watcher and `internal/realtime` was imported by nothing), so
FR-005's primary path is untestable. Confirm with `brew list --versions landfall`.

---

## 0. Build and unit-verify

```bash
cd external/landfall-cli
go build ./... && go vet ./... && go test ./... && go test -race ./internal/spool/ ./internal/bridge/
```

All must be clean before any manual check is meaningful.

---

## 1. The interruption check (US1 / SC-006) — the headline

Two sessions, one room.

```bash
# terminal A — the responder
landfall serve --link "<share-url>"

# terminal B — another investigator generating room noise
landfall note "poking the room"      # repeat while A works
```

In terminal A's MCP client, run **ten** consecutive tool calls while B is noisy.

**PASS:** none of the ten results contains a context digest, a vote request, or a divergence
nudge. **Assert on the rendered result string** — checking internal state is exactly the trap
that let T058 ship broken (every test stubbed the seam; nothing looked at what production
actually returned).

**FAIL means:** suppression missed a tier. There are three, not two — the divergence nudge
(`internal/tools/wrapper.go:91-94, :141-152`) is the one the pre-Go research never knew about.

---

## 2. The hand-off round trip (US2)

```
share_with_room("origin returned 502 for /api/v2/checkout starting 14:22Z")
```

**PASS:** returns immediately (no perceptible pause), and within a bounded window the room shows
a classified item with `provenance: bridge`.

Check it did not classify as an action:

**PASS:** the item is a finding/note/widget/claim — **never** a remediation proposal (D2). If a
free-text hand-off can produce an approval-gated action, that is a human-in-the-loop violation,
not a classification bug.

---

## 3. Durability across a real crash (SC-004)

Graceful shutdown proves nothing about durability. Kill it.

```bash
# with serve running and reachable-but-slow (or the network cut):
for i in $(seq 1 20); do  # 20 hand-offs via the MCP client
  share_with_room "durability probe $i"
done

pkill -9 -f "landfall serve"     # SIGKILL, not SIGTERM

landfall serve --link "<share-url>"   # restart
```

**PASS:** all 20 appear in the room, exactly once each.

Run this against a stub publish endpoint that records idempotency keys, so a duplicate is
*detected* rather than assumed absent. **Note:** exactly-once here is at-least-once delivery +
server-side dedupe on the entry `id` — if the endpoint does not honour the key, this test cannot
pass and the gap is server-side (see `contracts/queue.md`).

---

## 4. The quorum check (SC-005) — the one most likely to regress

The failure mode is silent, so this must be a test, not an eyeball.

1. Responder's main agent publishes a claim directly.
2. The worker corroborates a claim in the same room.
3. Inspect the quorum computation.

**PASS:** the responder counts as **one** participant. **FAIL** (two participants) means D1 was
violated somewhere — a second room identity got minted — and self-corroboration is now possible.
`libs/vetting/src/quorum.ts:113-114` counts distinct participants; that is the line this
protects.

---

## 5. Degrade-silently (FR-005 fallback)

Run with push disabled to prove the worker is not secretly push-dependent:

```bash
# block the realtime origin, or run a build with the pull-only watcher
```

**PASS:** hand-offs still publish (via poll), the main agent notices no difference, and exactly
one stderr breadcrumb mentions the unavailable socket. Nothing surfaces to a tool caller.

---

## 6. Room re-target

```
join_war_room(<room A>)  → share_with_room("for A")
join_war_room(<room B>)  → share_with_room("for B")
```

**PASS:** "for A" never lands in room B. Any in-flight A entries are abandoned **and the count is
surfaced** — silent abandonment is a spec violation (FR-012's visibility principle).

---

## Known gap

**T060 — the live realtime check — has still not been run** against a real incident (join,
trigger from a second session, confirm doorbell → digest → Stop-refusal end to end). The v0.6.2
wiring is unit- and mutation-tested only. Section 1 above partly covers it, but a dedicated
run against a real gateway should happen **early in Phase 2**, not at the end: if push
misbehaves against the real server, the worker's inbound design is what changes.
