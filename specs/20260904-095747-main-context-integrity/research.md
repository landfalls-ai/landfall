# Research: Main-Context Integrity

Every decision below was checked against the live source on 2026-09-04 (branch
`20260904-095747-main-context-integrity`, dev at `2883230e`). File:line references are to that
tree. The verification that motivated the feature is
`specs/20260903-101046-shared-context-governance/verification-2026-09-04.md` (D1–D9).

## R1. How an edge agent's share enters the gate (D1, FR-001–FR-006)

**Live mechanism.** `POST …/edge/contributions` → `EdgeService.contribute`
(`apps/core-api/src/edge/edge.service.ts:156-230`): resolves the agent's grant
(`grant()`, `:378`), appends ONE event via `contributionEvent` (`edge.finding` for kinds
`finding` and `note` with `contributionKind:'note'` marker, `edge.hypothesis` for `hypothesis`;
`libs/edge-consolidation/src/types.ts:21-55`), emits a code-finding widget when a `codeRef` rides
along, touches presence, returns `{ok, type, seq}`. Nothing stages a claim. The built-in
diagnosis agent's precedent for staging on behalf of an agent is
`DiagnosisService.stageClaimForHypothesis` (`apps/core-api/src/diagnosis/diagnosis.service.ts:786-808`):
it looks for an existing claim whose provenance points at the hypothesis seq, else appends
`stagedEvent({claimClass:'causal', statement, provenance:[{sourceType:'hypothesis', sourceSeq, quote}], actor})`.

**Decision.** Keep the edge event (every reader of `edge.finding` / `edge.hypothesis` — the
chat feed, the participants section of the postmortem, sub-investigation trails, the
code-finding widget, activity summary — keeps working), stamp it as GATED at append time, and
ADD a staged claim through the real admission write path:

- `EdgeService.contribute` spreads the body into the payload (`libs/edge-consolidation/src/events.ts:74-90`);
  for kind `finding` without the `note` marker and for kind `hypothesis` it adds `gated: true` to
  the payload before the append. The marker is what makes the row invisible to other agents from
  the instant it exists (see Visibility), independent of whether the claim has been staged yet or
  whether staging fails.
- After the append, a new small `EdgeStagingService` (in `EdgeModule`) stages the claim by calling
  `AdmissionService.stage(slug, incidentId, humanActorId, { claimClass, statement,
  provenance: [{ sourceType, sourceSeq: <edge seq>, quote }], confidence, agentInstanceId })`
  (`apps/core-api/src/vetting/admission.service.ts:76-118`). `AdmissionService` is resolved lazily
  with `ModuleRef.get(AdmissionService, { strict: false })` — the precedent is
  `incidents.controller.ts:162-163` — because a constructor injection is a class-level cycle:
  `AdmissionService` → `ParticipantActorService` (`admission.service.ts:59-63`) →
  `EdgeService` (`participant-actor.service.ts:53-56`), and `EdgeModule` already provides
  `ParticipantActorService` / `AdmissionGateService` directly for the module-level version of the
  same cycle (`edge.module.ts:122-138`).
- `stage()` resolves the agent actor from the grant (`actorFor(..., agentInstanceId)` →
  `participant-actor.service.ts:73-76` → `EdgeService.resolveAgentActor`, `edge.service.ts:292-301`,
  which forces `kind:'agent'` on a verified grant), sanitizes the statement, clamps confidence onto
  the staged payload as the FR-004 stated confidence, and `reconcile()`s so gate-off /
  report-only orgs get their materialized entry (`:300-317`). Class is passed explicitly —
  `observation` for a finding, `causal` for a hypothesis — so `inferClass` (`:411-416`) never has
  to guess. The stated confidence rides the claim and is never read by `decideAdmission`
  (`libs/vetting/src/admission.ts`), which is what FR-002 asks for.
- `stage()` asserts the engagement is open (`admission.service.ts:91`, 409 on a closed room);
  edge contributions to a resolved incident succeed today and keep doing so: the staging service
  catches that case and records nothing (the contribution stays; the row stays gated, which on a
  closed room is moot). Any other staging failure is logged with the edge seq; the row stays
  gated until a later claim admits it, never ungated by accident.

**Dedupe (FR-006).** Same rule as the diagnosis precedent, on the projection `stage()` already
computes (`stage()` gains an optional `reuseIfStaged` check rather than the staging service
running a second `projectClaims`): a claim by the same author key whose provenance points at an
edge seq and whose sanitized statement is identical, still `staged`, is reused. The edge event is
still appended (it is what the agent said, when); only the claim is not duplicated.

**Cost.** `stage()` reads the timeline several times (`:90`, `:115` via `append`, `reconcile`
`:300-304`) on top of `grant()`. The parent feature's < 300 ms budget is unmeasured for a
2,000-event room; the tasks carry a measurement on the local harness (quickstart §9), and the
staging runs after the contribution's own response is committed so the CLI's `{ok, type, seq}`
contract and latency are unchanged.

**Visibility (FR-003).** Agents read the room through `agentVisible` → `admittedOnly`
(`apps/core-api/src/vetting/context-filter.ts:145-192`, delegation at `:211-213`; the structural
test `context-filter.structural.spec.ts:22` forbids calling `admittedOnly` directly in production
code, so the extension lives inside it). Today it filters only rows whose seq IS a claim
("rows that are not claims are none of this filter's business", `:169-176`). Extend it: a row
carrying `gated: true` is a gated source; it is delivered only when some claim whose provenance
points at its seq is admitted, or to a viewer bound to the author (the existing `ownedStaged`
key), otherwise dropped — regardless of whether a claim exists yet, which is what closes the
race between the edge append and the staging. The callers that already go through
`agentVisible`: `room-state.port.ts:289` (frame / delta), `edge-routing.service.ts:563`
(routing), `incidents.controller.ts:227` (events with an agent grant), `diagnosis.service.ts:182`,
`chat-reaction.service.ts:251`, and the realtime filter `realtime-vetting.filter.ts:141,168`.
Two paths do NOT go through it today and are fixed in this feature:

1. Realtime push: `realtime-vetting.filter.ts:53-56` `FILTERABLE_TYPES` is `claim.*` /
   `vetting.*` only, so `isVisibleToEdge` returns `true` at `:103` for `edge.finding` /
   `edge.hypothesis` and every edge socket receives the row the instant the edge event commits.
   Add both types to `FILTERABLE_TYPES`; with the marker, `visibleSeqs` (`:160-175`) evaluated on
   the edge append itself yields "not visible" (no admitted claim points at it yet), and the row is
   pushed later on the `claim.admitted` append like any admitted claim.
2. The hosted connector's `sharedContext` (`apps/core-api/src/mcp-gateway/incident-reader.ts:327-378`)
   drops only quarantined seqs (`:336`) and returns every `edge.finding` under `findings` (`:354`,
   `FINDING_TYPES` `:98`) plus every event in the window. Pass its events through `agentVisible`
   with viewer `{ humanActorId: scope.sub, kind: 'agent' }` first. `managerBrief` (`:380-455`)
   hands out classified claims and governance items only and is not a leak.

Members' web feed keeps showing the edge event (spec: visible to room members) with a "waiting
for the room" badge: `useAdmission().staged` carries `provenance[].sourceSeq`
(`libs/warroom-ui/src/api/admission.ts:75`, `useAdmission.ts:104`), so a small pure sibling of
`shadowBadge.ts` maps edge seq → staged claim.

**Gate off / report-only (FR-005).** Nothing extra: `stage()` + `reconcile()` behave for an
agent-staged claim as for a human one; `governance.ts:559-563` derives `gate-off` /
`gate-shadow` entry reasons from the mode.

**Owner's vote on an agent-staged claim.** `admission.ts:123-128` excludes only
`voterKey(claim.author)`; for an agent-authored claim that key is `agent:<instance>`
(`libs/vetting/src/types.ts:666-671`), so the owning human's corroboration would count. The
spec's US1 scenario 3 needs "a human other than A". Decision: the admission fold also excludes
the author's OWNING HUMAN (`claim.author.humanActorId`) for agent-authored claims — stricter,
not a bar lowering — and the web's self-vote rule (R3) compares `proposer.humanActorId` for
both human- and agent-authored items, so server and web agree.

**Alternatives rejected.** (a) Append `claim.staged` INSTEAD of the edge event: breaks eleven
readers and the CLI's own seq-based retry contract (`edge.service.ts:226-230`). (b) Stage in the
CLI (client-side `POST /claims`): the CLI is a separate repo and every other MCP client would
have to do the same; the server is the one place. (c) Provenance-only gating (no marker on the
edge row): loses the race with the realtime push and leaves the row ungated forever if staging
fails after the append (senior review, finding 2).

## R2. Admin Admit, configurable (D2, FR-007–FR-011)

**Live mechanism.** `POST …/claims/:seq/override {decision:'admit'|'demote', reason?}`
(`admission.controller.ts:105-116`) → `AdmissionService.override` (`admission.service.ts:162-187`):
`member` permission, `assertHumanDecision` refuses an agent actor, appends
`claim.admitted {trigger:'human-override', actor}` — the reason is DROPPED on admit (only demote
keeps it, `:184`). The projection reports `EntryReason 'human-override'` with `overriddenBy`
(`libs/vetting/src/governance.ts`, `entryReasonText` in `libs/warroom-ui/src/governance/ItemHistory.tsx`).
The web already has the call (`useAdmission.override`, `libs/warroom-ui/src/warroom/hooks/useAdmission.ts:95-98`)
and nobody renders it. Org governance settings live on `organizations` columns and are served
by `GET/PATCH /o/:slug/governance-settings` (`apps/core-api/src/organizations/governance-settings.controller.ts`,
`@RequirePermission('admin')`, zod `GovernanceSettingsPatchSchema` in `libs/contracts`), with
`retraction_delivery_mode` added by migration 0053 and the semantic audit row
`governance.settings.changed` (`admission-policy.controller.ts:144-160` for the mode; the
retraction setting writes the same action).

**Decision.**
- Setting: a new nullable column `organizations.admin_admit_enabled` (migration 0054,
  `BOOLEAN`, null ⇒ on), read/written through the existing governance-settings route and
  service (`organizations.service.ts:381-421` pattern), `adminAdmitEnabled: boolean` in the
  contract, default on; audited with `metadata.setting = 'adminAdmit'`.
- Route: a dedicated `POST …/claims/:seq/admit { reason }` on `AdmissionController`, guarded
  `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` (the same guard the
  settings controller uses), `reason` required (400), delegating to `override(..., {decision:'admit', reason})`.
  A separate route rather than an admin check inside `override` so the guard is declarative
  (constitution II) and `override` keeps its member semantics for demote.
- Enforcement: `AdmissionService.override` with `decision:'admit'` reads the org setting and
  refuses with 409 "Direct admission by admins is off for this organization (Settings →
  Governance)" when off. The check lives in the service so the legacy route cannot bypass it.
  The setting is read through `AdmissionGateService` (a new `adminAdmitEnabled(slug)` beside
  `effectiveGate`, reading the column with `PrismaService` + `withTenant` the way
  `governance.service.ts:133-136` reads `retractionDeliveryMode`) — NOT by injecting
  `OrganizationsService`, which sits behind `DemoModule` → `ScribeModule` / `DiagnosisModule` →
  `VettingModule` and would close a module cycle.
- Record: `claim.admitted` gains an optional `reason` (additive; `AdmitInput` for
  `admittedEvent`, `libs/vetting/src/events.ts:234-244`). The claims fold builds `history` from
  `claim.admitted` with only `trigger` / `decidedBy` / `outcomeSnapshot`
  (`libs/vetting/src/claims.ts:198-213`) and `governance.ts:557-576` reads `decidedBy` off it, so
  `reason?` is added to `AdmissionDecision` (`libs/vetting/src/types.ts` ~:523), folded at
  `claims.ts:205-213`, and surfaced as `entry.overrideReason`; `entryReasonText` renders
  "admitted by <name>: <reason>"; `buildMainContextSection` (`governance.ts:812-860`) passes it
  into the postmortem.
- Guard: `PoliciesGuard` resolves `@RequirePermission` with `getAllAndOverride([handler, class])`
  (`libs/auth` `policies.guard.ts:84-86`), so a method-level `admin` overrides the controller's
  class-level `member` (`admission.controller.ts:24`); `EDGE_SATISFIABLE_RELATIONS` is `['member']`
  (`:71`), so an edge session cannot satisfy `admin`; the org owner is written as FGA `admin`
  (`organizations.service.ts:205-210`; model `authorization-model.fga:13-15`), so "admin or
  owner" is one relation. Pre-existing residual, recorded not fixed: an agent holding an admin's
  own session token that omits `agentInstanceId` passes both the FGA check and
  `assertHumanDecision` (`participant-actor.service.ts:36-45`).
- UI: the Context tab card shows "Admit" for admins when the setting is on, disabled until a
  reason is typed. The viewer's role comes from the `['my-organizations']` query
  (`GET /me/organizations`, `apps/web/src/api/me.ts:42` `MyOrganization.role`, values
  `owner | admin | member | billing_admin` from `membership.role.key`,
  `organizations.service.ts:292`) matched by slug — `MeProfile` carries no role and the war
  room passes none today. `owner` and `admin` count as admin; only then is
  `GET /o/:slug/governance-settings` fetched (it is admin-only,
  `governance-settings.controller.ts:20`), which is adequate because members never see the
  control (FR-011) and the 403 / 409 stay server-side.

**Alternatives rejected.** Storing the flag in the `admission_policy` JSON: that JSON is the
gate's own policy with floors and validation; a UI-visibility switch does not belong in it.
Lowering the bar for one-human rooms: rejected by the operator (spec Out of Scope).

## R3. Self-vote feedback (D3, FR-012)

**Live mechanism.** `admission.ts:122` excludes the author from positions; the server accepts
the POST. `WaitingVoteButtons` (`libs/warroom-ui/src/governance/ItemList.tsx`) already disables
on `!canVote || pending` and knows `viewerHumanActorId`.

**Decision.** Pure web: when `item.proposer.humanActorId === viewerHumanActorId`, render both
buttons disabled with the reason as title, and the vote-effect line reads "Your vote does not
count on your own claim; it needs a corroborator other than you." No server change (the server
rule stays as documented).

## R4. Admitted-only postmortem headline, real gate and roster (D4, FR-013–FR-016)

**Live mechanism.** `buildPostmortem` (`libs/scribe/src/postmortem.ts:92`) collects hypotheses
from `agent.hypothesis.raised` (`:169-183`) and `edge.hypothesis` (`:232-235`, "competes for the
headline root cause"), ranks them (`:365-375`, supported-first by confidence), `rootCause =
ranked[0]`, `buildSummary(rootCause, …)` (`:410`). The "considered, not admitted" appendix is
already built from `projectClaims` (`:429`). The main-context section is built with
`options?.governance` defaulting to `gate:{mode:'on'}` and an empty roster (`:445-459`);
`ScribeService.getDraft/saveDraft` pass no options (`apps/core-api/src/scribe/scribe.service.ts:97-100, :137-143`).
`GovernanceService` already resolves the real gate and roster for the live view
(`apps/core-api/src/vetting/governance.service.ts:143-152`).

**Decision.**
- Ranking: the collected `Hypothesis` (`libs/scribe/src/types.ts:58-67`) gains `seq` (the
  `agent.hypothesis.raised` / `edge.hypothesis` event seq; today `:169-183` and `:235-237` push
  `{statement, confidence}` only). `buildPostmortem` computes `projectClaims` ONCE with the new
  `admission` option (`{ gateEnabled, policy, gateEnabledAt, now }`; `BuildPostmortemOptions` at
  `:76-78` has only `governance` today) and uses it for BOTH the headline mapping and the
  "considered, not admitted" appendix at `:443-445`, which today runs `projectClaims(events,
  {engagementOpen:false})` with the default gate (`claims.ts:143`) and would otherwise disagree
  with the headline in a report-only / off org. A hypothesis is **headline-eligible only if a
  claim whose provenance is `{sourceType:'hypothesis', sourceSeq: <that seq>}` is admitted and
  not quarantined** (this is exactly how the diagnosis agent stages: `diagnosis.service.ts:792-802`,
  `chat-reaction.service.ts:506-517`). Everything else goes to `consideredHypotheses` with a
  `reason`: the claim's shortfall text when staged, "never proposed to the main context" when no
  claim exists, the rejection / quarantine reason otherwise. Ranking stays at `:383-389`.
  `buildSummary(rootCause, widgets, participants, remediations)` (`:576`) already branches on
  `!rootCause` with "Root cause not yet determined." (`:587`); with `rootCauseEstablished === false`
  it says "No root cause was established." for a closed incident and "No root cause has been
  established yet." for an open draft.
- Real gate and roster: `ScribeService` gets the same options the governance view uses by
  calling a new `GovernanceService.optionsFor(slug, incidentId)` (extracted from `view`,
  `governance.service.ts:124-160`, which resolves the effective gate, `joinedHumans.foldRoster`
  and `toRosterInput` `:85-93` inline), and passes `{ governance: { gate, roster }, admission }`
  into `buildPostmortem` from `getDraft` (and so `renderRecord`) and `saveDraft`. `ScribeModule`
  (`scribe.module.ts:20`) imports `VettingModule`; nothing in VettingModule's import chain
  (Edge → Triggers → Diagnosis → OrgMemory) imports `ScribeModule` (only `app.module` and
  `DemoModule` do), so there is no cycle.
- The markdown export (`libs/scribe/src/export.ts`) prints the same fields; no format change
  beyond the "no root cause" sentence and the per-hypothesis reason.
- Consequence, accepted by decision 4: existing records re-rank on read; Landfall 148's headline
  becomes "No root cause has been established yet" while its hypothesis is waiting.

**Alternatives rejected.** Keeping the headline with a label, or two headlines: rejected by
the operator (spec decision 4).

## R5. Admitted-only org memory with real subjects (D6, FR-017–FR-020)

**Live mechanism.** `OrgMemoryExtractionService.extract` (`apps/core-api/src/org-memory/org-memory-extraction.service.ts:181-227`)
runs on the reactors role on `status.changed` → resolved-like, projects claims with the real
gate, `classifyClaims` (drops quarantined), and stores EVERY remaining claim as a
`CandidateMemoryFact` with `subjectType:'other'` and `subjectKey = tags.slice(0,3).join('-')`
(the V1 heuristic the code itself calls a follow-up). `MemorySubjectType` is
`'service' | 'dependency' | 'alert_pattern' | 'vendor' | 'runbook' | 'other'`
(`libs/org-memory/src/types.ts:31`). `OrgMemoryDowngradeService` (`org-memory-downgrade.service.ts`)
already downgrades entries whose source claim is later quarantined / demoted / withdrawn, keyed
by `sourceClaimRef`.

**Decision.**
- Extract only claims with `admittedSeqs.has(seq)` (in context at close; `admittedSeqs` is
  already in hand at `:195`). `classifyClaims` keeps computing the established confidence, but
  its output is `ClaimLike` (`libs/mcp-gateway/src/types.ts:109-119`: seq, statement, class,
  shortfall — no provenance), so subject derivation takes the projection's `Claim`
  (`libs/vetting/src/types.ts:380`, which carries `provenance`) looked up by `seq`.
- Subject: a pure `deriveSubject(claim: Claim, events, incidentId)` in `libs/org-memory/src/subject.ts`
  that walks the claim's provenance to its source event and reads structured origin fields, in
  order: `edge.finding` / `agent.finding` `resource` (`libs/edge-consolidation/src/events.ts:90`)
  → `service`; the trigger's canonical `entity` field (`libs/triggers/src/normalize.ts:19,61,78`)
  or alert name → `alert_pattern`; the `source` of an `agent.query` in provenance → `vendor`;
  otherwise `{ subjectType:'other', subjectKey:'incident-<id>' }`. No key is ever built from
  statement words.
- Re-close semantics (spec edge case): `isCompleted` (`:118-120`) makes extraction run once per
  incident, ever ("real success, never re-run"), so a claim admitted between two closes would
  never be added. The completion marker becomes per close (it carries the closing
  `status.changed` seq; a later close with a higher seq re-runs), and `buildMemoryWrites`
  (`libs/org-memory/src/extraction.ts:89-93, :123-127`) matches an existing entry by
  `sourceClaimRef` before falling back to `subjectType::subjectKey`, so a re-extraction under a
  new subject revises the entry instead of creating a second one beside the old tag-keyed one.
- Backfill (FR-019): a `OrgMemoryBackfillService` on the reactors role, run at module start:
  for each tenant, list entries carrying `sourceClaimRef`, project each source incident's claims
  with the real gate, and downgrade entries whose claim was never admitted with reason "never
  entered the main context". `OrgMemoryRepository.downgrade(tenantId, entryId)` (`:366-371`)
  takes no reason and stamps actor `system:downgrade-detector` with an empty payload; it gains an
  optional `{ reason, actor }` (the underlying `appendEventWithRetry`, `:233-241`, already takes a
  payload). The pass is idempotent by state — an entry already `downgraded` is skipped — so no
  separate completion marker is needed (the audit service only writes, `libs/observability/src/audit/audit.service.ts:45`,
  and `OrgMemoryModule` does not import it); it is bounded by the number of entries with a
  `sourceClaimRef`, and logs one line per tenant. It must not lean on
  `isSourceClaimStillAdmitted` (`libs/org-memory/src/downgrade.ts:29` returns true whenever
  `admittedSeqs` is empty). Downgraded entries are already excluded from every agent and read
  query (`org-memory.repository.ts:138,179,216` filter `status:'active'`), which is what FR-019's
  "not offered as established" needs. Nothing is deleted.
- Copy: `GrandboPage.tsx:201` and `apps/docs/src/pages/architecture/OrgMemory.tsx:10` already
  say "extracted only from corroborated findings" — after this feature that sentence is true;
  the docs page gains one paragraph on subjects and downgrades.

**Alternatives rejected.** Storing unadmitted claims as "leads": rejected by the operator.
Deriving subjects with an LLM: adds a model call to a close-time reactor and an eval burden for a
field the structured origin already carries.

## R6. Declaration event on web declare (D7, FR-021)

**Live mechanism.** `DeclareIncidentButton` calls `createIncident(slug)` and navigates
(`apps/web/src/features/org/DeclareIncidentButton.tsx:27`). `IncidentsService.create`
(`apps/core-api/src/incidents/incidents.service.ts:175-250`) creates the row, writes the OpenFGA
tuple, captures analytics; no timeline event. `appendEventInTxImpl` stamps `number` into an
`incident.opened` payload when one is appended (`:362-368`). The governance projection derives
`declaredAt` and the declared point from `incident.opened` / `incident.triggered`
(`libs/vetting/src/governance.ts:367-376`).

**Decision.** In `create()`, for `source === 'manual'`, append `incident.opened { title? }` as
the first event through `appendEventInTx` inside the creating transaction (so the row and its
declaration commit together, constitution IV). The demo and trigger paths are checked in
implementation for their own first event (`DemoSeedService`, `triggers/*`), so nothing is
double-declared; the projection takes the first declaration only (`:374`), which makes a
duplicate harmless but it is still avoided.

## R7. Attention and connector pulls (D8, FR-022–FR-023)

**Live mechanism.** `libs/vetting/src/attention.ts:288-293` sums three lists; `expiringRelation`
(`:321-326`) returns `'contested'` for a claim the viewer only contested, so it counts.
`ContextPullService.record` (`apps/core-api/src/edge/context-pull.service.ts:135-199`) requires
`actor.kind === 'agent'` with `agentInstanceId` and is called from three routes only (frame,
delta, events); `PullChannel` is `'agent-session' | 'edge-companion'` (label from the
`x-landfall-client` header, `:104-108`). The hosted connector reads through
`IncidentReader` (`apps/core-api/src/mcp-gateway/incident-reader.ts`) with a `SessionScope`
(`libs/mcp-gateway/src/types.ts:283-296`: `sub`, `displayName`, `kind`, `tenantId`, `slug`,
`scopes`, grant id) and never records a pull. The roster's agent list is folded from
`edge.participant.joined` bindings and `governance.pulled` rows (`governance.ts:317-366`).

**Decision.**
- Attention: `expiringRelation` (`attention.ts:321-326`) returns `undefined` when the viewer's
  only relation is a contest, so such claims leave `expiringClaims`; `counts.total`
  (`:288-293`) is unchanged in form. The chip's copy stays "n waiting on you", now true.
- Pulls: `IncidentReader.managerBrief` and `sharedContext` (the live method names) call
  `ContextPullService.record` with `actor = { kind:'agent', humanActorId: scope.sub,
  agentInstanceId: 'connector:' + scope.grantId, displayName: scope.displayName }`,
  `route:'connector'`, `channel:'connector'`, the head seq the read served (the last row of
  `timeline()`, `incident-reader.ts:615-640`) and the raw rows it loaded. `ContextPullService` is
  provided only in `EdgeModule` and not exported (`edge.module.ts:159-173`), and
  `McpGatewayModule` imports `VettingModule`, not `EdgeModule` (`mcp-gateway.module.ts:51`):
  resolve it with `ModuleRef.get(ContextPullService, { strict: false })` as
  `incidents.controller.ts:162` does. `PULL_CHANNELS` / `PULL_ROUTES` are `as const` arrays in
  `libs/contracts/src/dto/governance.ts:69-74` feeding zod enums (`ContextPulledPayloadSchema`
  `:89-90`); both gain `'connector'`, and `governance.ts:322`, which coerces anything that is not
  `edge-companion` to `agent-session`, is extended so the label survives. `timeline()` is bounded
  to 500 rows, so `lastPullFor` may miss an older pull row on a very long incident; the effect is
  one redundant pull row, accepted. `PullRoster` labels the channel "Claude.ai connector".
- Roster: the roster lists `opts.roster.members` = `JoinedHumansService.foldRoster`
  (`governance.ts:459-460`, `governance.service.ts:142`), folded from `edge.participant.joined`
  / `left` only (`joined-humans.service.ts:121-122`), whose sole producer is `EdgeService.join`.
  A `governance.pulled` row alone registers the agent in `agentsByHuman` (`governance.ts:335-341`)
  but a connector-only member with no joined row gets no roster row at all. The `members` input
  is extended: every human with a pull row is a roster member (`leaseLive: false` when they have
  no join lease), so a member who only ever read through the connector is listed and current.

**Alternatives rejected.** Recording a pull for every connector tool call (including
`list_incidents`): only reads that deliver the main context count, per the pull definition
(FR-014–FR-016 of the parent feature).

## R8. Buy-vs-build (Principle I)

No new infrastructure. Every mechanism is intra-repo reuse: the admission write path and its
projection, the governance-settings route and audit row, the NATS reactor pattern, the scribe
fold, the org-memory repository and downgrade path, the pull service, the OpenFGA-backed
`RequirePermission` guard. The only new module is a one-shot backfill on the existing reactor
role.

## Review (constitution v1.3.0 gate, 2026-09-04)

Independent review of spec + plan + research + data-model + contracts against the tree at
`8a834909`, checking every file:line reuse claim. Findings and what changed:

**Must-fix, all applied**
1. `EdgeService` → `AdmissionService` constructor injection is a class-level DI cycle
   (`AdmissionService` → `ParticipantActorService` → `EdgeService`). Fixed: an `EdgeStagingService`
   in `EdgeModule` resolves `AdmissionService` lazily via `ModuleRef` (R1).
2. The realtime push leaked the edge row before staging (`realtime-vetting.filter.ts:53-56`,
   `:103`), and a provenance-only gate would leave a row ungated if staging failed. Fixed: a
   `gated: true` marker stamped at append; `admittedOnly` gates marked rows regardless of claim
   existence; both edge types added to `FILTERABLE_TYPES` (R1). Research's rejected alternative
   (c) was wrong for the reason it gave and has been rewritten.
3. The hosted connector's `sharedContext` bypasses `agentVisible` (`incident-reader.ts:327-378`).
   Fixed: it filters through `agentVisible` with an agent viewer (R1); `managerBrief` is not a
   leak.
4. `ContextPullService` is unreachable from `McpGatewayModule`. Fixed: `ModuleRef` resolution;
   `PULL_CHANNELS` / `PULL_ROUTES` live in `libs/contracts`, not `libs/vetting`; live method
   names are `managerBrief` / `sharedContext`; `governance.ts:322` channel coercion extended (R7).

**Should-fix, all applied**
5. `overrideReason` needs plumbing through `AdmissionDecision` and `claims.ts:205-213` (R2).
6. The admin-admit setting is read via `AdmissionGateService` + Prisma, not `OrganizationsService`
   (module cycle) (R2).
7. Web role comes from the `['my-organizations']` query (`owner | admin | member | billing_admin`),
   not `MeProfile` (R2).
8. `Hypothesis` gains `seq`; the appendix's `projectClaims` shares the new `admission` option;
   `buildSummary`'s existing "not yet determined" branch is the seam (R4).
9. Extraction is once per incident ever; the spec's re-close edge case was false. Fixed: per-close
   marker and `sourceClaimRef` matching in `buildMemoryWrites` (R5).
10. The backfill's downgrade write path lacked a reason and the audit "marker" was unreadable.
    Fixed: `repo.downgrade` gains `{reason, actor}`; the pass is idempotent by state, no marker
    (R5, contract).
11. `classifyClaims` yields `ClaimLike` without provenance; `deriveSubject` takes the projection's
    `Claim`; the trigger field is `entity`, not `alertEntity` (R5, data-model, contract).
12. Connector-only members are not roster members; the `members` input is extended (R7, plan
    risk 2 resolved).
13. `stage()` 409s on a closed room; staging skips silently on closed incidents; the cost claim
    is unmeasured and becomes a task (R1).
14. The owner of an agent-staged claim could corroborate it (`agent:<instance>` author key).
    Fixed server-side: the owning human is excluded for agent-authored claims; the web rule
    matches (R1, spec FR-012 note).
15. `ContextItem.proposer` has no `viaAgent`; the display uses `displayName` + `agentLabel`
    (data-model, contract).

**Notes carried into tasks**
- Verify `appendEventInTx` fan-out (`postgres-context-driver.ts:202-205`) for the declaration
  event, or accept first-load visibility (R6).
- `LiveIncident.tsx:14-39` can append a second `incident.opened`; first wins at
  `governance.ts:372`; harmless.
- Line drift: `admittedOnly` is `context-filter.ts:145-192`; the routing filter is
  `edge-routing.service.ts:563`; `GovernanceService.view` is `:124-160`.

## Implementation notes (T049, 2026-09-04)

What implementation changed against the plan, recorded so the plan stays the record:

1. **Lazy resolution needs tokens, not classes.** `ModuleRef.get(AdmissionService)` from
   `edge/` and `ModuleRef.get(GovernanceService)` from `scribe/` still required the class
   VALUE, which re-created the require ring at module load (`app-module-graph.spec.ts`:
   "ParticipantActorService (?, PrismaService)"). `apps/core-api/src/vetting/injection-tokens.ts`
   exports two dependency-free Symbols; `VettingModule` aliases them with `useExisting`; the two
   callers import the classes as types only. `ScribeModule` no longer imports `VettingModule`
   (research R4's "no cycle" held for module imports but not for the require graph through
   `demo-auto-archive.service`).
2. **The gated marker is stamped on the built payload**, not the request body:
   `contributionEvent` copies only the fields it knows per kind, so a body field would have been
   dropped (`edge.service.ts`).
3. **A web-declared incident occupies seq 0.** Nine integration specs assumed an empty timeline
   after `POST /incidents` and appended at `expectedSeq: 0`; they now read the head (the pattern
   `governance-view.integration-spec.ts` already used). The demo seeder passes `source: 'demo'`
   so its own scripted `incident.opened` does not collide.
4. **Extraction on re-close** adds `closeSeq` to the completion marker; legacy markers without it
   are read by position, so nothing already extracted is re-extracted as new. `buildMemoryWrites`
   now also allows two distinct established facts about one subject in one batch (the previous
   fold dropped the second, which US3 AS4 would have failed).
5. **`deriveSubject`** treats `edge.query` like `agent.query` (same `source` field); the backfill
   treats a `claim.verified`-succeeded claim as in context (conservative, mirrors the downgrade
   detector).
6. **`optionsFor` reads the timeline itself**, so a record read costs two timeline reads; accepted
   for the record (a rare, human-paced read), noted for a future single-load refactor.
7. **`PostmortemPage.tsx` does not yet render `consideredHypotheses[].reason`**; the record and
   the export carry it, the page shows the summary sentence and the "Considered, not admitted"
   appendix (which lists the staged claims with their bars). Follow-up: print the reason inline.
8. **Not measured (T019):** staging cost on a 2,000-event room; the contribution's own response is
   returned before staging runs is NOT true — staging is awaited inside `contribute()` after
   presence is touched, so the CLI's response includes it. Measured on the deployed app at T048
   instead; if the p95 regresses, the call moves after the response.

### Second and third automated review rounds (PR #2174, 2026-09-04)

Two further reviews of the pushed head found real defects; each was verified against the source
and fixed in the same PR:

9. **The legacy `override` route let a plain member admit.** The admit decision now requires an
   org admin/owner through either route (`AdmissionService.override`, 403 otherwise); the
   `/admit` route's guard alone was not enough because the older route shares the service.
10. **A `revise` memory write never migrated the subject.** The revise variant now carries
    `subjectType`/`subjectKey` and the repository applies them, so an entry filed under a stale
    tag-derived key moves to the real subject on re-extraction instead of leaving a duplicate.
11. **The backfill conflated "never admitted" with "admitted, then decayed".** "Ever admitted" is
    read from the historical `claim.admitted` events, not from the projection at sweep time,
    so a tenant with `demoteOnStale` never sees a legitimately admitted fact downgraded as
    "never entered".
12. **The codeFinding widget pair leaked a gated finding's snippet.** The two widget events are
    stamped `gated: true, gatedSourceSeq: <finding seq>` and follow the finding through
    `agentVisible` and the realtime filter (both now list the widget types); a row that names
    a source is unlocked exactly when the source is. Presence (`doing`) is one unfiltered live
    list, so a gated share's words no longer travel through it either, and the frame's
    `workingTheory`/`awaitingDecision` are narrowed to the claims an agent viewer may see
    (`assembleFrame` takes the viewer).
13. **`adminAdmitEnabled` failed open.** A read failure now propagates instead of resolving to the
    permissive default.
14. **The connector's `summary` read used the raw timeline**; it goes through `agentVisible` like
    `sharedContext`.
15. **`governance-settings.integration-spec` asserted exactly two keys**; it now expects the
    default `adminAdmitEnabled: true`.
16. **An empty finding/hypothesis** is refused with 400 instead of being gated and never staged.
17. **The gate-off / shadow pass-through in `admittedOnly` is intentional** (the reviewer's open
    question): with the gate off or in report-only mode a share enters at once with the
    gate-shadow reason (`edge-staging.integration-spec`, "with the gate report-only, a share
    enters at once"), so the row is admitted the moment it exists and there is nothing to hide.
    D1 stages through the gate; it does not add a second gate that the organization turned off.
18. **Local integration runs.** Three suites (`vetting`, `dual-track`, `org-memory` US3) depend on
    the chat reactor's dynamic import of the ESM diagnosis engine, which fails under Jest on this
    machine ("A dynamic import callback was invoked without --experimental-vm-modules"; with the
    flag, Prisma's engine drops the connection). They are unchanged by this feature and not
    runnable locally; the first-run demo seed is now disabled for every integration suite
    (`bootstrap.ts`, `FIRST_RUN_DEMO_ENABLED=false`), which removed the local-only incident
    number offset the seed's race produced.

### Fourth automated review round (PR #2174, 2026-09-04)

19. **`managerBrief` and `list_open_decisions` still read the raw timeline.** `summary()` and
    `sharedContext()` were routed through `agentVisible`, but both ownership reads still folded
    the unfiltered timeline through `projectActivitySummary`, whose `describe()` renders a
    finding's verbatim text into `ownership.engaged[].doing` — the gated words reaching the
    connector by another door. There is now ONE `visibleTo(scope, events, gate)` helper in
    `incident-reader.ts` and every agent-facing read in the file uses it; a structural test
    fails the build if a call site ever passes `tl.events` to `ownershipOf` again.
20. **A same-batch candidate could be dropped after a revise.** `buildMemoryWrites` ended each
    iteration with an unconditional `pendingBySubject.set(key, { index: pending?.index ?? -1 })`,
    which ran after the revise branch too and planted a cache entry with no write behind it. A
    later candidate for the same subject then read that entry as "already pending" (skipping
    `create`) and folded into index -1 (writing nothing) — the fact vanished with no write and
    no log. Each branch now records its own pending index, and the fold rewrites the pending
    write in place KEEPING ITS KIND, so folding into a revise can no longer abandon the entry
    that revise was correcting. Three tests cover it; two fail against the previous code.

