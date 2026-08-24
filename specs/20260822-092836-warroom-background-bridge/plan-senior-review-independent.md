# Independent Senior Design Review — Background War-Room Bridge

**Date**: 2026-08-24
**Constitution gate**: v1.3.0 §4.5 (mandatory independent review before `/speckit.tasks`)
**Reviewer**: independent model, not the plan's author
**Artifacts reviewed**: `spec.md`, `plan.md`, `data-model.md`, `tasks.md`,
`contracts/{mcp-tools,queue,worker}.md`, `plan-senior-review.md` (claims verified, not inherited),
`research-go-regrounding.md`
**Source read at**: `external/landfall-cli` submodule `5e698b46` (v0.6.1-1-g5e698b4), monorepo worktree HEAD

---

## Verdict

**REJECT — return to `/speckit.plan`.**

One-line reason: **FR-002 suppresses three of five room-content channels, and suppressing those
three makes the two it does not know about fire far more often — so the plan's central promise
(the responder's agent stops spending attention and context on room bookkeeping) is not
delivered, it is relocated and amplified.**

This is not a detail that can be fixed during implementation. It requires a new resolved decision
(who drains `session.pending` once the in-band drain is gone), and that decision collides with a
deliberately designed safety property (the `Stop` hook's refuse-on-unread guarantee). FR-002,
SC-006 and US1's "Scope of the promise" paragraph all need rewriting, and `tasks.md` needs
regenerating on top of them.

## Gate status

**§4.5 is CLOSED.** The independent review the constitution requires has now been performed by a
model other than the plan's author, against live source rather than against the plan's internal
consistency. `plan-senior-review.md`'s GATE B is discharged; `tasks.md` T004 is done.

The gate being closed is not approval. The verdict is REJECT, so implementation remains blocked —
now on the findings below rather than on a missing review.

**Scoreboard on the five mandated items**: 1 RESOLVED-BROKEN (worse than suspected), 2 RESOLVED-BROKEN
(different failure than suspected), 1 RESOLVED-BROKEN (right question, wrong answer in the plan),
1 RESOLVED-SOUND (mechanism exists; two adjacent gaps found), 1 RESOLVED-SOUND (deviation is
justified; its stated implementation is not).

---

## Item 1 — A fourth piggyback tier · **RESOLVED-BROKEN** 🔴

**Claim** (`plan.md:26-31`, `spec.md` FR-002, `contracts/mcp-tools.md:84-98`): all injection into
tool results happens in `(*bridge).narrated`; there are exactly three tiers; suppression is
therefore cheap and complete.

**What the source actually says.** The three-tier claim about *tool results* is correct and I
confirmed each one. But the claim that the tool-result path is the whole surface is false. There
are **five** channels by which room content enters the main agent's context, and the plan names three.

| # | Channel | Where | Carries | Plan's treatment |
|---|---|---|---|---|
| 1 | appended context digest | `internal/tools/wrapper.go:83, :98-100` | classified delta | suppressed ✅ |
| 2 | prepended vote request | `internal/tools/wrapper.go:89, :105-107` | vote asks | suppressed ✅ |
| 3 | prepended divergence nudge | `internal/tools/wrapper.go:91-94, :101-103, :141-152` | nudge | suppressed ✅ |
| **4** | **`additionalContext` on prompt submit** | **`internal/hooks/userpromptsubmit.go:64-73, :226-231`** | **up to 10,000 chars of room events** | **unseen** 🔴 |
| 5 | `Stop` exit-2 refusal | `internal/hooks/stop.go:412` via `internal/hooks/protocol.go:131` | up to 10,000 chars | out of scope, but coupled |

Tier 4 is real, it is the **largest** of the five, and it is proven to carry live room content by
the CLI's own test: `internal/cli/hookevents_test.go:275` asserts the emitted `additionalContext`
contains `"#1 edge.finding [Ana]"`. The cap is `InjectMax = 10_000` (`internal/hooks/digest.go:16`),
the header is `"⚡ N update(s) reached this Landfall war room while you were idle:"`
(`digest.go:127-129`), and it is written to stdout for the host to parse
(`userpromptsubmit.go:277`).

I ruled out the other candidates the mandate named:

- `internal/mcp/` — clean. `HandleMessage` puts the handler's string straight into
  `CallToolResult.Content` with no interposition (`internal/mcp/server.go:183-194`). No injection.
- `internal/hooks/pretooluse.go` — clean for FR-002 purposes. "stdout stays empty on every path"
  (`pretooluse.go:160-161`), verified against every return branch (`:74, :89, :94, :106, :120, :133`).
  It does prompt on `/dev/tty`, but about the responder's *own* command, never room content.
- `internal/cli/hookevents.go` — a pure dispatcher; it emits whatever the handler returned on the
  named channel (`hookevents.go:102-103`). It originates nothing.
- `internal/session/` — no emit path of its own.

### The part that makes this a REJECT rather than a MUST-FIX

All five channels drain **one queue**: `session.pending`.

- The wrapper's tier-1 flush calls `FlushPending`, which prunes the queue and advances the cursor
  (`internal/session/session.go:320-341`, prune at `:338`).
- The hook socket's `peek` reads that same `Pending()` / `PendingDropped()`
  (`internal/hooks/socket.go:481-502`), and `consume` calls `ConsumeUpTo`, which prunes it
  (`session.go:280-291`). `serve` wires exactly that: `Consume: func(...) int64 { return sess.ConsumeUpTo(upTo) }`
  (`internal/cli/serve.go:354-358`).
- Tiers 4 and 5 are both built on that peek/consume pair.

The current equilibrium is documented in the source itself, in the file the plan never opened —
`internal/hooks/userpromptsubmit.go:25-30`:

> "the MCP tool wrapper's `flushPending` drains the very same queue in-band after EVERY tool
> call, with no knowledge of this stage. So *the socket owes nothing* overwhelmingly means
> *the agent already read it*"

**FR-002 inverts that sentence.** Remove the in-band drain and nothing drains the queue during a
turn. Then:

- `OwesUpdates` (`internal/hooks/digest.go:30-32`) is true almost always, so tier 4 injects a
  ~10 KB digest on essentially **every prompt**, where today it fires only for a genuinely idle session.
- Tier 5 (`Stop`) blocks on essentially **every conclusion**, where today it blocks rarely. The spec
  scopes `Stop` out (`spec.md:220-223`) on the assumption its frequency is unchanged. It is not:
  FR-002 is what changes it.
- The queue caps at `PendingMax = 50` and drops oldest with a counter (`session.go:22-25, :231-234`).
  Once `pendingDropped > 0`, `OwesUpdates` stays true until something consumes
  (`digest.go:30-32`), so a busy room parks the agent in permanently-owed state.

**Consequence.** US1 acceptance scenarios 1 and 3 and SC-006 would all pass — they only assert on
tool results — while the responder's actual experience gets **worse** than before the feature. This
is precisely the "US1 fails silently" case the mandate asked me to hunt for, and it is worse than a
stray fourth injection point: it is an amplification coupling.

**Fix (spec-level, blocking):**

1. Rewrite FR-002 to enumerate **all** room-content channels, not "all three piggyback tiers", and
   state a disposition for each of the five.
2. Add a resolved decision **D8 — who drains `session.pending`**. The realistic options, none
   free:
   - *Worker drains it.* Keeps tiers 4/5 quiet. But the cursor then says "delivered" for events no
     agent ever saw, which **silently disables the `Stop` hook's entire safety property** (#225:
     do not conclude while unread room events exist). That is a guardrail the constitution's
     human-in-the-loop principle backs; disabling it as a side effect is not acceptable without an
     explicit, argued decision.
   - *Split the queue* — a delivery cursor for the main agent, a separate one for the worker. Honest,
     preserves `Stop`, and is real unestimated work in `internal/session`.
   - *Accept the amplification* and say so in US1. Cheapest, and makes the feature's headline claim false.
3. Add a test obligation that asserts on the **prompt-submit and Stop paths**, not only on tool
   results. Every current US1/SC-006 test would pass under the broken design.

---

## Item 2 — D1 / SC-005 quorum arithmetic · **RESOLVED-BROKEN** 🟡

**Claim** (`spec.md` D1, SC-005, `tasks.md` T036): "vetting outcomes are computed from *distinct
participants* (`libs/vetting/src/quorum.ts:113-114`)"; one participant identity + per-item
provenance cannot yield two distinct voters.

**What the source actually says.**

The **citation is wrong**. `quorum.ts:113-115` is `meetsCorroborationQuorum(supporters,
humanSupporters, minSupporters)` — it consumes already-counted integers and enforces the human
conjunct. It counts nothing. Distinct-participant counting is `tallyPositions`
(`quorum.ts:60-87`): a `Map` keyed by `voterKey(p.actor)` at `:64-70`, `distinct: active.size` at
`:86`. Both `spec.md` D1 and `tasks.md` T036 repeat the wrong line, and T036 states the wrong
function "counts distinct participants".

The **conclusion is right, but for a reason the spec never states, and that reason is fragile.**
`voterKey` (`libs/vetting/src/types.ts:587-592`):

```ts
export function voterKey(actor: ActorRef): string {
  const human = actor.humanActorId || '';
  const agent = actor.agentInstanceId || '';
  if (actor.kind === 'agent') return `agent:${agent || human || actor.displayName || 'unknown'}`;
  return `human:${human || agent || actor.displayName || 'unknown'}`;
}
```

An edge agent's key is `agent:<agentInstanceId>` — and `kind` is force-set to `'agent'` server-side
in `resolveAgentActor` (`apps/core-api/src/edge/edge.service.ts:246-255`), whose comment
(`:235-244`) explains this exact hazard and is worth reading before touching D1.

So the invariant that actually makes SC-005 true is **not** "one room identity" in the abstract. It is:

> **The worker MUST publish through the session's existing joined client and MUST NOT call
> `POST /edge/join` itself.**

`agentInstanceId` is server-issued at join (`internal/cli/serve.go:90-92`), one per join. A worker
that opens its own client "for connection isolation", or that re-joins on reconnect, gets a **new**
`agentInstanceId`, hence a **new** `voterKey`, hence a genuine second distinct voter — and
`admission.ts:126`'s author exclusion (`voterKey(claim.author)`) would then fail to exclude it. That
is the self-corroboration SC-005 forbids, reachable through an innocuous implementation choice that
nothing in the spec or tasks currently forbids.

**Severity correction, in the plan's favour.** D1 calls this "silent quorum inflation" without
bound. It is bounded: an agent actor never counts as human (`isAgentActor`, `types.ts:595-597`), and
`meetsCorroborationQuorum` makes `humanSupporters >= 1` a fixed conjunct that "no policy value can
weaken" (`quorum.ts:104-115`). So a split identity could inflate `distinct`/`supporters` toward the
class bar but could **never** admit or quarantine anything on its own. The risk is bar-inflation,
not unilateral admission. Say so — the current framing overstates it and invites a heavier fix than
the problem needs.

**Fix:** correct both citations to `quorum.ts:60-87`; restate D1's operative constraint as the
no-second-join rule above; make T036 assert on `voterKey` equality between a bridge publish and a
direct publish, which is the thing that can actually break.

---

## Item 3 — Provenance field · **RESOLVED-BROKEN** 🔴

**Claim** (`plan.md:154-156`, `tasks.md` T034): UNVERIFIED whether provenance needs a schema change;
Phase 4 must check `apps/core-api/src/edge/`; T034 is conditional ("if T004(iii) found a schema
change is needed").

**What the source actually says.** Three findings, and the plan is wrong in all three directions.

**(a) A field literally named `provenance` already passes through — and you must not use it.**
`libs/edge-consolidation/src/events.ts:71` (finding) and `:76` (note) both carry
`provenance: body.provenance` onto the payload, unvalidated. So the mechanical answer to "can it
ride an existing field?" is yes.

But `provenance` is a **taken name with an incompatible type** across this exact domain: it means
`ProvenanceRef[]`, an array of evidence references (`libs/vetting/src/types.ts:320, :539`),
iterated at `libs/vetting/src/divergence.ts:107` and `libs/vetting/src/attention.ts:231`, counted at
`libs/vetting/src/admission.ts:177`, and sanitized on the claims path via `sanitizeProvenance`
(`apps/core-api/src/vetting/admission.service.ts:95`). The edge finding path has **no** such
sanitizer.

Writing `provenance: 'bridge'` puts a string under a name that means an array, in one payload
family. I checked reachability honestly: the claims fold only reads `CLAIM_EVENT_TYPES.staged`
events, and `asProvenance` guards with `if (!Array.isArray(v)) return []`
(`libs/vetting/src/claims.ts:98-107`), so **this does not crash anything today**. It is a latent
trap, not a live bug — and it is exactly the kind that surfaces the first time someone folds a
finding's payload into a claim path. Use a distinct name (`origin: 'direct' | 'bridge'`).

**(b) T034 is not conditional — it is required — and it names the wrong package.** The switch in
`events.ts` **whitelists** fields; its own comment says so: *"this switch whitelists fields
deliberately; it does not spread `body`, so an unlisted field is silently dropped"*
(`events.ts:63-64`). So any new field name requires an edit to **`libs/edge-consolidation/src/events.ts`**,
a different library from the `apps/core-api/src/edge/` that T034 names. The controller is not the
constraint: `ContributeBody` has an index signature and spreads `...rest` through
(`apps/core-api/src/edge/edge.controller.ts:15, :52-57`), so extra keys *arrive* and are then
*dropped* downstream.

**(c) FR-004 fails outright for widgets.** The `widget` case (`events.ts:89-97`) has **no**
provenance passthrough, and its comment states extras are dropped on purpose because "edge widgets
can never execute anything" (`:85-88`). FR-003's classifier emits finding / note / widget / claim.
So a bridge-published **widget** cannot carry provenance at all, and FR-004 ("Published items MUST
carry provenance") is unsatisfiable for one of its four output kinds without a change to that
closed whitelist. Nothing in spec, plan or tasks notices this.

**Fix:** rename the field to `origin`; make T034 unconditional; retarget it at
`libs/edge-consolidation/src/events.ts`; add the `widget` (and, if the classifier can reach them,
`query`/`hypothesis`) cases explicitly; note that the `action` case is intentionally excluded by D2
anyway.

---

## Item 4 — Worker join-reset subscription · **RESOLVED-SOUND** ✅ (with two adjacent gaps)

**Claim** (`plan.md:143`, `tasks.md` T023): a worker must reset when `JoinWarRoom` resets
cursor/pending/notified; `plan-senior-review.md` suspected no notification mechanism exists and that
T023 is therefore understated.

**What the source actually says: the mechanism exists, and T023 is correctly sized.**
`session.Options.OnJoined` (`internal/session/session.go:80-82`) is fired by `JoinWarRoom` at
`:546-550`, **after** the per-room reset at `:520-528` and after both snapshots are invalidated at
`:543-544`, and it receives the new `cfg` carrying `IncidentID`. `serve` already uses it for exactly
this purpose — restarting `liveSession` on re-target (`internal/cli/serve.go:319-327`). A worker
adds one line beside `live.start(...)` at `serve.go:324`. **Nothing needs to be built.** The
self-review's suspicion was reasonable and is wrong; T023 is not understated.

Two real gaps found while confirming it, neither previously flagged:

**🔴 SHOULD-FIX (FR-007) — the startup join path bypasses `OnJoined` entirely.** When `serve` starts
with a resolved config, it calls `Join`, `SetClient` and `live.start` **inline**
(`serve.go:334-343`), deliberately not through the callback — the code says so at `:316-318`
("The startup join below does the same three things inline, because there is no session to hand
this callback yet at that point"). A worker wired only into `OnJoined` will **never start** for a
`serve --link` / resolved-config launch. That is a live FR-007 violation ("activate by default on
join — no extra setup step"), and **T041a would not catch it**: it tests `serve` + `join_war_room`,
the MCP path, which is the one path that works. T022 must wire both sites; T041a must cover both.

**🟡 SHOULD-FIX — `OnJoined` errors abort the join result.** `JoinWarRoom` propagates the callback's
error (`session.go:546-550`) *after* the client swap and state reset have already happened, so a
failing worker start would report a failed join on an already-joined session. `live.start` cannot
fail (it returns nothing), which is why this has never bitten. Worker start must be best-effort and
return `nil` unconditionally, matching `liveSession`'s posture.

---

## Item 5 — The Principle I deviation · **RESOLVED-SOUND** ✅ (reasoning); **BROKEN** 🔴 (implementation)

**Claim** (`plan.md:55-69`): a hand-rolled JSONL spool is a justified deviation from buy-over-build
because every alternative imports a dependency or a network hop the offline requirement forbids.

**The judgment is sound, not rationalization.** Checked against Principle I's actual text
(`.specify/memory/constitution.md:225-233`), which requires adopting proven components for
"infrastructure plumbing" and requires the evaluation be recorded. The plan records it in the
required table form. On the merits:

- The NATS JetStream rejection is straightforwardly correct — a broker reachable from the
  responder's laptop defeats the offline durability the queue exists to provide.
- The server-side-queue rejection is correct and follows from FR-010 (redact before egress).
- The embedded-KV rejection is *directionally* correct but slightly overstated: `go.mod` already
  pulls `spf13/afero` and `fsnotify` transitively via Viper, so "currently has none" is loose. The
  substantive point survives — there is no embedded KV or SQL engine, and adding one for a queue
  whose steady state is "a handful of small JSON items, usually empty" is not proportionate.
- Principle I's own scope is "identity, provisioning, billing, messaging, workflow, secret storage,
  self-observability, container orchestration". A single-process local outbox is not obviously in
  that set at all; the plan is arguably being *more* rigorous than required by declaring a deviation.

I would approve this deviation as written.

**But the stated implementation is wrong, and T006 would build a durability bug.**

`plan.md:16` places the spool in "`$XDG_STATE_HOME/landfall/…`, the same root the hook socket
already uses". Both halves are false:

1. **`XDG_STATE_HOME` does not exist anywhere in this codebase.** The CLI reads `XDG_CONFIG_HOME`
   (`internal/config/config.go:46-50`), `XDG_RUNTIME_DIR` (`internal/hooks/socket.go:151-156`), and
   otherwise `os.UserHomeDir()` (`internal/auth/credentials.go:133`, `internal/install/platform.go:40`).
   A plausible-looking path that no code resolves.
2. **The hook socket's root is the wrong root for durable data.** `runtimeDir` is
   `$XDG_RUNTIME_DIR/landfall`, falling back to `~/.local/state/landfall/run/`
   (`socket.go:151-162`). On Linux `XDG_RUNTIME_DIR` is **tmpfs, cleared on logout/reboot**. Putting
   the spool there means a reboot silently discards every queued hand-off, which is FR-008's exact
   failure mode. The stage lives there too (`internal/hooks/stage.go:57`) — correctly, because it is
   ephemeral by design. The spool is not.
3. `runtimeDir` is unexported in package `hooks` (`socket.go:151`), so `internal/spool` could not
   call it regardless.

The `0600`-in-`0700` posture claim (`plan.md:48`) **is** correct and well-precedented
(`internal/auth/credentials.go:170, :188`; `internal/cli/status.go:45-48`; `socket.go:656`).

**Fix:** put the spool under a durable home-relative root (the `credentials.go` /
`config.go` convention), never `runtimeDir`. Rewrite T006, which currently instructs the
implementer to "reuse [the hook socket's root] for the spool root" — i.e. to build the bug.

---

## Verification of the self-review's own claims

**MUST-FIX 1 (no client idempotency key) — CONFIRMED, and the recommended fix (a) is the right call.**
`edge.service.ts:387` calls `this.contextDriver.append(scope, {...}, randomUUID())` — the key is
generated server-side per call. The comment at `:369-377` is accurate about why that was safe before
and is exactly the assumption the bridge worker breaks. Fix (a) is correct; (c) is not exactly-once
and the contract already says so honestly.

One correction of nuance: the self-review says there is "no client-supplied idempotency key in the
request body **at all**". The body is actually open — `ContributeBody` has `[k: string]: unknown` and
the controller spreads `...rest` (`edge.controller.ts:15, :52-57`). A key would *arrive*; nothing
*reads* it, and `contributionEvent`'s whitelist would drop it from the payload
(`libs/edge-consolidation/src/events.ts:63-64`). The conclusion stands; the mechanism is
"accepted then ignored", not "rejected at the door". Practically this means T002 must thread the key
as an explicit **function parameter** through `contribute(...)` → `append(...)`, not as a body field —
in which case T002's file list (`edge.controller.ts` + `edge.service.ts`) is adequate, since the
key never touches `contributionEvent`. Worth stating in T002, because "accept a key in the body" is
the obvious reading and it would silently no-op.

**`share_with_room` can register un-wrapped — CONFIRMED.** `narrated()` is applied per tool at
registration, and `join_war_room` already ships bare: `Handler: b.joinWarRoom`
(`internal/tools/tools.go:112-117`), against 14 wrapped registrations at `:118-276`. FR-001 needs no
wrapper surgery. The self-review is right and the plan's original worry was unfounded.

**`record_activity` SHOULD-FIX — CONFIRMED**, and worse than a wording problem. See NEW-3.

**Retaining `join_war_room` — CONFIRMED.** The server's connect instructions name the tool by name:
`'Call the "landfall" MCP tool join_war_room with this exact URL'`
(`apps/core-api/src/edge/edge-share.service.ts:43-52`). Removing it would break the connect UX
exactly as `contracts/mcp-tools.md:59` claims.

---

## New findings nobody flagged

**🔴 NEW-1 — the declared MVP ships a mute participant.** T017 removes `record_activity` in Phase 3,
but T039 (worker owns the descriptive activity lane) is in Phase 6. The implementation strategy
declares **MVP = Phase 3 + Phase 4**. So the first shippable increment has the descriptive activity
lane removed and not replaced — precisely the "live-but-mute participant" that
`contracts/mcp-tools.md:70` warns is "real work, not a free removal". The 15s `beat()`
(`internal/cli/serve.go:183-196`) keeps the tile alive and nothing more. **Move T039 into Phase 4, or
defer T017's `record_activity` removal to Phase 6.**

**🟡 NEW-2 — T012's dependency on T003 is over-strong and lengthens the critical path.** T012 tests
against "a stub endpoint that records ids". A stub can implement key-dedupe regardless of what the
real server does, so T012 needs the *contract decided* (T001/T002), not *released* (T003). As
written, a CLI-side unit test blocks on a monorepo deploy.

**🟡 NEW-3 — `data-model.md`'s `Entry` state machine and the queue contract disagree with the
overflow precedent they cite.** `contracts/queue.md:82-88` and T010 say "drop the **oldest** queued
entry" citing `session.go:22-25, :198-205` as the idiom. The real idiom is at `session.go:231-234`
(the cited `:198-205` is `PendingDropped`'s getter, not the drop logic). More importantly the
semantics differ: `session.pending` holds *inbound* events that can always be re-fetched from the
server — dropping the oldest is cheap. The spool holds *outbound* hand-offs that exist nowhere else;
dropping the oldest **destroys a responder's finding permanently**. Copying the idiom because it is
the local precedent, without noting the direction reversal, is a mistake. Reject-newest with a
visible error on `share_with_room`'s return is the safer default, and FR-012's "never silent" is
better served by refusing the write than by silently retiring an older one.

**🟢 NEW-4 (note, not a defect)** — `join_war_room`'s handler injects a rendered brief into its own
result (`internal/tools/tools.go:315-316`). That is requested content on an explicitly-called tool,
correctly outside FR-002's scope. Recording it so a future reader does not mistake it for a sixth tier.

---

## Verified correct — genuinely sound, checked and confirmed

Stated plainly, because these were checked properly and hold:

- **The three tool-result tiers, and the single suppression point.** All three are applied in
  `(*bridge).narrated` (`internal/tools/wrapper.go:44-110`) at exactly the lines the plan cites.
  Suppression by non-wrapping is viable and simpler than the plan assumed. Within the tool-result
  path, the plan's analysis is exactly right.
- **`internal/mcp/` adds nothing.** Handler string → `CallToolResult.Content` verbatim
  (`internal/mcp/server.go:183-194`).
- **D2 (classifier must never emit `action`).** Well-reasoned and independently backed by the server:
  `contributionEvent`'s `action` case drops any execution field and forces `needsApproval: true`
  (`libs/edge-consolidation/src/events.ts:81-83`). Defence in depth, correctly identified as
  Principle V load-bearing.
- **D3 (`upload_artifact` stays explicit).** The 5 MiB cap and MIME allow-list are where the plan
  says (`internal/tools/tools.go:29-43`, enforced `:407-416`).
- **D4 (keep agent-initiated pull, remove involuntary push).** The right cut. The interruption is
  unrequested arrival, not reading.
- **FR-011 (stderr only).** `ui.Out = io.Discard` at `internal/cli/serve.go:293`, with the rule
  stated at `:16-21`. The hazard is real and correctly called out.
- **D7 / the realtime seam.** `liveWatcher` (`serve.go:93-95`), `noopWatcher` (`:102-106`), default
  `realtimeWatcher` (`:260-262`) — all as described, and T029's pull-only test against `noopWatcher`
  is the right way to prove non-dependence on push.
- **The worker-lifecycle-tied-to-join entry in Complexity Tracking** (`plan.md:143`) is correct and
  the cited reset at `session.go:520-528` is real.
- **`tasks.md`'s inverted two-PR order (T001-T003) is executable** and correctly reasoned. The
  monorepo idempotency change genuinely must precede the CLI work, and calling out that this
  reverses the repo's habit is good practice. Phase ordering is otherwise sound; NEW-1 and NEW-2 are
  the two exceptions.
- **Test discipline.** T019's insistence on asserting the *rendered result string* rather than
  injected seams, citing the T058 failure, is the right lesson correctly applied. It just needs to
  extend to tiers 4 and 5.

---

## What must change before re-review

**Blocking (spec-level):**

1. FR-002 + SC-006 + US1's scope paragraph — rewrite for five channels, not three. Add **D8**
   (who drains `session.pending`), explicitly reckoning with the `Stop` guarantee.
2. FR-004 — rename `provenance` → `origin`; make it reach the `widget` kind; retarget the work at
   `libs/edge-consolidation/src/events.ts`.
3. D1 / SC-005 — fix both citations to `quorum.ts:60-87`; state the no-second-join invariant as the
   operative constraint; soften the severity framing to bar-inflation.
4. Spool location — off `runtimeDir`, onto a durable root. Rewrite T006.
5. MUST-FIX 1 — resolve per the self-review's option (a), noting the key is a function parameter,
   not a body field.

**Non-blocking, fix while regenerating tasks:** NEW-1 (move T039), NEW-2 (relax T012's dep),
NEW-3 (overflow direction), FR-007 dual join path (T022/T041a), `OnJoined` best-effort worker start,
`contracts/mcp-tools.md`'s `record_activity` wording.

Re-review should be scoped to items 1-4 above plus D8. The rest of the plan is in good shape and
does not need re-litigating.
