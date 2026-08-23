# Phase 0 Research: Background War-Room Bridge

**Status**: promoted from `pre-spec-research.md` (2026-08-22) after an independent senior
design review (2026-08-23) that re-verified the load-bearing citations against live source.
This file records DECISIONS with rationale and alternatives; the pre-spec memo remains the
narrative background. Where this file disagrees with the memo, this file says so explicitly
and wins.

**Where the CLI source was read — corrected.** `external/landfall-cli` is an uninitialized
submodule in this worktree (pinned `a5f8399`, unreadable). The memo read the installed
marketplace clone at `~/.claude/plugins/marketplaces/landfall` (HEAD `ccda0cb`, **v0.4.2**).
The review found that the **actually-installed, running CLI is the brew install at
`/opt/homebrew/Cellar/landfall/0.5.0`** (v0.5.0), one release ahead of that clone — and at
least one quotation in the memo (the "never mid-turn, unprompted" delivery-timing paragraph
of `EDGE_AGENT_INSTRUCTIONS`) exists **only in 0.5.0**, not in the v0.4.2 clone the memo
claims all its citations resolve against. Every mechanism claim below was re-verified in the
v0.4.2 clone and, where they differ, in the 0.5.0 tree; line numbers cited as
`landfall-cli:<path>` are v0.4.2-clone lines unless marked `(0.5.0)`. Implementation work
must treat `landfalls-ai/landfall-cli` HEAD, not either local copy, as the base.

---

## R1: The main agent's Landfall surface — one hand-off publish tool

**Decision**: Reduce the main investigating agent's Landfall **publish** surface to a single
fire-and-forget tool, `share_with_room(text, refs?)`, which enqueues locally and returns one
short line — no heartbeat, no contribute, no flushed digest, no vote request on the calling
path. Everything downstream (classification, formatting, retry, dashboard curation, vetting
participation) moves to a background worker (R2).

**Confirmed mechanism basis** (re-verified): today every tool call is wrapped by `narrated()`
— `landfall-cli:src/tools.mjs:432-450` — which heartbeats, optionally `contribute()`s, runs
the handler, then appends `flushPending()` (`FLUSH_MAX = 5`, `:349`) and **prepends**
`flushVoteRequests()` (`:400-411,447-449`). The room-sync burden the standing instructions
place on the main agent (`tools.mjs:53-80`; `agents/investigation-dashboard.md` §2-§3) is
real and is the thing this feature removes.

**Alternatives considered**:
- *Keep the full surface, tune the instructions* — rejected: the context and attention costs
  are structural (`narrated()` and the instruction contract), not a prompting problem.
- *Transcript tailing as the primary mechanism (memo Option A)* — rejected as default:
  it is inference, not consent, and its raw input is exactly what
  `EDGE_AGENT_INTEGRATION.md` §10.2 (activity must not include "prompts, model reasoning,
  full shell output") and §20 ("agent transcripts local by default") forbid shipping. It is
  also Claude-Code-only (§5.3: adapters come "after the portable MCP path works") and parses
  an undocumented JSONL. Fenced instead — see R4.
- *`PostToolUse` hook as the content mechanism (memo Option B)* — rejected as content
  channel: the event carries tool payloads, not the assistant's conclusions. Retained as a
  cheap trigger — see R7.
- *Server-side pull (memo Option D)* — rejected: the server cannot observe a local session;
  every version collapses into transcript upload with the privacy problem moved across the
  tenant boundary. Confirmed the CLI/bridge guarantees no network listener
  (`EDGE_AGENT_INTEGRATION.md` §6.1, §6.1.1).

**Corrections to the memo / sharpened by review**:
1. **"Exactly one write tool" is not literally achievable.** `join_war_room` must stay on
   the main agent's surface — the entire connect UX depends on it: the server-generated
   instruction block (`apps/core-api/src/edge/edge-share.service.ts` `instructionBlock()`)
   tells the agent to "Call the \"landfall\" MCP tool join_war_room". The contract is:
   `join_war_room` (session control) + `share_with_room` (the only room-publish verb) +
   whatever read surface R6's fork resolves to.
2. **`propose_action` must NOT be folded into auto-classification.** A remediation proposal
   enters the human approval workflow (`EDGE_AGENT_INTEGRATION.md` §7.4, §9.2 "never execute
   it"); having a background worker infer "this text is a remediation proposal" from a
   free-text hand-off silently changes who initiates an approval-gated act. Either
   `propose_action` remains an explicit main-agent tool (a second, rare, deliberate publish
   verb), or the classifier is forbidden from emitting `action` and the responder's agent is
   told so. The draft spec's classification enum (finding/note/widget/claim) is silent on
   this; the spec must decide it explicitly.
3. **`upload_artifact` doesn't fit the text hand-off** — it carries bytes and has its own
   server contract (feature 025, no double-post: `narrate.mjs` `contributionFor` returns
   null for it). Either it survives as an explicit tool or artifact paths ride `refs` and
   the bridge does the read+precheck+upload locally. Decide in the spec; do not drop it
   silently.

## R2: Who does the work — a worker inside `landfall serve`, not a daemon

**Decision**: The background worker lives inside the existing `landfall serve` process.
No new supervised daemon, no PID file, no start/stop command — preserving the decided
§6.1.1 property (`EDGE_AGENT_INTEGRATION.md:380-383`, re-verified; also
`bin/landfall.mjs:428-434`'s "no separate daemon" comment).

**Confirmed**: `serve` is already a single long-lived process doing join + realtime watch +
hook socket + stdio MCP (`bin/landfall.mjs:401-449`, re-verified line-exact).

**Correction to the memo**: the memo describes the worker as "polling `/events?sinceSeq=`
on its own clock". `serve` **already holds a realtime push watch** — `keepLive()`
(`bin/landfall.mjs:160-177`) receives pushed events and parks them on `session.pending`.
The worker's primary inbound feed is that existing watch/queue; `getUpdates(sinceSeq)`
(`src/client.mjs` — confirmed `GET /events?sinceSeq=`) is the catch-up/recovery path after
disconnect, per §8.4. The spec should stay mechanism-neutral ("receives room updates
independent of the main agent's turns") rather than mandate polling.

**Alternatives considered**:
- *Separate supervised daemon* — rejected: reopens §6.1.1 for no capability gain; the
  multi-identity precedent (`libs/diagnosis-agent/local-harness/mcp-investigator.ts`,
  re-verified: spawns the real installed `landfall serve` as an independent participant)
  already proves N processes work, but a second process for one session adds lifecycle,
  supervision, and teardown problems `serve` has deliberately avoided.
- *Worker as a Claude Code background subagent* — rejected: a background subagent's result
  is delivered back into the spawning agent's context (that is its contract), so it cannot
  stay out of the responder's context; and it would be Claude-Code-only.

**Boundary kept intact**: the hook query socket's no-write verb set
(`src/hooks/socket.mjs:35-39`, re-verified: "deliberately NO verb that writes to the room…")
is unchanged. The worker is in-process with the queue; hooks still only ask, never act. The
one existing hook-that-acts precedent (`PreToolUse` → `declared-intent`,
`src/hooks/run.mjs:86-129` + `src/hooks/declare.mjs` — re-verified: resolves its own cached
credential and POSTs directly, never via the socket) stays the model for any hook-side
write: own credential, own endpoint, never through the socket.

## R3: Room identity — UNRESOLVED, default-leaning two identities, with a quorum consequence the memo missed

**Decision**: UNRESOLVED (the spec's fork 1; carries FR-004's NEEDS CLARIFICATION marker).
Recommended default: a **second `join()` identity** for the bridge, labelled so the room
shows it as the bridge, because it keeps audit attribution truthful and the server already
supports it (`join` mints an `agentInstanceId` per call — `src/client.mjs` re-verified; the
server derives tenant/human identity itself, `EDGE_AGENT_INTEGRATION.md` §10.3).

**What the memo missed (review finding, must be recorded in the spec)**: vetting
distinctness is keyed per agent instance — `libs/vetting/src/types.ts:584-592` `voterKey()`:
humans key on `humanActorId`, **agents key on the server-issued `agentInstanceId`** — and
`meetsCorroborationQuorum` (`libs/vetting/src/quorum.ts:113-114`) needs only
`supporters >= minSupporters && humanSupporters >= 1`. So a second bridge identity gives one
human **three** distinct controllable voters (self + main agent + bridge). The memo argued a
separate identity "keeps the vetting quorum honest"; the review finds it *also* inflates the
same human's voting weight. This is not new in kind (two serve processes already do it —
`mcp-investigator.ts` proves it), but this feature makes it the per-responder default.
Resolving the fork requires answering: does the server count same-human agent instances as
one voter for quorum purposes, cap them, or accept the inflation and document it? That is a
monorepo-side (`libs/vetting`) question, which is precisely why the fork cannot be defaulted
CLI-side.

**Alternatives considered**:
- *Publish as the main agent's identity* — tidier presence UI (one tile), but silently
  changes vetting arithmetic in the other direction (bridge votes counted as the main
  agent's), muddies audit ("did the responder's agent decide this, or its valet?"), and
  contradicts §7.3's provenance intent.
- *A bridge that publishes but never votes* — sidesteps quorum inflation, but then vote
  requests addressed to whichever instance published (`/vetting/attention?agentInstanceId=`,
  `src/client.mjs` re-verified) go unanswered; see R6's residual.

## R4: Transcript tailing — opt-in, staged, AND responder-previewed; staging alone is not the privacy boundary

**Decision**: Any transcript-derived inference is (a) per-session opt-in with a visible
room affordance, (b) only ever **staged** (`stage_claim`), never published, AND (c) — added
by this review, materially stronger than the memo — **shown to the responder locally and
confirmed before the inferred content leaves the machine**.

**Why (c) is required — correction to the memo**: the memo treats `stage_claim` as the
fence ("keeps inferred content out of other participants' agent context until a human is in
the chain"). That is true for *context hygiene* but wrong as a *privacy* boundary:
1. Staging still transmits the inferred text off the machine and shows it to the room's
   staging area — the data has already left, which is what
   `EDGE_AGENT_INTEGRATION.md` §11/§20 ("transcripts remain local unless deliberately
   attached") and §12's data-minimization actually govern.
2. Admission can be earned by **any** human corroborator (`quorum.ts` — a human, not *the*
   responder), so transcript-inferred content could reach shared context without the person
   whose transcript it came from ever consenting to that item.
The correct layering is: local preview/redaction gate (§12.1's manual-evidence preview
pattern) → then staged on arrival → then 034's admission gate. Consent granularity
(per-session vs per-incident vs org-mandated — the memo's fork 4) re-enters as a spec
clarification because of this; it is a compliance-shaped question and must not be defaulted
to "org admin can mandate".

**Confirmed**: the transcript JSONL exists per session, hooks receive `transcript_path`,
and the honest limit "nothing server-side can push into an idle session" is recorded in
source (`src/hooks/user-prompt-submit.mjs:9-13`, re-verified verbatim).

## R5: Classification location — UNRESOLVED, with tightened constraints

**Decision**: UNRESOLVED (the spec's fork 2). Options, unchanged from the memo:
(a) server-side classify endpoint, (b) small local model, (c) bridge-local rules.
The review adds two constraints that any resolution must satisfy:
1. Whatever classifies, `action` (remediation proposal) is **excluded from inferable
   kinds** (R1 correction 2) — the classifier chooses among finding / note / widget /
   claim only.
2. Option (a) moves *unclassified responder text* across the boundary before local
   redaction policy has a defined shape for it; per §12.1 the bridge must run local
   redaction before transmission **whichever** option wins, so (a)'s real precondition is
   "redaction contract first", exactly as the memo said — confirmed, not weakened.
Option (c) is the only one shippable with zero new dependency (the CLI ships to customers
with no model and no inference budget — confirmed: nothing in `landfall-cli` invokes a
model), so v1-rules-with-honest-crudeness is the fallback if the fork stalls.

## R6: The `Stop` gate stays, and the bridge must not discharge it — which caps this feature's promise

**Decision**: The `Stop` refusal (`src/hooks/stop.mjs` — re-verified: peek → block →
consume ordering, `stop_hook_active` loop guard, multi-session dedupe on `(incidentId,
seq)`) is retained and **the bridge worker must never advance the main session's cursor or
consume its pending events to make Stop pass**. The bridge reading an update does not make
the main agent's conclusion correct — the memo's §4.4 position, confirmed and now recorded
as a decision rather than an aside.

**Consequence the draft spec must absorb (top review finding)**: User Story 1's acceptance
scenario 1 ("no refused conclusion") **contradicts** this decision and the draft's own
Assumptions (which keep Stop out of scope). The honest promise is: no mid-turn injection
(already true today — 0.5.0's shipped instructions state it), no publish/classify/vetting
work on the responder's turn, digests only at the existing delivery tiers — but a
conclusion against unconsumed room events is still refused, by design. The spec must either
scope US1's promise accordingly or open Stop-discharge semantics as an explicit fourth
fork; it cannot claim both.

**Related residual**: if the main agent keeps no vetting tools, vote requests addressed to
the **main agent's** instance (for content it authored directly, e.g. pre-bridge or via an
explicit tool) have no answering surface. Options: bridge answers for both instances
(re-raises R3's arithmetic), or attention items for the main instance surface through the
existing Stop/digest tiers only. Unresolved detail for the plan, recorded here so it is not
lost.

## R7: The trigger tier — a matched `PostToolUse` hook, trigger-not-content

**Decision**: Add a `PostToolUse` entry to `HOOK_EVENTS` (`src/hooks/spec.mjs:32-72`,
re-verified — the file's own `pre-tool-use` comment at `:62-71` records why matched
registration is the cheap form: "a non-matching command… costs nothing, not even a
process"). The hook writes to a local spool and exits 0; the serve-side worker drains it.
It is a *freshness signal* ("the main agent just did something"), never a content channel.

**Sharpened by review**:
- **This tier is not zero-setup.** The plugin manifest registers only the MCP server
  (`.claude-plugin/plugin.json` re-verified — no hooks key); hooks reach `settings.json`
  only via `landfall hooks install`. Existing installs need a re-run (the
  `supersededHookCommands` machinery in `spec.mjs:109-114` exists for exactly this upgrade
  class). The draft spec's FR-007 ("no extra setup step") is true for the serve-internal
  worker and the hand-off tool, and **false** for this tier; the spec must say so.
- The memo's claim that prompt-based hooks exclude `PostToolUse` cites the plugin-dev
  SKILL.md:34, which the review confirmed — but the same document shows a `type: "prompt"`
  example under its own PostToolUse section (`:155-168`), so the doc is internally
  inconsistent. The design does not depend on it either way (the hook hands off; no inline
  LLM), recorded only so nobody re-litigates it from the other half of that file.

## R8: Durable outbound queue — required, encrypted, idempotent; nothing implements it today

**Decision**: The hand-off queue is durable across `serve` restarts, keyed with
client-generated idempotency keys, and **encrypted at rest**. Confirmed: idempotency keys
are already specified (`EDGE_AGENT_INTEGRATION.md` §8.3, §10.3 envelope) and the offline
queue is specified as "encrypted local store" (§6.1 "small encrypted local cache", §16) —
and confirmed **nothing in the CLI implements any of it today** (no spool/queue module
exists in either the v0.4.2 clone or 0.5.0). The draft spec's FR-008 captures durability
but omits the encryption property; it should inherit it rather than silently relax §6.1/§16.

## R9: Presence continuity — a requirement the memo and draft both missed

**Decision** (new, from review): the feature must state what happens to the responder
agent's **presence lane**. Today every main-agent tool call heartbeats a human-readable
"doing" line (`narrated()` → `narrateDoing()`, `src/narrate.mjs` re-verified — this is what
populates §15.2's activity lane: "Claude Code via CLI - investigating…"). Under R1 the main
agent makes near-zero Landfall calls, so without a replacement its tile goes idle/stale for
the whole investigation — the room *loses* observability this feature is supposed to be
neutral on. The bridge worker must own presence: heartbeat on hand-offs, and (if R7 ships)
coarse liveness from the trigger tier — within §10.2's activity limits (category-level,
never command/file content without the activity opt-in policy).

## R10: Repo split — confirmed as the memo recorded it

**Decision**: two-PR rhythm, CLI-side bulk (`share_with_room`, tool split, worker, second
join, `PostToolUse` entry, queue, instructions rewrite, possible `investigation-dashboard.md`
rework) in `landfalls-ai/landfall-cli`, sequenced after any monorepo dependency lands in
`dev`; monorepo-side: any classified-publish/server-classification endpoint, R3's quorum
counting question (`libs/vetting`), presence UI for a bridge identity, share-instruction
changes (`edge-share.service.ts`), docs under the constitution v1.2.0 four-part DoD.
Re-verified: the edge HTTP surface is as cited (`edge.controller.ts:17-107` routes,
`edge-join.controller.ts:16` redeem, `declared-intent.controller.ts` org-scoped) and the
share dialog copies the fixed server-generated block (`AgentShareDialog.tsx`,
`edge-share.service.ts` — injection-safe fixed template, confirmed).

---

## Claims from pre-spec-research.md the review could not verify as cited, or found inaccurate

1. **The "never mid-turn, unprompted" instructions quote** (memo §1.2) is attributed to
   `src/tools.mjs:53-80` at clone HEAD `ccda0cb` (v0.4.2). It is **not in that file at that
   version**; it exists in the brew-installed **v0.5.0** (`tools.mjs`, the
   feature-20260812-010632 delivery-timing paragraph). The claim itself is true of the
   shipped product; the citation was version-skewed.
2. **`agents/investigation-dashboard.md` "its `tools:` frontmatter is the full
   `mcp__landfall__*` set"** (memo §1.7) — inaccurate: the frontmatter (re-read) omits the
   four vetting tools (`stage_claim`, `corroborate_claim`, `contest_claim`,
   `flag_context`). Immaterial to the design, corrected for the record.
3. **Measured Stop-hook durations (~72-78 ms)** — taken from the memo's transcript
   observations; not re-measured. Plausible (process spawn + a 250 ms-bounded socket peek,
   `SOCKET_TIMEOUT_MS` re-verified) and accepted as reported, but treat as an estimate.
4. **Prompt-hook event coverage** (memo §3.0, SKILL.md:34) — the cited source contradicts
   itself (see R7); the memo's reading is one of the two the document supports.

Everything else load-bearing was re-verified against source and held: `serve`'s four roles,
`narrated()`'s call path and flush/prepend behavior, `PENDING_MAX`/`FLUSH_MAX`, the four
`HOOK_EVENTS` and their matchers, the socket's verb boundary and 0700-directory enforcement,
the doorbell edge-trigger, `user-prompt-submit`'s union-of-sources delivery, the
`PreToolUse`→`declared-intent` direct-credential precedent, `join()`-minted
`agentInstanceId`s, `voterKey` distinctness, the edge controller routes, the fixed share
instruction block, and the `mcp-investigator.ts` multi-identity precedent.
