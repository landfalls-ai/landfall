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

**Decision.** Keep the edge event exactly as it is (every reader of `edge.finding` /
`edge.hypothesis` — the chat feed, the participants section of the postmortem, sub-investigation
trails, the code-finding widget, activity summary — keeps working), and ADD a staged claim
through the real admission write path: after the append, for kind `finding` without the `note`
marker and for kind `hypothesis`, call `AdmissionService.stage(slug, incidentId, humanActorId,
{ claimClass, statement, provenance: [{ sourceType, sourceSeq: <edge seq>, quote }], confidence,
agentInstanceId })` (`apps/core-api/src/vetting/admission.service.ts:76-118`). `stage()` already
resolves the agent actor from the grant (`actorFor(..., agentInstanceId)`, `:95`), sanitizes the
statement, clamps confidence onto the staged payload as the FR-004 stated confidence, and
`reconcile()`s so gate-off / report-only orgs get their materialized entry (`:300-317`). Class is
passed explicitly — `observation` for a finding, `causal` for a hypothesis — so `inferClass`
(`:411-416`) never has to guess. The stated confidence rides the claim; it is never read by
`decideAdmission` (`libs/vetting/src/admission.ts`), which is what FR-002 asks for.

**Dedupe (FR-006).** Same rule as the diagnosis precedent: before staging, `projectClaims` over
the timeline and reuse a claim whose provenance already points at an edge seq with the same
author key and identical sanitized statement while it is still `staged`. The edge event is still
appended (it is what the agent said, when); only the claim is not duplicated.

**Visibility (FR-003).** Agents read the room through `admittedOnly`
(`apps/core-api/src/vetting/context-filter.ts:146-185`), which today filters only rows whose seq
IS a claim ("rows that are not claims are none of this filter's business", `:169-176`). Extend it:
build `gatedSourceSeqs: Map<sourceSeq, claimSeq>` from every claim's provenance entries of
`sourceType` `finding` / `hypothesis`, and treat a row whose seq is a gated source exactly like the
claim row itself — visible when the claim is admitted, or to a viewer bound to the author
(`ownedStaged`), otherwise dropped. Because the context frame, delta and events routes all pass
their timeline through this filter for agent viewers (`room-state.port.ts`, `edge-routing.service.ts:713-745`),
the extension covers the brief, the delta and search at once. Members' web feed keeps showing
the edge event (spec: visible to room members), with a "waiting for the room" badge derived from
`useAdmission().staged` mapped by provenance `sourceSeq` — the same badge mechanism
`shadowBadge.ts` uses.

**Gate off / report-only (FR-005).** Nothing extra: `stage()` + `reconcile()` behave for an
agent-staged claim as for a human one; `governance.ts:559-563` derives `gate-off` /
`gate-shadow` entry reasons from the mode.

**Alternatives rejected.** (a) Append `claim.staged` INSTEAD of the edge event: breaks eleven
readers and the CLI's own seq-based retry contract (`edge.service.ts:226-230`). (b) Stage in the
CLI (client-side `POST /claims`): the CLI is a separate repo and every other MCP client would
have to do the same; the server is the one place. (c) A marker on the edge event
(`claimSeq`): needs the claim seq before the edge event exists; provenance already links the two
in the other direction, and the filter can read it.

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
- Record: `claim.admitted` gains an optional `reason` (additive); `governance.ts` carries it as
  `entry.overrideReason`; `entryReasonText` renders "admitted by <name>: <reason>";
  `buildMainContextSection` (`governance.ts:812-860`) passes it into the postmortem.
- UI: the Context tab card shows "Admit" for admins when the setting is on, disabled until a
  reason is typed. The viewer's admin status comes from `me.role` (`apps/web/src/api/me.ts:42`);
  the setting is fetched with the existing `governanceSettings` client
  (`apps/web/src/api/governanceSettings.ts`) only when the viewer is an admin (the route is
  admin-gated).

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
- Ranking: compute `projectClaims(events, {gateEnabled, policy, gateEnabledAt, now})` once in
  `buildPostmortem` (it already runs it for the appendix); map each hypothesis event seq to a
  claim through provenance (`sourceType:'hypothesis'`, `sourceSeq`); a hypothesis is
  **headline-eligible only if that claim is admitted and not quarantined**. Everything else
  goes to `consideredHypotheses` with a `reason`: the claim's shortfall text when staged, "never
  proposed to the main context" when no claim exists. When nothing is eligible, `rootCause` is
  undefined and `buildSummary` opens with "No root cause was established."
- Real gate and roster: `ScribeService` gets the same options the governance view uses by
  calling a new `GovernanceService.optionsFor(slug, incidentId)` (extracted from `:143-152`),
  and passes `{ governance: { gate, roster }, admission: { gateEnabled, policy, gateEnabledAt } }`
  into `buildPostmortem` from `getDraft`, `renderRecord` (via `getDraft`) and `saveDraft`.
- The markdown export (`libs/scribe/src/export.ts`) prints the same fields; no format change
  beyond the "no root cause" sentence and the per-hypothesis reason.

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
- Extract only claims with `admittedSeqs.has(seq)` (in context at close). `classifyClaims`
  keeps computing the established confidence.
- Subject: a pure `deriveSubject(claim, events, incidentId)` in `libs/org-memory` that walks the
  claim's provenance to its source event and reads structured origin fields, in order:
  `edge.finding` / `agent.finding` `resource` → `service`; `incident.triggered` / alert payload
  `alertEntity` or alert name → `alert_pattern`; a known vendor/source name (`source` of an
  `agent.query` in provenance) → `vendor`; otherwise `{ subjectType:'other', subjectKey:'incident-<id>' }`.
  No key is ever built from statement words.
- Backfill (FR-019): a one-shot `OrgMemoryBackfillService` on the reactors role: for each
  tenant with entries carrying `sourceClaimRef`, project the source incident's claims with the
  real gate; entries whose claim was never admitted are downgraded with reason
  "never entered the main context" through the downgrade service's existing write path;
  completion recorded as an audit row `org-memory.backfill.completed` per tenant so it runs once
  per tenant. Nothing is deleted.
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
- Attention: `expiringRelation` returns `undefined` when the viewer's only relation is a
  contest, so such claims leave `expiringClaims`; `counts.total` is unchanged in form. The chip's
  copy stays "n waiting on you", now true.
- Pulls: `IncidentReader.getBrief` and `readSharedContext` call `ContextPullService.record` with
  `actor = { kind:'agent', humanActorId: scope.sub, agentInstanceId: 'connector:' + grantId,
  displayName: scope.displayName }`, `route:'connector'`, `channel:'connector'`, the head seq the
  read served and the raw timeline it loaded. `PullRoute` and `PullChannel` gain `'connector'`;
  `PullRoster` labels it "Claude.ai connector". The roster fold already registers an agent from a
  pull row when no join binding exists (verified in implementation; if it does not, the fold is
  extended, since the spec requires the member to read as current).

**Alternatives rejected.** Recording a pull for every connector tool call (including
`list_incidents`): only reads that deliver the main context count, per the pull definition
(FR-014–FR-016 of the parent feature).

## R8. Buy-vs-build (Principle I)

No new infrastructure. Every mechanism is intra-repo reuse: the admission write path and its
projection, the governance-settings route and audit row, the NATS reactor pattern, the scribe
fold, the org-memory repository and downgrade path, the pull service, the OpenFGA-backed
`RequirePermission` guard. The only new module is a one-shot backfill on the existing reactor
role.
