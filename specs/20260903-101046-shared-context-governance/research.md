# Research: Main-Context Governance Visibility

**Feature**: `20260903-101046-shared-context-governance` | **Date**: 2026-09-03
**Method**: five parallel read-only source sweeps (admission/vetting, Edge decisions and interrupts,
canvas widget system, agent context delivery and the timeline store, org settings/scribe/redaction),
then targeted verification of every mechanism the design leans on. Every claim below cites the live
file and line it was checked against. Where a first-draft assumption was wrong, the correction is
recorded rather than silently replaced.

## R0. Correction: the CLI submodule in this checkout is stale, and the plan must not read it

`git submodule status external/landfall-cli` shows `+a5f8399` (v0.5.0, Node) while the repo pins
v0.7.5 (Go, commit `2ea6400e`). One sweep cited `external/landfall-cli/src/tools.mjs` and
`client.mjs`; those files belong to the deleted Node implementation and are not what customers run.
**Decision**: nothing in this feature depends on CLI source. Every pull-recording hook is server-side
on routes the companion and CLI already call. The one CLI-facing fact the plan uses is the route list
the Edge companion's own client declares it reuses as-is (`apps/edge/src/daemon/control-plane/client.ts:4-11`).

## R1. What "the main context" is, in code

Two admission mechanisms exist and are composed at one chokepoint:

- **Findings**: `libs/vetting` claims. Lifecycle `staged → admitted | withdrawn`
  (`libs/vetting/src/types.ts:303`); demotion returns a claim to staged. Events
  `claim.staged | claim.corroborated | claim.contested | claim.verified | claim.admitted |
  claim.demoted | claim.withdrawn | admission.policy.tightened` (`libs/vetting/src/events.ts:157-166`).
  The projection `projectClaims` (`libs/vetting/src/claims.ts:138-384`) yields `admittedSeqs`, the
  inclusion set the context filter and the room feed consume (`types.ts:537`).
- **Proposals**: Landfall Edge. Lifecycle `open → accepted | rejected | withdrawn`
  (`libs/vetting/src/proposals.ts:102`). Events `proposal.opened | proposal.signal |
  proposal.voted | proposal.decided | proposal.withdrawn` (`proposals.ts:80-89`). Verdict by strict
  majority of currently-joined humans, `decideProposal` (`proposals.ts:238-265`), denominator from
  `JoinedHumansService.foldRoster` (`apps/core-api/src/edge/joined-humans.service.ts:152-275`).
- **The chokepoint**: `apps/core-api/src/vetting/context-filter.ts:20`,
  `admittedOnly(excludeQuarantined(timeline), viewer, opts)`. Quarantine (feature 029) is applied
  first so admission can never weaken it.

**Decision**: the governance view is a **read model composed from the three existing projections**
(`projectClaims`, `projectVetting`, `projectProposals`) plus one new event family (pulls). No new way
for an item to enter or leave the main context is introduced. The composition lives in
`libs/vetting/src/governance.ts`, beside the quorum code, for the reason `libs/vetting/src/index.ts:19-24`
records for feature 034: two libs guarantee two quorum implementations.

**Rejected**: a stored `context_items` table. Principle IV makes the timeline authoritative and every
existing governance surface is a pure fold; a table would be a second truth that the post-incident
record (`libs/scribe/src/postmortem.ts:64`, a pure fold with a whole-object determinism test at
`libs/scribe/test/postmortem.spec.ts:102`) could never reconcile against.

## R2. "Voted out after entering" is not reachable for claims today

`FLAGGABLE_TYPES` (`apps/core-api/src/vetting/vetting.service.ts:48-54`) is `chat.message,
agent.message, agent.finding, edge.finding, agent.hypothesis.raised`. A claim's identity is the seq
of its `claim.staged` event, and `libs/context-frame/src/brief.ts:13` states it outright:
"Quarantine (029) targets chat/finding/hypothesis events, never claim.staged." Feature 034's design
(research D8) said contesting an admitted claim *is* 029's path, but the allow-list was never widened,
so a flag on an admitted claim returns 400. The same is true of an accepted proposal's
`proposal.decided` event.

**Decision**: widen `FLAGGABLE_TYPES` with `claim.staged` and `proposal.decided`. This is the
smallest change that gives both item kinds one removal mechanism, and it reuses everything 029
already has: `context.flagged → context.voted → context.quarantined → context.restored`, the
quarantine quorum (`libs/vetting/src/policy.ts:33-52`), human-only restore/override
(`vetting.service.ts:161, :183`), and the existing `excludeQuarantined` drop at the chokepoint. A
quarantined `claim.staged` row leaves agent context immediately because quarantine is applied before
admission; `projectClaims` stays sticky (`claims.ts:15-20`) and is not touched, and the governance
projection composes `quarantinedSeqs` over `admittedSeqs` to derive *removed*.

**Consequence to record**: quarantining a `proposal.decided` event removes the verdict from agent
context but does not undo a `line.ruled_out` that a *rejected* verdict derived
(`apps/core-api/src/edge/proposals.service.ts:590-654`). Only accepted verdicts are "in the main
context", so this feature's removal applies to accepted verdicts; a rejected verdict's rule-out is
already covered by the existing line-claim path and is out of scope.

## R3. Vote reasons on removal do not exist, and the spec requires them

`context.voted` carries no reason (`libs/vetting/src/events.ts:73-82`); `VoteBody` is
`{targetSeq, stance?, agentInstanceId?}` (`vetting.controller.ts:33`); the web `Vote` type has none
(`types.ts:81-86`); the web `ContextItemVetting` type drops `votes` entirely
(`libs/warroom-ui/src/api/vetting.ts:33-41`) even though the server populates it
(`libs/vetting/src/vetting.ts:224`). `WrongContextSummaryEntry.voters` records `{by, kind, stance}` only
(`types.ts:203`).

**Decision**: add an optional `reason` to `context.voted` (payload, `Vote`, `VoteBody`, client) and
make it **required server-side when the stance is `concur` and the target is a main-context item**
(`claim.staged` or `proposal.decided`), per the clarified rule. Votes on chat messages and hypotheses
keep 029's current optional behavior, so no existing test changes meaning. `voters` in the wrong-context
summary gains `reason?` so the post-incident record can answer "why".

## R4. Pulls: nothing records a read of context today, by design

Verified negative across every read path:
- `RoomStateService.readFrame/readDelta/search` (`apps/core-api/src/edge/room-state.port.ts:219-326`)
  append nothing.
- `GET /o/:slug/incidents/:id/events` (`incidents.controller.ts:115-127`) appends nothing; an edge
  principal gets the filtered view via `visibleTo` (`:150-181`).
- The global audit interceptor skips every GET (`libs/observability/src/audit/audit.interceptor.ts:17,
  :116-118`).
- The only read recording anywhere is the hosted connector's `mcp.tool.call` audit row
  (`apps/core-api/src/mcp-gateway/mcp-gateway.service.ts:283-293`), best-effort, not on the timeline.
- No per-participant cursor exists server-side; `sinceVersion` is client-supplied and never persisted
  (`room-state.port.ts:262-273`).
- The Edge companion reuses exactly `GET …/edge/context/frame`, `GET …/edge/context/delta`,
  `GET …/events?sinceSeq`, `POST /j/:code/redeem` (`apps/edge/src/daemon/control-plane/client.ts:4-11`).
- The nearest precedent for "record that an agent received something" is `edge.interrupt.delivered`,
  a durable timeline event folded per request, never a counter
  (`libs/contracts/src/dto/edge-routing.ts:215-249`, `edge-routing.service.ts:645-670`), and the same
  file states that the pull tier appends nothing ("available-on-read IS THE ABSENCE OF A DELIVERY",
  `:286-288`).

**Decision**: a new durable timeline event `governance.pulled`, appended **server-side** by a
`ContextPullService` invoked from the three read paths above whenever the caller resolves to an agent
grant (`EdgeService.resolveAgentActor`, `edge.service.ts:292-301`, which forces `kind:'agent'` and
verifies the `edge.participant.joined` grant at `:378-413`). Payload carries the actor stamp, a
`channel`, and `throughSeq` (the head seq the read served). "Which items were included" is derived
by replaying the governance projection through `throughSeq`, not stored, so the event stays small
and Principle IV's replay property holds.

**Attribution per route (senior review M1/M2, corrected)**. A grant can only be resolved where the
request carries an `agentInstanceId`:
- `GET …/edge/context/delta` already takes `agentInstanceId` (`edge.controller.ts:132-142`): pulls
  record today for every client, the Go CLI's `get_updates` included.
- `GET …/edge/context/frame` takes nothing (`edge.controller.ts:119-122`; `readFrame(slug,
  incidentId)` at `room-state.port.ts:219`): the route gains `@Req()` and an optional
  `@Query('agentInstanceId')`, threaded into `readFrame` and resolved through the existing private
  `viewerActor` (`room-state.port.ts:332-336`). A frame read without the query is a human read and
  records nothing.
- `GET …/events` (`incidents.controller.ts:115-127`): the edge principal is `req.user.edge:
  { slug, incidentId }` (`libs/auth/src/token-verifier.ts:29-32`) with no agent identity, and a
  human guest's browser session is byte-identical to an agent's (`participant-actor.service.ts:17-36`),
  so an unqualified edge read must **not** record a pull (FR-014 forbids counting a web view). The
  route gains the same optional `agentInstanceId` query, verified through `resolveAgentActor`;
  absent means human.
- The Edge companion (`apps/edge`, this repo) sends `agentInstanceId` on frame and events reads. The
  Go CLI's `get_brief` frame read records a pull only once the CLI sends the query too; that is the
  CLI follow-up the spec's Out of Scope already names, and `get_updates` pulls are recorded meanwhile.

**Actor shape (senior review M3, corrected)**. No core-api append path writes `actorType:'agent'`:
`PostgresContextDriver.attemptAppend` hardcodes `'human'` (`postgres-context-driver.ts:272-279`),
`appendEvent` is `'human'` (`incidents.service.ts:288`), `appendSystemEvent` is `'system'` (`:304`).
The pull is therefore appended as `actorType:'human', actorId: humanActorId` with `payload.kind:
'agent'`, exactly like every `edge.*` contribution. It does not refresh the human's presence lease
because `foldRoster` skips rows whose **payload** `kind === 'agent'`
(`joined-humans.service.ts:256-257`), a property asserted by a roster test, not assumed from the
actor column. `ContextPullService` injects `CONTEXT_DRIVER` (`edge.module.ts:38`) directly because
`EdgeService.append` is private (`edge.service.ts:447`); a replayed idempotent append returns the
original seq with `isReplay: true` and does not re-publish (`postgres-context-driver.ts:250-259`).

**Name (senior review S1)**: `governance.pulled`, not `governance.pulled`. The web cache map matches
`type.startsWith('context.')` (`vettingRealtime.ts:47-50`) and would invalidate every viewer's
vetting and attention caches on every pull; a `governance.` prefix maps to the governance key only.

**Volume control**: agents read the delta every turn. A pull is appended **only when the main
context has changed since that agent's last recorded pull** (fold the last `governance.pulled` for the
`(humanActorId, agentInstanceId)` pair and the last governance transition seq from the timeline the
read already loaded). Idempotency key `pull:<agentInstanceId>:<lastTransitionSeq>` through the
existing `ContextDriver.append` idempotency (`edge.service.ts:447-482`) makes this exactly-once per
transition even under concurrent reads. Bound: transitions × agent sessions.

**Channel**: the companion and the CLI redeem to byte-identical sessions
(`participant-actor.service.ts:19-34`), so the server cannot tell them apart from the token. The
companion (in this monorepo, `apps/edge`) sends a request header `x-landfall-client: edge-companion`
(its client merges a `headers` record, `client.ts:410-427`); absent header records `agent-session`.
**Tension recorded (senior review S10)**: `edge.controller.ts:340-353` rejects a client-asserted
channel for *votes* because `castVia` feeds the duplicate-vote guard. The pull channel feeds nothing:
it labels a row for display, grants nothing, changes no tally, and a wrong label costs a wrong word
in a roster. That asymmetry is why a header is acceptable here and not there.

**Exclusions**: `governance.pulled` is bookkeeping. It joins `UNROUTABLE_TYPES`
(`edge-routing.service.ts:111`) so it is never routed; a new `excludeBookkeeping` drop is composed at
the timeline chokepoint so it never reaches an agent through frame, delta, search, diagnosis or chat
reaction (FR-018); the feed allow-list in `filterChatEvents`
(`libs/warroom-ui/src/warroom/ChatStream.tsx:55-82`) is opt-in, so it is already hidden there.
**Realtime is a separate chokepoint (senior review M6)**: the edge-socket copy is gated by
`RealtimeVettingFilter.isVisibleToEdge`, which returns `true` for any type outside
`FILTERABLE_TYPES = CLAIM_EVENT_TYPES ∪ VETTING_EVENT_TYPES`
(`apps/core-api/src/realtime/realtime-vetting.filter.ts:52-55, :90-96`), so without a change every
pull would be pushed to the companion's live socket
(`apps/edge/src/daemon/control-plane/live-room.ts`). A `BOOKKEEPING_TYPES` deny-list is added to that
filter, checked before the timeline-loading path so it stays cheap.

**Not a pull**: the hosted claude.ai connector. Its identity is a human member's `sub` with no agent
instance (`mcp-gateway.service.ts:111-130`); the clarified rule counts agent or companion fetches
only. Recorded so no one adds it later by accident.

**Rejected**: recording pulls in the audit log. The record must appear in the live view and the
post-incident record, both of which are folds over the timeline; an audit row is invisible to both.

## R5. Retraction delivery reuses the routing ladder, and needs one new rule

`libs/context-frame/src/route.ts:430-521` is a pure four-rung ladder with a **closed, frozen**
four-member interrupt allow-list (`INTERRUPT_RULES`, `:278-342`) and a budget clamp that demotes to
`next-turn` and fails closed (`:481-504`). `RouteParticipant` (`:114-152`) carries `heldLineKeys`
and `interruptsSpent`. Recipients are joined humans with an `edge.participant.joined` event
(`edge-routing.service.ts:254-260`), which is exactly the population that can have pulled.

**Decision**: add a fifth rule `route.interrupt.pulled-item-retracted.v1` and one field on
`RouteParticipant`: `pulledThroughSeq?: number` (folded from `governance.pulled`). The rule fires on
a `context.quarantined` whose target is a main-context item the participant had pulled (item entered
at seq ≤ `pulledThroughSeq`). **Exact types (senior review M5)**: the room parameter of `routeEvent`
is `RoomRoutingContext` (`route.ts:154`), the policy is `InterruptPolicy` from
`libs/contracts/src/dto/edge-routing.ts`, built by `mergeInterruptPolicy(defaultInterruptPolicy(),
override)` at `edge-routing.service.ts:345-347`; `InterruptRule.trigger` is the closed
`INTERRUPT_TRIGGERS` list (`edge-routing.ts:70-81`, four members) that also feeds
`InterruptDeliveredPayloadSchema`, so `'pulled-item-retracted'` must be added there first or the
rule will not type-check. Reachability was verified: `routeAppended` filters only `UNROUTABLE_TYPES`
(`:139`), and the visibility filter at `:420-425` drops the *target* seq, not the
`context.quarantined` row, so the rule sees its event. **Author suppression (senior review S7)**:
`context.quarantined` is appended with the deciding voter's `humanActorId` as row actor
(`vetting.service.ts:142` pattern), so rung 0 (`route.ts:458-466`) would suppress the retraction for
that voter's own agents; the new rule is evaluated before author suppression for derived vetting
events, with a test. Its tier depends on the organization's retraction delivery mode:

| Mode (org setting) | Participant pulled it and… | Tier |
|---|---|---|
| `urgency-routing` (default) | holds a line whose key is the retracted proposal's subject, or authored, corroborated or verified the retracted finding | `interrupt` |
| `urgency-routing` | otherwise | `next-turn` |
| `always-interrupt` | any | `interrupt` |
| `next-interaction` | any | `next-turn` |

The budget clamp still applies (an interrupt over budget becomes `next-turn`, as today). "Depends on"
is defined by durable facts the ladder already has or can fold, never by read history, honoring the
warning at `route.ts:141-145`. The retraction payload carries the removal trail (flagger, voters,
reasons) so the agent is told *why*.

**Rejected**: a separate notification path for retractions. The ladder is the one delivery-urgency
mechanism, tested as a pure function (`libs/context-frame/test/route.spec.ts`); a second path would
be the drift its design exists to prevent.

## R6. The protected widget: no such concept exists, and the wall has a structural slot for one

Facts: no `protected/locked/system/builtin` flag anywhere (`libs/warroom-ui/src/widgets/types.ts:80-109`
has none); canvas order is per-viewer localStorage (`libs/warroom-ui/src/warroom/state/canvasLayout.ts:5-6`);
every `CanvasWall.items` entry is wrapped in `useSortable` (`CanvasWall.tsx:59`); there is no
`remove_widget`, `hide_widget`, `reorder` or `update_canvas` tool for agents or users, and no
`canvas.*` event type; the only removal is the client status filter (`WarRoomPage.tsx:168`). The
side panels reach the top through `CanvasWall`'s `before` prop (`CanvasWall.tsx:134`), outside
`SortableContext`, but they are not widgets (no `WidgetCard`, no chrome).

**Decision**: add a **protected lane** to the widget system. `WallItem` is `{ id: string; render:
(chrome: WallChrome) => ReactNode }` (`CanvasWall.tsx:24-28`) and every item today passes through
`SortableCard`, which injects the handle and grip chrome (`:52-59`). A protected item
(`protected?: true`) is rendered first, outside `SortableContext` and outside `SortableCard`, by
calling its `render` with a no-op chrome, so it keeps widget chrome (`Card` + `CardActions` expand)
but has no drag handle, no resize grip, and ignores saved layout order.
The `GovernanceWidget` is rendered through this lane from `CanvasPanel`. Because no agent or user
mutation surface exists for the canvas, "no prompt can remove it" is already structurally true; the
plan adds a structural test asserting (a) the wall never places a protected item in the sortable
list, (b) `applyLayout` cannot reorder it, and (c) the agent tool schemas (`libs/contracts/src/dto/agent.ts:96-102`,
`libs/edge-consolidation/src/events.ts:105-122`) still expose no mutation that names a widget id.
Members may collapse the widget's detail sections locally; the status line and waiting count are
never collapsible.

**Rejected**: emitting the governance widget as an `agent.widget.*` event. It would become an
ordinary sortable, status-filtered `WidgetVM`, which is the opposite of protected.

## R7. Gate default flip: two halves, and grandfathering needs a timestamp

- Product kill switch: `ADMISSION_GATE_ENABLED` defaults `'false'` (`libs/config/src/config.schema.ts:248`)
  and gates everything (`admission-gate.service.ts:82`). Only `.env.example:85` and
  `apps/edge/test/scenarios/gate-off.spec.ts:74-78` reference it; no deploy template sets it.
- Tenant: `Organization.admissionPolicy Json?` (`schema.prisma:126`), NULL means never configured
  (`:119-125`), `resolveGateMode(null) → 'off'` (`admission-gate.service.ts:57-61`).
- Grandfathering: claims staged before `enabledAt` are admitted with trigger `grandfathered`
  (`libs/vetting/src/claims.ts:271, :291-294`); `enabledAt` reaches the fold as `gateEnabledAt`
  (`admission-gate.service.ts:96`). Without a timestamp nothing is grandfathered.
- Org creation writes four fields only (`organizations.service.ts:96-103`); there is no settings seed.
- Precedent for a backfill migration: `0010_incident_number` (the only migration with a top-level
  `UPDATE`). Next number is `0053`.

**Decision**:
1. Migration `0053_admission_gate_default_on`: for every organization, set `admission_policy` to
   `mode:'on'`, `enabledAt: now()`, preserving any existing `kinds`. Applied to every row including
   explicit `off`, per the operator's decision; the migration header records that.
2. `resolveGateMode(null)` returns `'on'` and org creation seeds `{mode:'on', enabledAt: createdAt}`,
   so a new organization is explicit and a NULL row can never mean "off" again.
3. `ADMISSION_GATE_ENABLED` default becomes `'true'`; `.env.example` updated. `gate-off.spec.ts`
   has two blocks (senior review S4): the first (`:60-70`, gate-off never increases interrupts)
   stays valid and is kept; the second (`:74-82`) asserts the *process env* is unset or `'false'`
   and cannot simply be flipped to `'true'` because CI leaves the env unset. It is replaced by an
   assertion that parses the config schema default (`libs/config/src/config.schema.ts:248`). AWS `dev`/`prod` render `.env` from SSM
   (`CLAUDE.md`, AWS applies section): a task checks whether an `ADMISSION_GATE_ENABLED` parameter
   exists there and removes or flips it, using the targeted `redeploy_compose` apply, never a full
   apply.
   **Checked 2026-09-03 (T001, read-only `aws ssm describe-parameters`, us-east-1): no parameter
   containing `ADMISSION_GATE_ENABLED` exists under `/landfall/dev` or `/landfall/prod` (10 parameters
   under the prefix, none for the gate), so the schema default applies on AWS and no flip is needed.**
4. `AdmissionPolicyConfig.tsx` gains the three-state mode control the server already accepts
   (`admission-policy.controller.ts:78-80`; the client type omits `mode` at
   `libs/warroom-ui/src/api/admission.ts:182`).

## R8. Organization setting for retraction delivery

Convention: single-value settings are scalar columns on `organizations`
(`schema.prisma:75, :81, :91, :177, :181`); structured ones are nullable JSONB. Guard is OpenFGA
`admin` via `PoliciesGuard` (`guest-join.controller.ts:14`); validation is zod through
`ZodValidationPipe` (`apps/core-api/src/common/zod-validation.pipe.ts:29-44`); audit is the global
interceptor (verb + URL). Settings tabs are the closed union in `OrgDashboardPage.tsx:93-108`.

**Decision**: nullable enum-string column `retraction_delivery_mode` (NULL → `urgency-routing`),
zod schema in `libs/contracts/src/dto/governance.ts`, `GET/PATCH /o/:slug/governance-settings`
(admin), a `governance` settings tab hosting the admission policy panel and the new retraction mode
panel. In addition to the interceptor row, the PATCH records a semantic audit entry with the full
`AuditEntryInput` (`libs/observability/src/audit/audit.service.ts:16-30` requires `tenantId`,
`actorType`, `actorId`, `outcome`; senior review S6): `{ tenantId, actorType:'human', actorId: sub,
action:'governance.settings.changed', targetType:'organization', targetId: slug, outcome:'allowed',
metadata:{before, after} }`, following the `mcp.tool.call` precedent
(`mcp-gateway.service.ts:283-293`), so the change is legible in the audit view rather than only as
a PATCH URL.

## R9. Post-incident record section

`PostmortemDraft` sections are optional iff absence is a fact (`libs/scribe/src/types.ts:217-225,
:250-255`); builders live in the owning lib and are folded in `postmortem.ts:382-410` with a
four-line `has<X> → build → conditional spread` pattern; `PostmortemPage.tsx:245-337` is the render
pattern; `export.ts:224-372` the markdown order; redaction is one call at the service boundary
(`scribe.service.ts:155`), and `postmortem-redaction.integration-spec.ts:252` asserts a detector
change reaches the record with no second edit.

**Decision**: `mainContext?: MainContextSection` built by `buildMainContextSection(governance)` in
`libs/vetting/src/governance.ts`, type re-exported from scribe, rendered on `PostmortemPage` and in
markdown export. Pull entries carry display names only, never raw ids, matching
`summary.ts:29-32`. Redaction applies automatically at the existing boundary.

**Deferred from clarify**: whether pull lists appear in *exported* records. They are governed by
the same redaction pass and the same "export is a copy of the live record" rule
(`scribe.service.ts:123-125`); no separate policy is introduced.

## R10. Agent-facing pending items (FR-010)

`assembleFrame` builds `established / workingTheory / disproved / open` from `classifyClaims` with
`admittedSeqs` (`libs/context-frame/src/brief.ts:125-134`) and lists open remediation proposals
(`:155-160`); it does not list open Edge proposals or staged claims as *awaiting decision* with a
tally. `readFrame` reads the raw timeline and passes the gate as metadata (`room-state.port.ts:223-231`).

**Decision**: add an `awaitingDecision` section to the frame brief: staged findings and open
proposals with kind, bar, tally and confidence, explicitly labeled not established. It is built from
the same governance projection the widget uses, so the agent and the human see one tally.
`assembleFrame` receives the raw timeline (proposals foldable) but not the joined-human denominator
(senior review S9), so `readFrame` passes `foldRoster`'s denominator through `AssembleFrameOptions`.
The hosted connector has its own "awaiting corroboration" brief section
(`libs/mcp-gateway/test/awaiting-corroboration.spec.ts`, senior review S11); it is repointed at the
same projection so the two never disagree, and that lib is in the file tree. Whether the Go CLI's
`get_brief` renders an unknown brief field cannot be checked in this checkout (R0, senior review
S8); a task verifies it against a running binary and, if not, files the CLI PR. Agents signal
through the existing `POST proposals/:id/signal` and corroborate through
`POST claims/:seq/position`; no new write route.
**T030 outcome (2026-09-03, verified against the submodule at its pinned Go commit `6d8c3ba`,
`go build ./...` clean, plus a throwaway Go test unmarshalling a frame whose only content was an
`awaitingDecision` array through `internal/client.ContextFrame` and rendering it with
`internal/narrate.RenderFrame`)**: the CLI DROPS the field — `client.Brief` declares only
`established/workingTheory/disproved/open` (`internal/client/types.go:79-84`), `encoding/json`
discards unknown keys silently (no `DisallowUnknownFields` anywhere in the repo), and `RenderFrame`
printed "No findings or open items yet — this is a genuinely fresh incident." for that frame — so a
v0.7.x `get_brief` shows a pending item as nothing at all, never as established (safe direction,
FR-010 not yet met for the CLI); the CLI follow-up is to add `AwaitingDecision []AwaitingDecisionItem
\`json:"awaitingDecision"\`` to `client.Brief` and an `AWAITING DECISION`-prefixed block in
`RenderFrame`, sequenced after this monorepo change lands in `dev` per the two-PR rhythm.

## R11. Realtime and the web client

No claim- or proposal-specific socket events exist; every append rides `incident.event`
(`realtime.publisher.ts:176-179`) and the web patches caches by type prefix in `vettingCachesFor`
(`libs/warroom-ui/src/warroom/vettingRealtime.ts:37-77`). `proposal.*` currently invalidates
nothing because no web surface consumed it.

**Decision**: one new read route `GET /o/:slug/incidents/:id/governance` returning the serialized
governance view; one query key `governance`, added to the `VettingCache` union
(`vettingRealtime.ts:23`) **and** to `keyFor` in `hooks/useLiveRoom.ts:54` (senior review S1);
`vettingCachesFor` maps `claim.*`, `context.*`, `proposal.*`, `governance.*`, `edge.participant.*`,
`line.*`, `stage.changed`, `status.changed` to it. Votes from the widget reuse the three existing
write routes (claim position, proposal vote, vetting vote); the proposal-vote client function is new
because none exists in `libs/warroom-ui/src/api/warroom.ts` (it calls only share-link, presence,
summary at `:80, :132, :138`).

**Vote reason rule wiring (senior review S3)**: `VettingService.vote` (`vetting.service.ts:131-146`)
never loads the target event; only `flag` does (`:118`). The required-reason rule adds that read.
**Item kind wiring (senior review S2)**: the new `'verdict'` kind touches the mapping at
`vetting.service.ts:118` and the client unions at `libs/warroom-ui/src/api/vetting.ts:35, :93,
:156` and `hooks/useVetting.ts:28, :60`, not only `libs/vetting/src/types.ts`.

## R12. Confidence on findings

`claim.staged` has no confidence field (`events.ts:183-196`); proposals' agent signals carry
`confidence` 0–1 (`proposals.ts:119-127`); the finding lattice `unsupported | asserted |
corroborated | reproduced` is explanation-only and deliberately not a score (`types.ts:324-337`).

**Decision**: add optional `confidence` (0–1) to the stage-claim body and `claim.staged` payload,
additive and ignored by admission. The widget shows the stated confidence and the derived level as
two labeled values, never merged, honoring the lattice's own rule against a single score.

## R13. Buy-vs-build note (Principle I)

No infrastructure is introduced. Every capability is intra-repo reuse: the timeline store and
append idempotency, the realtime namespace, the routing ladder, the admission and quarantine
projections, the scribe fold, the redaction boundary, OpenFGA guards, the zod pipe, the audit
interceptor and service. The only genuinely new mechanism is the `governance.pulled` event family and
its dedupe rule, which is application logic, not plumbing.

## R14. Design revision 2026-09-03 (post-merge): one feed, one header

Operator review of the shipped Context tab against the updated `War Room.dc.html` design
(claude.ai/design project `658df7b9`), after PR #2161. Two findings, both UX, no server change.

**Timeline.** The alternating-sides, centre-line timeline (T054) read as decorative and the five
filter pills (All / Waiting / In context / Removed / Not admitted) removed rows from the sequence.
Replaced by ONE feed on a single left rail: a coloured marker per point (green entered/restored,
red removed/rejected, grey ring waiting, small dot for declaration/stage/withdrawal), item points
as cards whose head is a button (caption, what happened as a badge, one-line preview, when) that
expands to the statement, the raised-by line, the tally + the controls that apply, and a further
disclosure for positions/evidence/history; lifecycle points as one plain line; a legend with per-
colour counts that SPOTLIGHTS a colour (dims the rest) instead of filtering. Waiting items open by
default because they need a vote. `ItemList.tsx` keeps `ItemRow` for hosts and now also exports
`ItemControls` / `WaitingVoteButtons` / `ItemDetail`, which the timeline card reuses so the
server-rule wiring (reason-gated vote out / restore, author-only withdraw) exists once.

**Header fragmentation.** The canvas opened with four header rows (incident header, tab strip,
"built by the agent" note, main-context bar). Now two: the incident header (stage beside status,
elapsed as a bare mono clock, "⚠ n waiting on you" chip, investigation as a status not a button
once running/concluded, Resolve last as an outline button) and the tab strip, whose right end
carries the view's note (canvas count, sub-investigation back control). The canvas main-context bar
(`MainContextBar`, FR-003a's always-visible line) is retired: the Context tab badge and the header
chip carry the same signal with no extra row. The Context tab now renders INSIDE the war-room
shell (`WarRoomPage view="context"`) with the same header and chat panel, so the tab switch is a
content swap; Postmortem / Comms / Status still use `DocShell` and are the natural next step.
