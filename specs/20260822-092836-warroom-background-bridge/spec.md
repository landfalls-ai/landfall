# Feature Specification: Background War-Room Bridge

**Feature Branch**: `20260822-092836-warroom-background-bridge`
**Created**: 2026-08-23 (draft) · **Promoted**: 2026-08-24
**Status**: Ready for `/speckit.plan`
**Input**: "Background war-room bridge: decouple Landfall room-sync from the main investigating
agent so a responder's live local debugging session with their coding-agent harness is never
interrupted by room activity."

**Grounding**: `pre-spec-research.md` (mechanism memo) → `research.md` (senior review, decisions
R1-R10) → **`research-go-regrounding.md` (2026-08-24, authoritative)**. The first two were written
against the Node CLI, which has been rewritten in Go and deleted; ~69 of their citations are dead.
**Where any of them disagrees with `research-go-regrounding.md`, that document wins.**

---

## Why this feature exists

Room-sync work runs *inside* the main investigating agent today. Every tool call is wrapped by a
narrator that heartbeats, optionally posts a durable contribution, then **appends** a context
digest and **prepends** any vote requests and divergence nudges to the result
(`internal/tools/wrapper.go:44-110`). The standing instructions add more: choose a publish verb,
keep a `get_updates` cadence, participate in vetting, apply data minimization
(`internal/tools/tools.go:45-80`).

The cost lands on the responder. Their agent's attention and context window are spent on room
bookkeeping in the middle of *their* debugging question. This feature moves that work off the
main agent and onto a background worker.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Investigate without interruption (Priority: P1)

A responder debugging with their agent joins a war room. Room activity never adds latency to,
clutters, or redirects the agent's current turn.

**Why this priority**: this is the entire point of the feature; everything else serves it.

**Scope of the promise (deliberately bounded)**: "uninterrupted" means **within a turn**. The
`Stop`-hook refusal at a turn *boundary* is explicitly OUT of scope and still fires — see
Out of Scope. The draft spec promised "no refused conclusion" while keeping `Stop` out of scope;
that was a contradiction and is resolved here in favour of the narrower, honest promise.

**Independent Test**: Join a room mid-investigation, generate room activity from another
participant, confirm the responder's agent's current turn is unaffected.

**Acceptance Scenarios**:

*(Scenarios updated under D8 — the bar is "no NOISE reaches the turn", not "no channel delivers".)*

1. **Given** an agent mid-turn with a joined room, **When** `substantive` or `routine` room events
   arrive, **Then** the turn is unaffected: the worker absorbs them and nothing reaches the agent.
2. **Given** the agent hands off a finding, **When** it does so, **Then** the call returns without
   any network round-trip and its next turn continues immediately.
3. **Given** a busy room, **When** the responder's agent runs ten consecutive tool calls, **Then**
   none of the ten results carries `substantive` or `routine` content.
4. **Given** something genuinely `addressed` to the responder arrives (a vote awaited on their
   claim, a flag on their own context, an @-mention), **When** their agent's next tool call
   returns, **Then** it **is** delivered. Suppressing this would be a defect, not a feature: it
   is the content the responder most needs and the reason the channel exists.
5. **Given** the responder's agent is idle, **When** room activity accumulates, **Then** the
   worker keeps the queue drained, so the prompt-submit and `Stop` tiers do not silently become
   the delivery path (FR-002c).

---

### User Story 2 - Findings still reach the room reliably (Priority: P2)

Everything handed off is published — correctly classified — without the responder watching it happen.

**Why this priority**: a bridge that drops findings is worse than no bridge.

**Independent Test**: Hand off a batch, kill and restart `landfall serve` mid-queue, confirm every
item is published exactly once.

**Acceptance Scenarios**:

1. **Given** a queued hand-off, **When** the worker runs, **Then** it is published within a bounded
   time under normal connectivity.
2. **Given** `landfall serve` restarts mid-queue, **When** it comes back, **Then** no item is lost
   or duplicated.
3. **Given** the network is unreachable, **When** hand-offs are made, **Then** they queue locally
   and drain on reconnect, and the main agent still never blocks.

---

### User Story 3 - The room can tell what came from where (Priority: P3)

Participants can distinguish a responder's direct action from their bridge's publish.

**Why this priority**: matters for audit and trust; the room functions without it.

**Independent Test**: Publish one item directly and one via the bridge; confirm a viewer can tell
them apart.

**Acceptance Scenarios**:

1. **Given** a published item, **When** a participant views it, **Then** its provenance (direct vs
   bridge) is visible.
2. **Given** a vetting decision, **When** quorum is computed, **Then** a responder's direct action
   and their bridge's action count as **one** participant, never two (see D1).

---

### Edge Cases

- `landfall serve` exits before publishing → queue is durable (FR-008); items drain on restart.
- Ambiguous hand-off → classified `note` by default (never `action`; see D2).
- Network unreachable → queue locally, drain on reconnect, never block the caller.
- Main agent floods `share_with_room` → queue is bounded with a visible overflow counter, matching
  the existing `PendingMax = 50` + `pendingDropped` precedent (`internal/session/session.go:22-25,
  :198-205`). Dropping is visible, never silent.
- Responder leaves the room mid-queue → in-flight items for the departed room are abandoned, and
  that abandonment is surfaced, not silent.
- `join_war_room` re-targets the session mid-process → worker state resets with it
  (`internal/session/session.go:503-552` already invalidates cursor/pending/notified on join).

---

## Resolved Decisions

These were open forks in `research.md` / `research-go-regrounding.md`. Resolved here so the plan
does not re-litigate them. Each records the reasoning, because several are non-obvious.

- **D1 — ONE room identity, with per-item provenance.** Not two identities.
  **Why**: vetting outcomes are computed from *distinct participants*
  (`libs/vetting/src/quorum.ts:113-114`). Giving one human a main-agent identity *and* a bridge
  identity lets them corroborate their own claim — silent quorum inflation. Provenance is a
  property of a published item, not a second seat at the table. This is a correctness constraint,
  not a preference; US3 is satisfied by item-level provenance without it.
- **D2 — `propose_action` stays an explicit main-agent tool; the classifier MUST NOT emit
  `action`.** **Why**: a remediation proposal enters the human approval workflow. A background
  worker inferring "this free text is a remediation proposal" silently changes who initiates an
  approval-gated act, which the constitution's human-in-the-loop principle forbids.
- **D3 — `upload_artifact` stays an explicit tool.** **Why**: it carries bytes plus a client-side
  5 MiB + MIME-allow-list precheck (`internal/tools/tools.go:26-43, :374-429`) and its endpoint
  appends its own `artifact.shared` event. Folding it into free-text `refs` would force the worker
  to replicate that precheck and would widen the redaction surface for no gain.
- **D4 — The main agent keeps agent-initiated PULL; only involuntary PUSH is removed.** The fork
  was framed as "does the main agent keep `get_brief`?" That is the wrong cut.
  **Why**: the interruption is not reading — it is *unrequested* content arriving on results the
  agent asked for something else. `get_brief` / `get_updates` / `read_timeline` / `search_context`
  stay (explicit, agent-chosen, in-turn). What is removed is the appended digest, the prepended
  vote request, and the prepended divergence nudge.
- **D5 — Classification runs bridge-local, deterministic, no model.** **Why**: FR-010 requires
  redaction *before* anything leaves the machine, so a server-side classify call on raw hand-off
  text is precluded on the write path; and no model exists anywhere in the CLI today
  (verified repo-wide). Server-side classification is the documented upgrade path — the *read*
  direction already works that way (`GetContextDelta`) — but it is not this feature.
- **D6 — Trigger-tier hook entry is Claude-Code-only initially**, declared explicitly in
  `HookEvents.Hosts` (`internal/hooks/spec.go:45-86`), matching the `file-changed` precedent.
  **Why**: decided by intent rather than by omission; other hosts are a later widening.
- **D7 — The worker consumes the live push watch as its primary inbound feed.** Resolved *by
  doing*: live push did not exist at v0.6.1 (`serve` defaulted to a no-op watcher and
  `internal/realtime` was imported by nothing); it was wired and shipped as **v0.6.2**
  (`landfalls-ai/landfall-cli#5`). Push is best-effort by design, so the worker MUST still
  function pull-only (FR-005).
- **D8 — REDUCE the inbound traffic; do NOT block the delivery channels.** (Operator decision,
  2026-08-24, after the independent §4.5 review rejected the previous approach.)

  **Why the previous approach was wrong.** The original design suppressed all in-band delivery
  tiers. The review found this backfires: every tier drains **one** queue (`session.pending`),
  and `internal/hooks/userpromptsubmit.go:25-30` states the current equilibrium in its own words
  — the wrapper's in-band drain after every tool call is *why* the prompt and Stop tiers stay
  quiet. Suppressing the wrapper stops the drain, the queue fills, and the prompt tier fires on
  essentially every prompt while Stop blocks on essentially every conclusion. **US1 and SC-006
  would pass while the responder is interrupted more than before.** A green test suite and a
  worse product.

  **The reframe.** The complaint was never "I am interrupted"; it was "I am interrupted by
  *noise*". So the fix is to make almost nothing worth delivering, rather than to close the
  doors that deliver it. Channels keep draining, the equilibrium holds, and the Stop hook's
  safety property survives untouched.

  **The mechanism already exists and is in production.** `libs/context-frame/src/delta.ts:76-83`
  classifies every event **per viewer** into three tiers, and `buildDelta` (`:104-115`) already
  drops `routine` entirely, keeping only a count:
  - `addressed` — votes awaited on your claims, flags on your own context, incident-level
    events, chat that @-mentions you
  - `substantive` — real findings from others
  - `routine` — everything else, including your own events (`:77`, unconditional)

  This is served per-viewer via `GET .../edge/context/delta` (`agentInstanceId` is a parameter —
  `apps/core-api/src/edge/edge.controller.ts:96`) and is *already* what `FlushPending` renders
  (`internal/session/session.go:310-315`: "the server is the one place that knows what is
  addressed to this viewer versus routine plumbing").

  **What the bridge actually does, then:** absorb the `substantive` tier (publish, vet, answer
  divergence on the responder's behalf) so only `addressed` content reaches the main agent
  in-band. The worker becomes a *consumer* that keeps the queue drained, not a wall that stops
  it draining.

  **Supersedes** the parts of D4 and FR-002 that spoke of suppressing tiers wholesale.

- **D9 — `serve` maintains a durable LOCAL MIRROR of the incident; the harness reads local.**
  (Operator decision, 2026-08-24. **Supersedes Gate A's options (a)/(b)/(c) entirely.**)

  **The shape.** `landfall serve` keeps a locally materialized view of the incident — timeline,
  findings ranked by the server's own confidence/quorum data, and the current context frame. The
  worker *pushes* into it as room activity arrives; the coding agent *reads* from it. Local is
  the harness's read path; the network is the mirror's problem, not the agent's.

  **Why this resolves Gate A, where a server change was thought necessary.** SC-004's duplicate
  arises in one narrow window: publish → server confirms → process dies before the local ack →
  restart republishes. It was unfixable only because the worker had no view of the timeline, so
  it could not ask *"did my entry already land?"* and had to republish blind.

  With the mirror that question is a **local lookup**: for each entry still in `publishing`,
  look for a matching event authored by this `agentInstanceId` after the crash point. Found →
  ack. Not found → republish. This is not "narrow the window" (the previously-dismissed option
  c); it is an actual answer, because the mirror exists for independent reasons.

  **Matching an event back to its entry** — payloads carry `humanActorId`, `agentInstanceId`,
  `kind`, `at` (`libs/edge-consolidation/src/events.ts:19-30`) but no client-supplied id:
  - **Preferred**: one passthrough field carrying the spool entry id — a one-line change in
    `events.ts`, *not* the idempotency infrastructure Gate A option (a) implied. Reconciliation
    becomes exact.
  - **Fallback, needs no server change at all**: match on `agentInstanceId` + text + time window.
    Robust in practice; the only false positive is the responder sharing identical text twice
    inside the crash window.

  **The two-PR order no longer has to invert.** That was the main cost of option (a).

  **This is not separate work from D8.** The worker must already consume `substantive` items so
  they never reach the agent; maintaining a local view is what "consuming" means. Push-to-local /
  read-from-local is the same architecture seen from the harness's side.

  **It also strengthens FR-005**: with a mirror, push-vs-poll becomes a *freshness* question
  rather than a *correctness* one.

  **Explicitly NOT in scope: local inference.** Ranking by confidence is fine — the server
  already computes vetting confidence and quorum, so the mirror sorts on real data. But there is
  **no model anywhere in the CLI** (verified repo-wide) and D5 keeps it that way. A local
  reasoning step would be its own decision, not a fold-in here.

- **D10 — The worker NEVER casts a vote.** (Implementation finding, 2026-08-24. Narrows FR-006.)

  FR-006 originally said the worker should "participate in vetting (stage / corroborate /
  contest / flag) … for content it published". Implemented literally that is either a no-op or
  unsafe, and the source says so in two places:

  1. **Self-corroboration is already excluded server-side.** `corroborate_claim`'s own tool
     description states admission "never counts the claim author corroborating themselves". So a
     worker voting on *content it published* changes nothing except the appearance of support.
  2. **Voting on anyone else's claim requires weighing evidence.** This worker has no model and
     D5 keeps it that way. A vote it cast would be a position recorded under the responder's
     identity, in a room where outcomes are computed from **distinct participants**, based on no
     judgement at all — manufactured consensus attributed to a human who never formed the view.

  The room's own standing instructions already say it: *"vote from evidence and then move on
  rather than arguing for your own claim."* A model-free background process has no evidence to weigh.

  **The split:** staging YES (transcription of what the responder wrote, not evaluation of it);
  surfacing YES (the request is `addressed` class, so D8 delivers it to the main agent in band
  where a human decides); voting NO — deliberately absent, not unimplemented, and pinned by a
  test that fails if a vote is ever cast.

  Autonomous voting would need its own operator decision and safety argument, not a quiet
  extension of `internal/bridge/vetting.go`.


---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The main agent's room-**publish** surface MUST reduce to one fire-and-forget verb,
  `share_with_room`, which returns without any network round-trip.
  Explicitly retained alongside it: `join_war_room` (session control — the server's own connect
  instructions name it), `propose_action` (D2), `upload_artifact` (D3), and the pull-read tools (D4).
- **FR-002** *(rewritten under D8; the original "suppress all tiers" wording was rejected by the
  §4.5 review as counterproductive)*: In-band delivery MUST continue to drain the pending queue —
  the equilibrium that keeps the prompt and Stop tiers quiet depends on it
  (`internal/hooks/userpromptsubmit.go:25-30`). What changes is the **content**, not the channel:
  - **FR-002a**: Only `addressed`-class content may reach the main agent in band. `substantive`
    content is the worker's to absorb; `routine` is already dropped server-side
    (`libs/context-frame/src/delta.ts:104-111`).
  - **FR-002b**: `share_with_room`'s own result MUST carry nothing back — a hand-off is
    fire-and-forget and must not become a delivery vehicle (this part of the original FR-002
    survives).
  - **FR-002c**: The worker MUST keep the queue drained even when the main agent is idle, so the
    prompt and Stop tiers do not become the de-facto delivery path.

  **Explicitly NOT a requirement any more:** suppressing the wrapper's flush wholesale. That was
  the rejected design.
- **FR-003**: A background worker MUST classify each hand-off (finding / note / widget / claim) and
  publish it without further main-agent input in the typical case. The classifier MUST NOT emit
  `action` (D2). Ambiguous input defaults to `note`.
- **FR-004**: Published items MUST carry provenance distinguishing bridge-published from
  direct-published, under a **single** room identity (D1).
- **FR-005**: The worker MUST consume the live push watch when available and MUST fall back to its
  own poll when it is not, with no behavioural difference visible to the main agent (D7).
- **FR-006** *(narrowed during implementation — see D10)*: The worker MUST handle the
  **mechanical** half of vetting without routing it through the main agent: staging claims the
  responder explicitly framed as claims, and surfacing vote requests and flags. It MUST NOT cast
  votes.
- **FR-007**: This behaviour MUST activate by default on join — no extra setup step.
- **FR-008**: Queued hand-offs MUST be durable: no accepted item is lost if the process restarts
  before publishing, and none is published twice (idempotency key per item).
- **FR-009**: Content inferred without an explicit hand-off (e.g. from transcript data) MUST NOT be
  published directly; it MAY only be staged as a proposal requiring separate confirmation.
- **FR-010**: A hand-off MAY carry local references (paths, SHAs, sequence numbers); the worker MUST
  resolve them and apply redaction policy **locally, before anything leaves the machine**.
- **FR-011**: The worker MUST log only to stderr — `serve`'s stdout is the MCP wire and nothing else
  (`internal/cli/serve.go:16-21`).
- **FR-012**: Queue overflow MUST be visible (bounded queue + surfaced drop counter), never silent.

### Key Entities

- **Room participant identity** — one per responder (D1). Not split by bridge/direct.
- **Hand-off** — free text + optional local refs; the unit passed from agent to worker, pre-classification.
- **Published artifact** — a finding / note / widget / claim after classification, carrying provenance.
- **Outbound queue entry** — a durable pending hand-off with an idempotency key and a room binding.

---

## Success Criteria *(mandatory)*

- **SC-001**: Zero added main-agent turn latency attributable to room-sync network calls.
- **SC-002**: Every accepted hand-off is published within a bounded window under normal connectivity.
- **SC-003**: Participants can tell bridge-published from direct-published items at a glance.
- **SC-004**: No hand-off lost or duplicated across an induced process restart mid-queue.
  ✅ **UNBLOCKED by D9.** The finding that blocked it stands and is still true: the edge write
  endpoints accept no client idempotency key (`apps/core-api/src/edge/edge.controller.ts:52-56`)
  and the service's key is scoped to the driver's own internal retries
  (`edge.service.ts:12-15, :369-377`). What changed is that **the fix no longer has to be
  server-side idempotency.** With D9's local mirror, the worker reconciles on restart by looking
  up whether its entry already landed, rather than republishing blind. Verified by test against a
  `SIGKILL`, not a graceful stop.
- **SC-005**: A responder's direct action and their bridge's action count as exactly one participant
  in any quorum computation (D1) — verifiable by test, not by inspection.
- **SC-006** *(rewritten under D8)*: With the room busy with `substantive` but not `addressed`
  activity, main-agent tool results carry **nothing**. When something genuinely `addressed`
  arrives (a vote awaited on the responder's claim, a flag on their context, an @-mention), it
  **does** reach them in band — that is correct behaviour, not a failure.
  **The measurement must be end-to-end, not per-channel.** Count total interruptions across
  *all* delivery paths (tool results, prompt-tier `additionalContext`, Stop blocks) before and
  after. The rejected design would have scored perfectly on a per-channel count while making the
  end-to-end number worse; that is precisely the trap this criterion now exists to avoid.
- **SC-007**: Responders report the investigating agent feels undistracted, in post-incident feedback.

---

## Out of Scope

- **The `Stop`-hook end-of-turn refusal stays.** It is a deliberate, separate interruption at a turn
  *boundary* (peek → block → consume, `stop_hook_active`, `(incident, seq)` dedupe — all verified in
  Go). US1's promise is scoped to within-turn (see US1). Discharging `Stop` from the bridge would be
  a distinct feature with its own safety argument.
- **Transcript tailing as a content source.** Fenced: it is inference rather than consent, its raw
  input is what `EDGE_AGENT_INTEGRATION.md` §10.2/§20 forbid shipping, and it is single-host. FR-009
  keeps the door open only as staged proposals.
- **Server-side classification** — the documented upgrade path, not this feature (D5).
- **A supervised daemon** — the worker lives inside `landfall serve`; no PID file, no start/stop
  command, preserving the decided §6.1.1 no-network-listener property.

---

## Assumptions & Dependencies

- Most mechanism lands in `landfalls-ai/landfall-cli` (Go), per the two-PR rhythm. Monorepo share:
  any provenance surface in presence/audit UI, connect-flow instruction text, and docs.
- **Depends on `landfall-cli` ≥ v0.6.2** for the live push feed (D7).
- Known gap carried forward: **T060's live end-to-end realtime check has not been run** against a
  real incident. The wiring is unit- and mutation-tested only. Worth closing before or during
  implementation, since FR-005's primary path rests on it.
