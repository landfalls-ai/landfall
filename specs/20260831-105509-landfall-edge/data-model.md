# Data Model: Landfall Edge

**Feature**: `20260831-105509-landfall-edge` | **Date**: 2026-08-31 | **Plan**: [plan.md](./plan.md)

Entities from the spec's Key Entities section (spec.md:333-331), each tagged with whether it
**EXISTS**, **EXTENDS** something shipped, or is **NEW**. Where the spec asked specifically —
Proposal / Agent Signal / Human Vote against `libs/vetting`, and Post-Incident Record against
`libs/scribe` — the block states what is reused and what is not, per research.md R3 and R4.

## Naming decision made here (do not defer to `/speckit.tasks`)

`Claim` collides. `libs/vetting/src/types.ts:313` already defines `Claim` as an **evidentiary
assertion** with states `staged | admitted | withdrawn`; the spec's Claim (spec.md:339) is
**exclusive ownership of a line of investigation**. Both would appear in the same post-incident
record, in the same repo, imported into the same files. **This model names the spec's entity
`LineClaim`** (event family `line.*`), leaves vetting's `Claim` untouched, and uses the word "claim"
in user-facing copy for `LineClaim` only. Research R4 flagged this as must-resolve-before-tasks.

## Ordering, ownership and where each entity lives

| Store | What lives there | Why |
|---|---|---|
| Postgres `timeline_events` (control plane) | Timeline Entry, and every Proposal / Agent Signal / Human Vote / LineClaim / Verdict / interrupt-spend as **events** | FR-001, Principle IV. `@@unique([incidentId, seq])`; `seq` server-assigned as `MAX(seq)+1` in one transaction under `withTenant` |
| Postgres `Organization` (tenant config) | Guardrail rule set (`guardrailConfig` JSON column) | A rule outlives every incident — tenant configuration, not incident truth. `workflowConfig`/`ssoConfig` precedent |
| Postgres `audit_log_entries` | Every guardrail permission decision (allowed **and** denied) | FR-038, hash-chained, `actorType: 'agent'` already exists in `ActorType` |
| Edge-local SQLite (per workspace) | Local Mirror rows, raw capture (7-day), the change journal's confirmed records | A6 local-first; FR-014 purge is one atomic `DELETE ... WHERE created_at < ?` |
| Edge-local JSONL (append-only, fsync) | Outbound spool (pending contributions) | Append-and-drain access pattern; ported from the CLI's spool semantics |
| Derived at read time (no storage) | Relevance Score | A routing decision, never persisted as a score — see that entity |

**No entity below introduces a parallel event store.** `EDGE_AGENT_INTEGRATION.md` §6.2 forbids it
and `PostgresContextDriver.attemptAppend` already appends through `IncidentsService.appendEventInTx`
inside the same transaction.

---

## 1. Incident — EXISTS, unchanged

The unit of investigation. Already modelled; this feature adds no field and changes no lifecycle.

- **Identity**: `incidentId` (uuid), scoped to `tenantId` under RLS.
- **Fields used here**: `status` (drives freeze-on-close and the signals grant's per-call re-check),
  `severity` (FR-019's escalation interrupt trigger reads its transitions).
- **Relationships**: one Incident → many Timeline Entries (ordered by `seq`); → many Participants;
  → many Agent Sessions; → many Proposals; → many LineClaims; → one Post-Incident Record.
- **Note for FR-019**: severity escalation is an interrupt trigger, so the router must read
  `severity.changed` **transitions**, not the current value — the direction matters (an escalation
  interrupts; a de-escalation does not).

## 2. Timeline Entry — EXISTS, extended by new event types only

- **Identity**: `(incidentId, seq)`, unique. `seq` is the **only** ordering authority (A7); local
  timestamps are advisory, and two contradicting updates in the same second resolve by `seq`.
- **Fields**: `seq`, `type`, `payload` (JSON), `actor` (`ActorRef`: `humanActorId`,
  `agentInstanceId`, `displayName`, `kind`), `occurredAt`.
- **New event types this feature adds** (all additive; none replaces an existing type):

| Event type | Emitted by | Purpose |
|---|---|---|
| `edge.capture.summarized` | Edge daemon | FR-008/FR-011 — a summarized capture entry, never raw output |
| `line.claimed` / `line.released` / `line.transferred` | core-api | FR-029 arbitration outcome, FR-039 handoff |
| `proposal.opened` / `proposal.withdrawn` | core-api | FR-024 |
| `proposal.signal` | core-api (agent-attributed) | FR-024 — **its own type**, never `claim.corroborated` |
| `proposal.voted` | core-api (human-attributed) | FR-027 |
| `proposal.decided` | core-api (derived) | FR-030/FR-031, carries the denominator snapshot |
| `line.ruled_out` | core-api (derived from a rejecting `proposal.decided`) | FR-019/FR-023 — see the gap below |
| `edge.interrupt.delivered` | core-api | FR-020 budget accounting |
| `edge.action.refused` | core-api (SYSTEM actor) | FR-037 room-visible mirror of the audit record |

- **Additive field on the projection type**, not the event: `TimelineEntry.actorKind?:
  'member'|'guest'|'agent'` in `libs/scribe/src/types.ts:41-47`, so FR-050 can distinguish a human
  from an agent at *entry* granularity, not only at participant granularity.
- **Gap this closes, deliberately**: `libs/context-frame/src/brief.ts:20-24` records that no event
  in this codebase means "this claim was actively disproven," so `FrameBrief.disproved` is always
  `[]`. `line.ruled_out` is that event. **Two of FR-019's four interrupt triggers and all of FR-023's
  exclusionary-first ordering are inert until it exists**, so it must land before or with the router.
- **Client idempotency (FR-003/FR-010)**: the write path must accept a **client-supplied**
  `idempotencyKey`. `ContextAppendIdempotency` (`schema.prisma:971`,
  `@@unique([incidentId, idempotencyKey])`) and the advisory-lock replay-returns-original logic in
  `postgres-context-driver.ts:235-300` are already built; `EdgeService.append` currently mints
  `randomUUID()` per call (`edge.service.ts:387`), so a client retry after a timeout duplicates the
  entry today.

## 3. Participant — EXISTS as a projection; the "joined humans" roster is NEW and is the largest
gap in this model

A human investigator joined to an incident.

- **Identity**: `humanActorId` (always the verified session subject, never client-supplied).
- **Projected fields**: presence (`joined`/`left`/stale), `displayName`, `kind`
  (`member`|`guest`|`agent`).
- **Derived per-participant state added by this feature**: `interruptsSpent` (folded from
  `edge.interrupt.delivered`, never a stored counter), `heldLineClaims`, `pendingVotes`.
- **The gap, stated plainly**: **no authoritative "currently-joined humans" set exists today**, and
  FR-030's quorum denominator needs one. `projectPresence` skips any participant lacking **either**
  id (`libs/edge-consolidation/src/projections.ts:43` is `if (!human || !agent) continue;`),
  making it a roster of human-plus-edge-agent
  *pairs* rather than of humans; `RoomStateService`'s live store defaults `kind` to `'agent'` with a
  24 h TTL; there is no `IncidentParticipant` model in `schema.prisma`. **A web-only human
  investigator with no edge agent is invisible to every roster that exists.** Building this roster
  is its own task group, not a field on an existing type.
- **Distinctness rule, reused not rebuilt**: `voterKey(actor)` (`libs/vetting/src/types.ts:587-592`)
  returns `human:<humanActorId>` for humans and `agent:<agentInstanceId>` for agents. This is what
  collapses a person's direct vote and their bridge's vote into one voter — already regression-tested
  in `libs/vetting/test/bridge-quorum.spec.ts`, which is US8 scenario 2 pre-tested.
- **Guest limitation to record**: `RealtimeGateway.authorize:271-284` requires an active `Membership`
  row, but a guest's subject is `guest:<uuid>` with no `User` or `Membership`. **Guests are REST-only
  today** — either widen `authorize` for edge-scoped guest sockets or state that guests are out of
  scope for push (FR-002).

## 4. Agent Session — EXTENDS the shipped edge session

An investigator's AI harness session bound to an incident.

- **Identity**: `agentInstanceId` — **server-issued at join**, never client-supplied. This is the
  invariant `apps/core-api/src/vetting/participant-actor.service.ts:19-45` enforces, and the reason
  #249 was a real shipped bug.
- **Credential**: unchanged — the same 15-minute single-use `/j/<code>` ticket
  (`aud: landfall-edge-ticket`) redeemed for an 8-hour session (`aud: landfall-edge`, claim
  `edge:{slug,incidentId}`). Single-use is event-sourced as `edge.ticket.redeemed {jti}` under
  optimistic concurrency, so two concurrent redeems race on `seq` and the loser sees the winner's
  event — correct across replicas with no shared mutable store.
- **New fields**: `attachTier: 'full' | 'default' | 'minimum'` (FR-032/FR-033);
  `harnessId` + `adapterVersion` (from the ACP registry, so an attach failure names the pin);
  `capabilities` (what the adapter actually advertised, so FR-040's fallback is a decision, not a
  guess).
- **State transitions**: `attaching → attached(tier) → degraded(lower tier) → detached`. **`degraded`
  is required, not decorative**: FR-040 says a failed higher tier must fall back to a working lower
  one, and SC-012 says a total Landfall failure must not stop the harness. A session that cannot
  reach `degraded` is a session that can block an investigator.
- **Full-tier residual to design around**: the Claude adapter passes
  `settingSources: ['user','project','local']`, so a responder's own `allowedTools` allow-rules can
  auto-approve **before** `canUseTool` is consulted — measured in
  `tools/spikes/agent-sdk-streaming/FINDINGS.md` §3. The session must **assert that a permission
  request was observed** rather than assume it, and surface pre-existing allow-rules as an attach
  precondition (FR-036 forbids altering the investigator's config).

## 5. LineClaim — NEW (the spec's "Claim")

Exclusive ownership of a line of investigation, arbitrated centrally.

- **Fields**: `claimId`, `incidentId`, `lineKey` (normalized subject string), `label` (human text),
  `holder: ActorRef` (human only — an agent cannot hold a line), `claimedAtSeq`,
  `state: 'held' | 'released' | 'transferred'`, `releasedAtSeq?`, `transferredTo?`.
- **Arbitration (FR-029)**: exactly one claim succeeds on a concurrent race, and **both parties are
  informed**. Implemented with the same optimistic-concurrency shape `EdgeShareService.consume` uses
  for single-use tickets — the losing append sees the winner's event at the expected `seq` and
  returns a losing outcome rather than an error. No new locking primitive.
- **Why this is not `libs/vetting`'s `Claim`**: different subject (a line of work, not an assertion),
  different exclusivity (one holder, not a tally), different lifecycle (releasable/transferable, not
  sticky-once-admitted), and a different consequence.
- **Why this is not `projectActivitySummary`'s "doing" string**
  (`libs/edge-consolidation/src/projections.ts:95`): that is advisory, non-exclusive, unarbitrated
  and not retained. It is the closest existing thing and it is not close enough.
- **Feeds**: FR-007 (claims shown before unconfirmed hypotheses on join), FR-019's own-line-ruled-out
  interrupt trigger, FR-039's explicit-confirmation transfer, and the post-incident record's
  `ownership` section.
- **Abandoned claim — RESOLVED 2026-08-31** (Clarifications follow-up; `spec.md` FR-029 and the edge
  case at spec.md:226), superseding this section's earlier "no expiry rule is defined here": a claim
  **auto-releases when the claimant's presence heartbeat lease expires** — the *same* liveness signal
  FR-030's quorum denominator consumes (T038), never a claim-specific TTL, timer or grace period. One
  mechanism, two consequences; a second threshold would be exactly the drift `quorum.ts`'s own
  extraction exists to prevent. `state` moves to `'released'` with a reason distinguishing an
  expiry-release from a voluntary one, so the record's `ownership` section can tell them apart. Once
  released the line is claimable by anyone through the arbitration path above, the returning
  investigator included, with **no returning-owner priority and no reservation window**. Releasing a
  claim does not remove the investigator from the room — membership and history are untouched.
  Implemented by T220, asserted by T039.

## 6. Proposal — NEW entity, hosted in `libs/vetting`, reusing its identity primitives but NOT its
quorum function

A statement awaiting a decision, typically that a resource is or is not implicated.

- **Fields**: `proposalId`, `incidentId`, `statement`, `subject` (the implicated resource),
  `openedBy: ActorRef`, `openedAtSeq`, `state: 'open' | 'accepted' | 'rejected' | 'withdrawn'`,
  `denominatorSnapshot` (see below), `decidedAtSeq?`.
- **Placement**: `libs/vetting/src/proposals.ts`, beside `claims.ts`/`admission.ts` — for exactly the
  reason `libs/vetting/src/index.ts:19-24` records for keeping feature 034 inside this lib rather
  than a sibling package: "two libs guarantee two quorum implementations."
- **What is reused**: `voterKey`, `isAgentActor`, `hasMemberIn`, and **`tallyPositions`**
  (`quorum.ts:60-87`), whose latest-wins `active.set(key, p)` map gives FR-028's replace-not-accumulate
  for free and is already tested.
- **What is NOT reused, and why** (research.md R3):
  - `meetsCorroborationQuorum` (`quorum.ts:113-115`) is `supporters >= min && humanSupporters >= 1` —
    **agents count toward `supporters`**, and `quorum.spec.ts:131-133` asserts that as *desired*.
    FR-025 excludes agents entirely. Its own docstring forbids parameterizing the human requirement
    ("not a parameter"), and `quorum.spec.ts:110-113` tests for the absence of such an argument.
  - `decideAdmission` counts agent corroborations into `effectiveCorroborators`
    (`admission.ts:127-139,182`) and uses fixed per-class bars, not a moving majority.
  - **`ADMISSION_GATE_ENABLED` is `false` in every environment today** (`.env.example:85`), and the
    `!gateEnabled` branch admits every claim unconditionally (`claims.ts:288-291`). A Proposal
    modelled as a claim variant would **silently auto-accept every proposal everywhere**.
- **New decision function**: `decideProposal(tally, joinedHumans, opts) -> { verdict:
  'accepted'|'rejected'|'pending', humanFor, humanAgainst, required }`. Three-valued because FR-031
  needs REJECTED as a first-class outcome to route an interruption to anyone working a contradicted
  line; `meetsCorroborationQuorum` returns a boolean for one direction and `decideQuarantine` returns
  `{quarantine, trigger?}` — neither can express it.
- **Required additive change to `ActorTally`**: today `byKind` is populated **only** inside the
  `if (p.support)` branch (`quorum.ts:75-84`), so human NO votes are not recoverable at all. Add
  `byKindOppose` alongside it, leaving `byKind`/`support`/`oppose`/`net`/`distinct` byte-identical so
  `decideQuarantine`, `decideAdmission`, `computeTally` and `attention.ts` are untouched.
- **`denominatorSnapshot` — required by Principle IV, not optional.** FR-030's denominator
  ("currently-joined humans") moves during the vote: a proposal can flip accepted→pending purely
  because someone joined or dropped, with no vote cast. The verdict is therefore materialized as a
  `proposal.decided` event carrying `{ joinedHumanCount, required, humanFor, humanAgainst,
  voterKeys[] }` — the feature-034 `outcomeSnapshot` precedent (`libs/vetting/src/types.ts:464`) —
  so a record generated later reproduces the verdict deterministically and
  `libs/scribe/test/postmortem.spec.ts:327`'s whole-draft determinism assertion keeps holding.
- **No forcing function — RESOLVED 2026-08-31 as a deliberate property**, not left unresolved
  (Clarifications follow-up; `spec.md` FR-030). Five joined humans and two votes is `pending`
  **indefinitely, by decision**: no timeout, no auto-escalation, no abstention rule, no participation
  floor, no override role, and feature 034's freshness/decay machinery is **not** borrowed as a
  substitute — every one of them would write an incident-state change with no human behind it, which
  FR-026 forbids. `'open'`/`pending` is a resting state, not a stalled one; the only exit other than a
  majority is `proposal.withdrawn`, authorized to the proposal's author. Because the denominator moves
  with presence, a proposal can also return from majority-reached to `pending` with no vote cast —
  correct, and the reason `denominatorSnapshot` above exists. Implemented and asserted by T114.
- **Withdraw race** (spec.md:224): a vote arriving on a just-withdrawn proposal is accepted into the
  log (the log is append-only) but does not change a terminal state; the voter is told the outcome.

## 7. Agent Signal — NEW record type; structurally excluded from quorum

Evidence from an agent supporting or contradicting a Proposal.

- **Fields**: `signalId`, `proposalId`, `actor: ActorRef` (`kind: 'agent'`, `agentInstanceId`
  server-issued), `position: 'support' | 'oppose'`, `confidence`, `examinedArtifacts[]`, `reason?`,
  `atSeq`.
- **Why a new type rather than reusing `Corroboration`**: `Corroboration` is
  `{claimSeq, position, actor, reason?, at}` (`libs/vetting/src/types.ts:361-368`) — **no confidence
  and no examined-artifacts fields** — and `positionEvent` (`events.ts:200-211`) emits the *same*
  event type for humans and agents, discriminated only by `actor.kind`. FR-024 requires separate
  record types and FR-050 requires them structurally separable in the export.
- **FR-025 is enforced structurally, not by a flag**: agent positions are **never passed into the
  tally at all**. Asserted by a test mirroring `quorum.spec.ts:135-139` so the exclusion is a
  property of the call, not a boolean someone can flip.
- **Known residual, inherited not introduced** (`participant-actor.service.ts:36-45`): an agent that
  omits `agentInstanceId` is attributed to its owning human, and would have its signal counted as
  that human's vote. A standing property of the whole edge surface (feature 006 INV-1), but FR-025
  makes it materially worse because Edge's premise is that agents produce signals continuously.
  Close it (a `for: 'agent'` token claim at redeem time) or explicitly re-record it as accepted.
  **RESOLVED 2026-08-31 (T116), as TWO decisions rather than one** — full record in `research.md`
  R3's open risks. The AMPLIFICATION is **closed structurally**: an agent position is a
  `proposal.signal`, a different event type, and the tally folds `proposal.voted` **only**, so no
  agent position reaches a tally by any path — and the signal route *refuses* a caller who does not
  resolve to `kind: 'agent'` rather than filing its evidence under a person's name. The BASE residual
  (an agent omitting the id and casting a vote recorded as its human's) is **re-recorded as
  accepted**: it is feature 006 INV-1 unchanged, and closing it needs a `for: 'agent'` token claim
  that changes the token family and therefore the CLI contract, which FR-032 puts outside this
  feature.

## 8. Human Vote — NEW record type; the only thing that changes incident state

- **Fields**: `voteId`, `proposalId`, `actor: ActorRef` (`kind: 'member'|'guest'`), `position`,
  `reason?`, `atSeq`, `castVia: 'panel' | 'web' | 'chat-bridge'`.
- **FR-026 enforcement, reused verbatim**: `ParticipantActorService.assertHumanDecision(actor, what)`
  (`participant-actor.service.ts:92-96`) already refuses an agent on a human-only decision. Reuse it;
  do **not** reimplement — a client-supplied `kind` must never be trusted, and this is the one place
  that is enforced.
- **FR-027**: recorded against an identified human with a timestamp; `humanActorId` is always the
  verified session subject.
- **FR-028 (replace, not accumulate)**: falls out of `tallyPositions`'s latest-wins map keyed on
  `voterKey` — a person's second vote replaces their first, and a vote cast in the panel and a vote
  cast through the chat bridge collapse to one voter.
- **`castVia` matters for US8**: the duplicate-vote guard only holds if a Slack-cast vote carries the
  **same `humanActorId`** a panel vote would. Only the forward mapping (Landfall email → Slack user
  id, via `users.lookupByEmail`) exists today, stored on the on-call roster projection for PagerDuty
  responders only. Research R10 flags the reverse mapping as US8's highest-risk item: fudging it with
  a Slack-scoped synthetic id makes the same human count twice, and **the failure looks like
  consensus rather than like a bug**.

## 9. Relevance Score — NEW, and deliberately **not a stored score**

The routing decision for a given event and participant.

- **Shape**: `RoutingDecision = { tier: 'available-on-read' | 'next-turn' | 'interrupt' |
  'suppressed', trigger, attribution, contributions[], rank }`.
- **Not persisted.** It is recomputed per (event, participant) by a pure function
  (`libs/context-frame/src/route.ts`) with `now` injected, so deterministic scenarios double as evals
  (Principle VII). What *is* persisted is the **consequence**: `edge.interrupt.delivered`, one event
  per spent interrupt.
- **`rank` is explanation-only** — it orders within a tier and decides nothing, the exact role
  `deriveLevel()` plays at `libs/vetting/src/admission.ts:224` ("EXPLANATION ONLY. It never decides
  anything above.").
- **Evaluation order is the safety property**, not an implementation detail:
  1. author suppression, first and unconditionally — `isOwnEvent` (`delta.ts:27`), which compares
     `humanActorId` **and** `agentInstanceId` so an edge agent never matches its owner's web session
     (FR-017);
  2. the closed four-member interrupt allow-list (FR-019) — structural, like
     `PRODUCT_FLOOR.maxAgentOnlyClass` (`libs/vetting/src/kinds.ts:130-131`), so no weight retune can
     promote a fifth class;
  3. the budget clamp — at the ceiling an item **demotes to `next-turn`, never drops**
    (`decideAdmission`'s invariant 4: "staged is never silently lost");
  4. exclusionary-first sort, then `seq` (FR-023), mirroring `attention.ts:348`'s replay-stable
     `byUrgencyThenSeq`.
- **Composes, never forks**, the shipped `classifyEvent` (`delta.ts:71`), whose `addressed /
  substantive / routine` classes map onto the tiers. **FR-016's three urgencies and `DeltaClass`'s
  three classes are different axes that happen to both have three values** — the mapping must be
  stated explicitly, because `addressed` currently includes every `status.changed` and
  `severity.changed`, which FR-019 would only sometimes make an interruption.
- **Interrupt budget (FR-020)**: `INTERRUPT_POLICY` table with default `maxInterruptsPerParticipant:
  4`, a per-incident override, a hard structural cap the override cannot cross, and `clampToCeiling()`
  applied **inside** the decision function — `kinds.ts:9-11`'s reason: "a caller that skips
  validation, or a value that reached the database by any other route, still cannot weaken the gate."
- **Fail direction**: if the timeline read backing the spend fold fails or is stale, the router fails
  **closed** (demote to next-turn). This is the opposite of `RedisThrottlerStorage`'s documented
  fail-open, which is why that mechanism was rejected for the budget.
- **Must log the fired rule per interrupt**, or SC-005's survey has nothing to correlate against and
  the ceiling cannot be tuned at all.
- **Two of the four interrupt triggers are inert until `line.ruled_out` and `LineClaim` exist** —
  sequencing constraint, not a nice-to-have.

## 10. Local Mirror — NEW (Edge-local)

A participant's local copy of incident state with a position marker for reconciliation.

- **Store**: SQLite (`node:sqlite` `DatabaseSync`), one database per workspace under an **Edge-owned**
  state dir (`XDG_STATE_HOME`/`~/.local/state`, never `XDG_RUNTIME_DIR` — tmpfs and wiped on reboot
  where it exists at all; on the macOS-only FR-047 target it is simply unset, so the rule is a
  hard-coded choice rather than an inherited hazard),
  `0700` dirs / `0600` files, WAL, `secure_delete=ON`.
- **Tables**: `mirror_entry(seq PK, incident_id, type, actor_json, payload_enc, created_at)`;
  `cursor(incident_id PK, as_of_seq, fetched_at)`; `capture(id PK, incident_id, kind, created_at,
  redaction_count, payload_enc)`; `change_journal` (see Guardrail/uninstall below).
- **Encryption**: payload columns are AES-256-GCM (`node:crypto`), per-row nonce, `(id, created_at)`
  as AAD, key in the macOS Keychain. `id`/`created_at`/`incident_id`/`kind`/`redaction_count` stay
  **plaintext** so the reaper and the offline queue work without the key. **`PRAGMA key` is not an
  option** — verified on Node 22.23.1 that `node:sqlite` accepts it, silently ignores it, and leaves a
  readable `SQLite format 3.` file. FileVault is not an answer either: it protects a powered-off disk,
  not a running laptop, which is FR-014's actual threat.
- **Hydration**: `GET .../edge/context/frame` (returns `version = asOfSeq + 1` plus an
  established-vs-working-theory brief and participants) → `GET .../edge/context/delta?sinceVersion=`,
  a chain already regression-tested (`edge-context-frame-cursor-chaining.integration-spec.ts:36`) →
  then follow the push stream; poll `delta` while disconnected, exactly as `useLiveRoom.ts` degrades.
- **Reconciliation (FR-003)**: track `lastSeq`, emit `resync { sinceSeq }` on reconnect, dedupe by
  `seq`. Read `apps/web/src/features/warroom/hooks/useLiveRoom.ts` as the specification — its
  `error`-means-disconnect handling (89-93) and connect-time refetch (66-72) are hard-won.
- **Freshness (FR-004)**: every read returns the age. `readFrame` already carries `freshnessMs`;
  the mirror must surface it rather than silently serving stale state as current.
- **Reconciliation must read raw, not the delta**: `mirror.go` records that a delta-based mirror
  drops the viewer's own events — exactly what crash reconciliation must find — and "would pass every
  test that does not kill the process at the wrong moment, and then republish duplicates in
  production."
- **Retention (FR-014)**: 7 days on **wall-clock `created_at`**, one atomic
  `DELETE FROM capture WHERE created_at < ?`, triggered on start + hourly + incident close. Ordering
  copied from `voice-retention.service.ts`: bytes first, then the row conditionally, then record the
  purge, so a crash mid-purge converges and never claims data is gone while it exists. **A backward
  clock jump means "do not purge," never "purge everything"** — explicit guard, explicit test.
- **Unresolved conflict, flagged not resolved**: FR-010 (retain until connectivity returns) and
  FR-014 (unconditional 7-day purge) collide for a responder offline more than 7 days. FR-014 is
  written unconditionally, so the recommendation is to purge the spool too **and tell the participant
  what was dropped** — consistent with `spool.Abandon`'s rule that silently dropping a responder's
  findings is the quiet failure FR-012 forbids.
- **Must not share a state directory with the CLI** — the CLI's spool "assumes a single owner per
  file and takes no cross-process lock." Assert the separation in a test.

### Outbound spool (companion to the mirror)

Stays **append-only JSONL + fsync per write**, not SQLite: the access pattern is append-and-drain, and
the CLI's state machine (Queued → Publishing → Published/Abandoned, with `Claim` taken *before* the
network call so a crash reads as "outcome unknown") plus temp-file+rename compaction and
torn-trailing-line discard are worth porting rather than rediscovering. Bounded, and **refuses rather
than drops** when full.

## 11. Guardrail — NEW; tenant configuration plus a local decision point

A rule constraining what actions agents may take while an incident is active.

- **Storage**: `Organization.guardrailConfig` JSON column — tenant config, not timeline truth,
  following `workflowConfig`/`ssoConfig`/`edgeAutoAttachEnabled` (`schema.prisma:65-100`).
  **Default-OFF**, admin-gated, and **404-not-403 when off**, the posture `DeclaredIntentService`
  argues for ("a refusal that says 'not allowed' also says 'this exists and your org could turn it
  on'").
- **Rule shape**: `{ ruleId, classification (closed server-side enum), action: 'refuse' |
  'require-human', reason }`. Closed enum for the same reason `INTENT_CATEGORIES` is closed — a client
  cannot invent vocabulary, and rule targets are validated against the enum at save time.
- **Distribution**: pushed at join, refreshed over the existing realtime channel, cached in the local
  mirror. **Never fetched per tool call** — A6, SC-008 and FR-013 all forbid it.
- **Decision (FR-037)**: evaluated locally inside the ACP proxy at ACP's own
  `session/request_permission` handshake, so "tell the agent why" rides a field the agent already
  reads. **Fails closed on the rules** (a stale-but-present rule set still refuses; staleness is
  surfaced, and a stale set may never *relax*); **fails open only when the daemon is absent entirely**,
  which FR-040/SC-012 require — and that state must be visible in the panel, not assumed.
- **Audit (FR-038)**: one action name `edge.action.decided` with `outcome: 'allowed' | 'denied'`,
  `actorType: 'agent'`, `actorId: agentInstanceId`, `targetType: 'agent_action'`,
  `targetId: '<tool>:<classification>'`, metadata `{ humanActorId, agentInstanceId, incidentId,
  ruleId, reason, decidedOffline }`. Writing on `allowed` too is what makes it "every permission
  decision." **Never the raw command** — classification + rule id only. Appended to the existing
  hash-chained log, never a parallel one.
- **Delivery of the audit entry is at-least-once with an idempotency key** — the recorded Principle
  IV deviation (plan.md Complexity Tracking), paired with a best-effort SYSTEM-actor
  `edge.action.refused` timeline event so the room sees it immediately.
- **Two meanings of "permission decision" stay structurally distinct**: a rule-based refusal and a
  human answering a request are different mechanisms with different actors and latencies. If they
  share one endpoint or one action name, FR-050 cannot separate "a rule refused this" from "a named
  human refused this."
- **Honest limit**: an investigator can quit Edge and the guardrail is gone — FR-040/SC-012 *require*
  that. FR-037 is a guardrail against an agent's mistake, not a control against a determined human.

### Change journal (FR-044/FR-045, uninstall)

Not in the spec's entity list, but it is the durable record FR-044 requires and it belongs here.

- **Where**: append-only JSONL at `/Library/Application Support/Landfall/edge-changes.jsonl` (system)
  and `~/Library/Application Support/Landfall/edge-changes.jsonl` (per user, where harness config
  lives). Written **before** the config write (intent, then confirm).
- **Per record**: absolute target path, dotted key path or array position, the exact value written,
  sha256 of the file before and after, ISO timestamp, Edge version, stable `changeId`.
- **Every written value also carries an inline marker**, so a lost or truncated journal still leaves
  the change identifiable — the journal makes it reversible *exactly*, the marker makes it
  identifiable *at all*.
- **Edge's own files are not journaled** — the pkg receipt is their bill of materials
  (`pkgutil --pkg-info/--files ai.landfalls.edge`, then `pkgutil --forget`), so the uninstaller stays
  correct across versions without a hardcoded list that drifts silently.
- **Reversal states** ported from feature 049: `present` / `outdated` (byte-equal to an enumerated
  superseded form) / `conflict` (ours by marker but hand-edited → **never touched, never deleted**) /
  `absent`; remove only byte-equal elements and **prune containers we emptied**, which is literally
  what SC-010 measures.
- **Report vocabulary** (FR-045), reused verbatim: `removed` / `left-in-place` / `not-installed` /
  `failed`, nonzero exit only on `failed`, plus `--json` for an MDM uninstall script.

## 12. Post-Incident Record — EXTENDS `libs/scribe`'s `PostmortemDraft`

**Extends, does not replace.** `buildPostmortem` stays the single post-incident projection —
`postmortem.ts` is already the consumer-of-owning-libs seam that features 029, 034 and 113 each added
a section to without forking the record, and FR-049 says "a post-incident record", singular.

- **Already satisfied** (no work): the deterministic fold itself (`postmortem.ts:31`, locked by a
  whole-object `toEqual` determinism test at `libs/scribe/test/postmortem.spec.ts:327`);
  `PostmortemDraft.timeline`; `ParticipantSection` keyed `humanActorId::agentInstanceId`
  (`libs/scribe/src/postmortem.ts:128`) as "what each participant investigated", with the diagnosis agent getting its
  own section like a human; `ParticipantSection.kind` carrying FR-050's distinction at *participant*
  granularity.
- **New sections, each built in the lib that owns the domain and only *folded* by `postmortem.ts`**
  (the `appendix.ts` pattern):
  - `decisions` — Proposals with their signals, votes and verdict, humans and agents structurally
    separated (FR-050);
  - `ruledOut` — lines with the window in which the ruling held (FR-006 / US7-AS3);
  - `ownership` — LineClaims and their transfers.
- **Additive fields on existing types**: `TimelineEntry.actorKind`; display-name resolution for
  `RemediationLedgerEntry.approvedBy`/`executor`, which are **raw payload id strings today**
  (`postmortem.ts:161,168`) rendered raw in the UI, violating the codebase's own
  display-name-never-raw-id rule (`libs/vetting/src/appendix.ts:28`, `libs/vetting/src/claims.ts:75-76`).
- **What must be widened, not just added**: `WrongContextSummaryEntry.voteOutcome` is a flattened
  string "3 concur / 1 dissent" (`libs/vetting/src/summary.ts:12`) that discards the human/agent split its own source
  already has (`ConfidenceTally.concurByKind`) and never names a voter; `ConsideredNotAdmittedEntry`
  drops `Claim.positions` — the `Corroboration[]` carrying a full `ActorRef` per voter — entirely; and
  `wasContested` collapses quarantine→restore to a boolean with no timestamps. **The data is upstream;
  the section builders flatten it.** FR-050 and FR-006 both need it back.
- **FR-051 redaction — zero coverage today, anywhere.** `buildPostmortem` copies payload text verbatim
  (`s(p.text)` at `postmortem.ts:76`), the controller returns the draft unfiltered, and the store is
  unredacted (`incidents.service.ts:263-289` persists payloads as-is with no secret filter). The
  boundary belongs in `apps/core-api/src/scribe/scribe.service.ts` — the projection stays pure, the
  service owns redact-then-serialize, matching how `mapping.ts` owns `serializeToolResult`. Reuse
  `libs/mcp-gateway/src/redact.ts`'s **detectors and fail-closed posture, not its function**: its
  `RAW_ID_KEYS` (`redact.ts:56-69`) drops `humanactorid`/`remediationid`/`incidentid` — keys the draft
  legitimately carries — and `assertNoRawIdentifiers` would **throw on `PostmortemDraft.incidentId`
  today**.
- **Two tensions to resolve explicitly, not silently**: (a) the voice digest is copied verbatim **by
  design** (`postmortem.ts:364-389`: "untrusted conversation data folded into the draft, never
  interpreted (constitution V)"), so redacting it at the record boundary conflicts with that invariant
  and with feature 020d's tests; (b) FR-051 says "no unredacted secrets **or customer data**", and
  **nothing in this repo detects customer data or PII** — scope it (secrets and identifiers enforced
  structurally; customer data handled by FR-009's edge redactor plus a human review gate) or SC-007 is
  unfalsifiable.
- **Visibility caveat that will otherwise bite silently**: `apps/web/src/api/warroom.ts:232`'s
  `Postmortem` interface is a hand-maintained **partial mirror** that already omits `timeline`,
  `artifacts` (feature 113) and `onCall` (feature 028) — **two shipped sections are projected
  server-side and never rendered.** Extending the draft does not make the record visible; either
  budget the mirror plus `PostmortemPage.tsx` edits, or move the type into `libs/contracts`.
- **No export artifact exists** (`apps/web/src/pages/PostmortemPage.tsx:291`: "export/publish is a later feature"). If
  SC-013's "available" means an exported, redacted document, that is net-new build in this feature,
  not an extension.

### 12.1 The event vocabulary Edge capture emits — DECIDED (T191, 2026-08-31)

**Decision: Edge capture keeps emitting the shipped `edge.*` vocabulary. No new capture event type
is introduced for the record.** FR-049's completeness depends on knowing which family the record
reads, and this settles it rather than leaving each implementer to pick.

What the record folds, and where each family comes from:

| Family | Emitter | What the record does with it |
|---|---|---|
| `edge.finding` / `edge.query` / `edge.hypothesis` / `edge.widget` / `edge.action.proposed` | Edge daemon → core-api | `ParticipantSection` (keyed `humanActorId::agentInstanceId`, `postmortem.ts:128`) **and** a `TimelineEntry` stamped with `actorKind` (T180) |
| `edge.capture.summarized` | Edge daemon | **Publishes as an `edge.finding`** — see below |
| `artifact.shared` | core-api (feature 025) | `artifacts` + the SAME participant key |
| `proposal.*` | core-api | the `decisions` section (T181) |
| `line.claimed` / `.released` / `.transferred` | core-api | the `ownership` section (T183) |
| `line.ruled_out` | core-api (derived) | the `ruledOut` section (T182) |
| `remediation.*` | core-api (feature 007) | the ledger, with `approvedBy`/`executor` resolved to display names (T186) |

**Why reuse rather than add.** `ParticipantSection` already keys on `humanActorId::agentInstanceId`
and the artifact case at `postmortem.ts:220` deliberately reuses that same key so one contributor
sharing both a finding and an artifact accumulates under ONE section, never two (FR-002). A new
capture event type would need its own case in the switch, its own participant-key handling, and its
own re-derivation of the same attribution — three places for FR-002 to break, for no new
information. It is *cheaper and safer than new types*, exactly as T191 states.

**The one consequence worth naming:** `edge.capture.summarized` (the daemon's own family, §2) is
therefore a LOCAL event. What reaches the incident timeline after FR-009's redaction is an ordinary
`edge.finding`. That is deliberate — the record must not distinguish "Dana typed this" from "Dana's
harness was observed doing this" by event TYPE, because both are Dana's contribution and both are
attributed to Dana; what the record distinguishes is HUMAN from AGENT, which is
`TimelineEntry.actorKind` and `ParticipantSection.kind`, not the event name.

### 12.2 Where the section builders live — CORRECTED against the live source (T182/T183)

`tasks.md` T182/T183 name `libs/context-frame/src/ruled-out-section.ts` and
`libs/context-frame/src/ownership-section.ts`. **Those paths are stale; the sentence beside them is
the binding half** (*"Built in the lib owning `LineClaim`/`line.ruled_out`"*). That lib is
`libs/edge-consolidation` — `src/line-claims.ts` declares `LINE_EVENT_TYPES`, `LineClaimEntry`,
`projectLineClaims` and `projectRuledOutLines`; `libs/context-frame` only *consumes* them
(`brief.ts`, `route.ts`). Building the sections in `context-frame` would have inverted the
dependency and split the `line.*` vocabulary across two packages. Shipped as:

- `libs/edge-consolidation/src/validity-window.ts` — FR-006's mechanism (T184)
- `libs/edge-consolidation/src/ruled-out-section.ts` (T182)
- `libs/edge-consolidation/src/ownership-section.ts` (T183)
- `libs/vetting/src/decisions.ts` (T181) — unchanged from the plan; `libs/vetting` does own
  Proposal/Vote/Signal.

### 12.3 The visibility fix, resolved the permanent way (T189)

`apps/web`'s hand-maintained `Postmortem` mirror is **gone**. `PostIncidentRecord` (the draft plus
FR-051's redaction note) is declared once in `libs/scribe/src/types.ts` and imported by both the
server (`ScribeService`) and the client (`libs/warroom-ui/src/api/warroom.ts`, type-only). The two
sections that had been projected since they shipped and never rendered — `artifacts` (feature 113)
and `onCall` (feature 028) — plus `timeline` and US7's three new sections are now rendered by
`PostmortemPage.tsx`. This is T189's *preferred* option ("it removes the drift class permanently")
rather than a one-time widening of the copy.
