# Senior Design Review: Background War-Room Bridge plan

**Date**: 2026-08-24
**Constitution gate**: v1.3.0 §4.5 (mandatory review before `/speckit.tasks`)

---

## ⚠️ This review is INCOMPLETE and the gate is NOT satisfied

The constitution requires review by **a model more capable than the plan's author**. Three
consecutive attempts to run that review failed to transient `529 Overloaded` errors — a
provider capacity problem, not a task problem. No independent reviewer was available.

What follows is the plan author's **own** verification of the highest-risk *empirical* claims.
That is worth something — the findings below are objective facts checked against live source,
and one of them is blocking — but it is explicitly **not** the independent design judgment the
gate exists to provide. A same-model self-review is precisely what §4.5 was written after
finding insufficient.

**Implication:** `/speckit.tasks` may proceed (tasks are mechanical given the plan), but
**implementation MUST NOT start until an independent senior review runs.** The findings below
narrow what that review needs to focus on; they do not replace it.

---

## 🔴 MUST-FIX 1 — SC-004's "exactly once" is NOT achievable as designed

**The plan claims** (`contracts/queue.md`): exactly-once = at-least-once delivery + server-side
idempotency, with the server deduping on a client-supplied entry `id`. It flagged this
UNVERIFIED. **It is now verified, and it is wrong.**

**What the source actually says** — `apps/core-api/src/edge/edge.service.ts:12-15`:

> "this class only ever makes ONE call per logical write, **generating a fresh idempotency key
> per operation** (join/leave/contribute) that the driver reuses across ITS OWN internal
> retries."

and `edge.service.ts:369-377`:

> "This method is called exactly once per logical write (`join`/`leave`/`contribute` above never
> retry it themselves), so a fresh idempotency key per call is correct — **there is no outer
> retry here that would need the SAME key reused across attempts.**"

Confirmed at the transport edge: `POST .../contributions`
(`apps/core-api/src/edge/edge.controller.ts:52-56`) destructures `{ agentInstanceId, kind,
...rest }` — **there is no client-supplied idempotency key in the request body at all.**

**Consequence.** Server-side idempotency is *internal to the driver's own retry loop*. It does
not span separate client calls. The bridge worker is exactly the "outer retry … that would need
the SAME key reused across attempts" that this comment says does not exist. So a crash between
server-confirm and local ack produces a **duplicate published item**, and SC-004 ("no hand-off
lost **or duplicated**") fails.

This invalidates a load-bearing assumption, not a detail: FR-008's durability guarantee rests on it.

**Fix — pick one, in the spec, before implementing:**

- **(a) Add client-supplied idempotency keys to the edge write endpoints** (monorepo-side
  prerequisite). Cleanest and makes the contract true as written. Cost: a monorepo PR that must
  land *before* the CLI work, inverting the usual two-PR order.
- **(b) Weaken SC-004 to "no hand-off lost; duplicates possible on crash-during-publish"** and
  say so in the room UI/spec. Honest, cheap, worse product.
- **(c) Narrow the ack window** (write `publishing` intent before the call, reconcile on restart
  by reading back the timeline). Reduces but does **not** eliminate the duplicate; do not
  describe it as exactly-once.

**Recommendation: (a).** It is the only option that makes the promise true, and the plan's
Phase 1 already says this check belongs at the start. It now has a definite answer.

---

## 🟢 Verified correct — `share_with_room` can skip the wrapper (the plan's own worry was unfounded)

The plan worried that `(*bridge).narrated` heartbeats and may `Contribute` *before* the handler
runs (`internal/tools/wrapper.go:53-71`), so a tool could not return without network I/O without
restructuring the wrapper — which would understate the work.

**Checked: not a problem.** `narrated()` is applied **per tool at registration**, not as a global
interceptor — `b.narrated("get_updates", …)`, `b.narrated("post_finding", …)` etc. across
`internal/tools/tools.go:124-273` (14 of 15 tools). And the un-wrapped pattern already exists and
ships: `join_war_room` registers a bare handler, `Handler: b.joinWarRoom`
(`internal/tools/tools.go:112-116`), with no wrapper.

`share_with_room` simply registers un-wrapped. FR-001 is achievable with no wrapper surgery, and
the plan's work estimate stands.

---

## 🟢 Verified correct — the three-tier suppression point is real

All three piggyback tiers are applied in one function, `(*bridge).narrated`
(`internal/tools/wrapper.go:44-110`): appended `flushPending` (`:83, :98-100`), prepended
`flushVoteRequests` (`:89, :105-107`), prepended divergence nudge (`:91-94, :101-103, :141-152`).

Because tools opt in per registration (above), "suppress for the main agent" is achieved by
*not wrapping*, rather than by adding a flag inside the wrapper. Simpler than the plan assumed.

**Caveat not yet closed:** I did not exhaustively rule out a **fourth** injection point outside
`internal/tools/` (e.g. in `internal/mcp/` result marshalling or the hook tiers). US1 fails
silently if one exists. **This is the top item for the independent reviewer.**

---

## 🟡 SHOULD-FIX — `contracts/mcp-tools.md` overstates `record_activity`'s removal

The contract moves `record_activity` to the worker on the grounds that the 15s `beat()`
(`internal/cli/serve.go:180-193`) keeps presence alive. That is true for *liveness* but, per
`research-go-regrounding.md` New findings #7, what is lost is the **descriptive** per-action
line. `contracts/worker.md` gets this right ("the worker owns the descriptive activity lane");
`mcp-tools.md`'s one-line justification reads as if presence is fully covered. Align the wording
so an implementer does not conclude the descriptive lane is free.

---

## Still UNVERIFIED (for the independent reviewer)

1. **A fourth piggyback/injection tier** outside `internal/tools/` — see above. Highest priority.
2. **D1 / SC-005 quorum arithmetic.** `libs/vetting/src/quorum.ts` was not opened this pass. The
   claim that "one identity + item provenance" cannot produce two distinct voters needs checking
   against `voterKey` derivation specifically.
3. **Whether `provenance` can ride an existing field** or needs a schema change
   (`apps/core-api/src/edge/`). Phase 4 assumes a check; it has not happened.
4. **Worker join-reset subscription.** The plan asserts a worker must reset when
   `session.JoinWarRoom` (`internal/session/session.go:503+`) resets cursor/pending. The reset
   exists; what is **not** confirmed is whether any notification mechanism exists for a worker to
   observe it, or whether one must be built. If it must be built, that is unestimated work.
5. **The Principle I spool deviation** — written by the plan author, who is the wrong reader for
   whether it is sound or rationalizing.

---

## Verdict

**APPROVE WITH MUST-FIX — and the constitutional gate remains OPEN.**

MUST-FIX 1 is blocking and has a concrete, decided fix path. `/speckit.tasks` may run so the work
is enumerated, but implementation is gated on (i) resolving MUST-FIX 1 in the spec and (ii) a
genuine independent senior review covering the five unverified items above.
