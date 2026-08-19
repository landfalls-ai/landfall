# Feature Specification: Escalation Timer

**Feature Branch**: `056-escalation-timer`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Escalation timer: unanswered page → next-level page draft (GitHub issue #210, part of Epic #191 \"P0-2 · Acknowledgement + escalation loop — notice silence\"). If the paged responder neither acks (#209) nor joins within N minutes, escalate to the next level, under the standing pre-approval model (#211), using the PagerDuty escalation policy when configured else a per-org fallback list, and never silence when the chain is exhausted."
**GitHub**: Story #210, Story #211, Epic #191

**Revision note (2026-08-19, consolidation + implementation pass)**: this spec originally covered
story #210 only, with story #211 (standing pre-approval) treated as an external dependency this
feature merely "honors" (old User Story 4 below). Since first drafted: (a) story #209 (acknowledgement)
shipped and is confirmed live on `dev` (`libs/oncall/src/ack.ts`, `apps/core-api/src/oncall/ack-redeem.controller.ts`,
`ack-ticket.service.ts`) — this spec's dependency on it is real, not aspirational; (b) story #210's
own pure logic ALSO shipped (`libs/oncall/src/escalation.ts`'s `buildEscalationChain`/`resolveNextEscalation`,
`events.ts`'s `escalationExhaustedEvent`, `paging.ts`'s `escalationIdempotencyKey`) but was never wired
to anything live — zero references outside unit tests, confirmed by direct grep against `apps/`;
(c) story #211 was never separately spec'd anywhere in the repo, so it has no other home — this
revision absorbs it directly into User Story 4 below rather than leaving it as a permanently-deferred
dependency; (d) a duplicate parallel spec (`specs/20260819-121251-oncall-escalation-loop/`) was
drafted and senior-reviewed independently before this consolidation was directed — its corrections
(a real defect in the shipped `escalationPagedEvent`, a missing draft→approve→send step, a corrected
config-storage decision, a content-hash approval-versioning design, and others) are folded into this
spec and its sibling documents below rather than kept as a second spec directory. Every other User
Story (1-3) and FR (001-014) below was checked against the live source and holds as originally
written; changes are called out inline where they occur.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Silence past the timeout escalates automatically (Priority: P1)

An on-call responder is paged for an incident. They neither acknowledge the page (feature 055's `oncall.page.acknowledged`) nor join the war room within the organization's configured timeout. Today, nothing happens — the page simply sits unanswered and the incident stalls until someone notices. This story makes Landfall notice for them: past the timeout, it automatically drafts and sends a page to the next responder in the escalation chain.

**Why this priority**: This is the entire point of the epic — "notice silence." Every other story in this feature (chain resolution, exhaustion handling, timeline visibility) only matters in service of this one behavior actually firing when a responder goes silent.

**Independent Test**: Page a responder, let the configured timeout elapse without an ack or a room join, and verify the next responder in the chain receives a page and a timeline event records the escalation — independently testable with a fixture roster and a fast-forwarded/short timeout, no UI required.

**Acceptance Scenarios**:

1. **Given** a responder was paged for round N and the org's escalation timeout has elapsed with no acknowledgement and no room join, **When** the periodic sweep runs, **Then** the next responder in the escalation chain is paged and a timeline event records the escalation with the level and chain reference.
2. **Given** a responder acknowledges or joins the room before the timeout elapses, **When** the sweep runs, **Then** no escalation page is drafted for that round.
3. **Given** a responder acknowledges via one path (Slack) mere seconds before the sweep would have escalated, **When** the sweep runs immediately after, **Then** it observes the acknowledgement and does not escalate (no race that pages someone who already responded).

---

### User Story 2 - The escalation chain comes from PagerDuty when configured, else an org fallback list (Priority: P1)

An organization that has PagerDuty configured wants escalation to follow the exact levels their PagerDuty escalation policy already defines — the order they already trust. An organization without PagerDuty (or without a policy resolvable for this incident) still needs escalation to work, so it falls back to a simple, admin-configured ordered list of responders for that org.

**Why this priority**: Without a real chain to escalate through, User Story 1 has nowhere to send the next page — this is the resolution logic User Story 1 depends on, and it is equally foundational to making escalation actually reach someone.

**Independent Test**: Given a fixture PagerDuty escalation policy for one org and a fixture fallback list for another (no PD), verify the resolved "next responder" matches the PD policy's next level for the first org and the fallback list's next entry for the second — a pure function test, no timer or network involved.

**Acceptance Scenarios**:

1. **Given** an organization has PagerDuty configured with a resolvable escalation policy for the incident's service, **When** the next responder is resolved, **Then** it is the next level of that PagerDuty escalation policy.
2. **Given** an organization has no PagerDuty escalation policy configured (or configured PagerDuty for other lookups is currently unavailable), **When** the next responder is resolved, **Then** it is the next entry in the org's admin-configured fallback responder list.
3. **Given** neither a PagerDuty policy nor a fallback list is configured for the org, **When** the next responder is resolved, **Then** the resolution honestly reports "no chain configured" rather than fabricating a responder or silently doing nothing.

---

### User Story 3 - An exhausted chain is loud, never silent (Priority: P1)

Every level in the escalation chain has been tried and none acknowledged or joined. Silence at this point is the exact failure the epic exists to prevent, so the room must be told loudly that escalation ran out of people to page.

**Why this priority**: An escalation feature that can itself terminate in silence has reintroduced the bug it was built to fix — this is the safety backstop and must ship alongside User Story 1, not as a later polish pass.

**Independent Test**: Drive a fixture chain of two responders through consecutive timeouts with no ack/join from either, and verify a loud `oncall.escalation.exhausted` timeline event appears after the last level's timeout — independently testable with fixture data and a fast-forwarded timeout, no UI or real paging required.

**Acceptance Scenarios**:

1. **Given** the last responder in the escalation chain has also gone unanswered past the timeout, **When** the sweep runs, **Then** an `oncall.escalation.exhausted` timeline event is appended and no further page is drafted for that round.
2. **Given** a chain has already been exhausted for a round, **When** the sweep runs again before anything else changes, **Then** it does not append a second exhaustion event for the same round.

---

### User Story 4 - Escalation pages require, and honor, the standing pre-approval (Priority: P1)

Automated follow-up pages are a state-changing, human-in-the-loop-sensitive action (Constitution Principle V). **Revised 2026-08-19**: this story now implements the standing pre-approval mechanism itself (formerly sibling story #211, never separately spec'd elsewhere) as well as honoring it — an org admin grants the org's escalation policy a standing, audited, revocable, version-bound approval; every escalation page the sweep drafts checks for a valid one before it is allowed to send, and fails closed with a named reason when none exists.

**Why this priority**: Raised from P2 to P1 in this revision. It is not an optional add-on to User Story 1 — it is User Story 1's constitutional precondition. Shipping automatic escalation without a real (not stubbed) approval mechanism underneath it would be a live Principle V violation, not a documented future gap.

**Independent Test**: As an org admin, grant a standing approval for the org's current escalation configuration, verify it is recorded with who/when/which version; revoke it and verify the revocation is recorded; edit the underlying configuration and verify the approval auto-invalidates without a separate revoke call. Then, with a fixture org that has no valid standing approval, drive an unanswered page past its timeout and verify the sweep refuses to send the escalation page, records why, and does not treat the refusal as chain exhaustion.

**Acceptance Scenarios**:

1. **Given** an org admin is viewing the org's escalation configuration, **When** they approve it, **Then** the system records an audited approval bound to the exact configuration content at that moment, with the admin's identity and timestamp.
2. **Given** a standing approval exists, **When** the admin revokes it, **Then** the system records the revocation (who/when) and no valid approval exists from that point forward.
3. **Given** a standing approval exists for one version of the escalation configuration, **When** the configuration (timeout or fallback responder list) is subsequently edited, **Then** the existing approval no longer counts as valid for the new version automatically — no separate revoke action is required to detect the drift.
4. **Given** a non-admin org member, **When** they attempt to grant or revoke the approval, **Then** the action is refused.
5. **Given** an organization has no valid standing approval for its escalation policy, **When** a page would otherwise escalate, **Then** the escalation is refused with a named reason recorded on the timeline, and no message is sent.
6. **Given** an organization's standing approval is later granted, **When** the next sweep runs for an incident whose timeout has already elapsed, **Then** the escalation proceeds normally (the refusal was not a permanent, per-round dead end).
7. **Given** an org revokes its standing approval mid-incident, after an escalation round is already partway through the chain, **When** the next sweep tick runs, **Then** it refuses further escalation for that round rather than treating the mid-chain state as separately grandfathered in.

---

### Edge Cases

- The org's escalation timeout is reconfigured mid-incident (e.g., an admin lowers it from 5 to 2 minutes) — the sweep must evaluate against the *current* configured value, not a value captured when the page was drafted, since no separate timer state exists to have captured one.
- The process restarts (or a different replica picks up the next sweep tick) between a page being sent and the timeout elapsing — escalation must still fire correctly, since "page outstanding, unacked past timeout" is derived fresh from the timeline on every sweep, not from in-memory state (mirrors feature 040's reconcile pattern).
- A responder acknowledges a *previous* round's page after a new round has already started (a stale ack) — per feature 055's round-scoping (FR-005 of `specs/055-page-acknowledgement/spec.md`), this must not be mistaken for an acknowledgement of the current round.
- The incident is resolved/closed while an escalation timer would otherwise still be running — no further escalation should fire for a closed incident (mirrors feature 028's freeze-on-close posture for channel mirroring).
- A PagerDuty escalation policy lookup that previously succeeded starts failing mid-incident (API outage) — resolution must report an honest "lookup failed" outcome rather than silently falling back to the org fallback list without saying so, and must not crash the sweep for other incidents.
- Two sweep ticks overlap (a slow sweep still running when the next tick fires) — escalation for a given round must fire at most once regardless (idempotency key discipline), never twice.
- **[2026-08-19]** An admin approves the escalation policy, then an entirely different admin later edits it — the approval still invalidates (the identity of who edits it is irrelevant to whether the *content* changed).
- **[2026-08-19]** An incident's paging round re-pages (a new `oncall.resolved` mints a new `resolutionSeq`) after a prior round already escalated — the new round's "levels already attempted" MUST be scoped to its own `resolutionSeq`, never inherited from a stale prior round (this is the shape of a real defect found in the shipped `escalationPagedEvent`, fixed as part of this feature — see research.md's revision note and FR-008a below).
- **[2026-08-19]** A responder's page is drafted but never actually approved+sent (e.g. the send path fails after drafting) — the escalation timeout clock MUST NOT start from an unsent draft; see FR-007a.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a per-organization configurable escalation timeout (in minutes), with a documented default (e.g. 5 minutes) when an org has not configured one.
- **FR-002**: The system MUST derive "this page is outstanding and unacknowledged past the timeout" purely by reading the incident timeline (the page event and the absence of a later acknowledgement or room-join event for that round) on each periodic sweep — no escalation timer state may be held only in process memory.
- **FR-003**: A periodic sweep MUST evaluate all incidents with an outstanding page across every organization and escalate exactly those whose current timeout has elapsed with no ack and no join.
- **FR-004**: When an organization has a resolvable PagerDuty escalation policy for the incident's service, the next responder MUST be resolved from that policy's next level.
- **FR-005**: When no PagerDuty escalation policy is *configured* for the organization, the next responder MUST be resolved from the organization's admin-configured ordered fallback responder list. When a PagerDuty policy IS configured but a *lookup* against it fails (FR-014), the same fallback list MUST be used if one is configured, but the resulting resolution MUST be recorded as a failure-triggered substitution, not as an ordinary "PagerDuty not configured" fallback (see FR-014).
- **FR-006**: When neither a PagerDuty policy nor a fallback list is configured, chain resolution MUST report an explicit "no chain configured" outcome rather than fabricating a responder or resolving silently to nothing.
- **FR-007**: An escalation page MUST be issued only when a valid standing approval exists for the organization's escalation policy (per this story's own User Story 4, as revised 2026-08-19 — previously deferred to a sibling story #211 that never separately existed); when none exists, the system MUST refuse to send, record a named reason on the timeline, and MUST NOT treat the refusal as chain exhaustion.
- **FR-007a** *(added 2026-08-19)*: The escalation timeout clock for a given responder's page MUST start from the moment that page was actually **sent** (approved and delivered through the existing feature-009 egress gate), not from the moment it was merely drafted. A drafted-but-unsent page (e.g. a send-path failure) MUST NOT silently start the countdown to escalating past that same responder.
- **FR-008**: Each escalation page MUST be idempotent per level per round, reusing `libs/oncall`'s existing idempotency-key discipline (`pagingIdempotencyKey`-style keying extended with the escalation level) so overlapping or repeated sweep ticks never send a duplicate page for the same level of the same round.
- **FR-008a** *(added 2026-08-19, defect fix)*: "Levels already attempted" MUST be scoped to the CURRENT paging round (`resolutionSeq`), never folded across a prior round of the same incident. (The shipped `escalationPagedEvent` as originally implemented omitted `resolutionSeq` from its payload while its sibling `escalationExhaustedEvent` carried it — an asymmetry that would cause a second paging round to read as already-exhausted from its first sweep tick. This feature fixes that as in-scope, not pre-existing-and-untouched, work.)
- **FR-009**: Every escalation MUST append a timeline event recording the level escalated to, a reference to the policy or fallback list used, and (when applicable) the standing-approval version that authorized it.
- **FR-010**: When every level of the resolved chain has been tried and none has acknowledged or joined within its timeout, the system MUST append a loud `oncall.escalation.exhausted` timeline event and MUST NOT silently stop.
- **FR-011**: A chain-exhaustion event MUST be appended at most once per escalation round — a repeated sweep observing the same already-exhausted round MUST NOT append a second exhaustion event.
- **FR-011a** *(added 2026-08-19)*: An escalation page MUST actually reach the responder — drafting it (`comms.message.drafted`) is necessary but not sufficient; the system MUST also approve and send it through the existing feature-009 `CommsService` gate (`canSend`) before the escalation is considered issued. The approval attributed to this automated send MUST be traceable to the standing approval that authorized it (FR-009), not to an unattributed or fabricated human actor.
- **FR-011b** *(added 2026-08-19)*: The room's timeline/feed UI MUST render `oncall.escalation.paged`, `oncall.escalation.exhausted`, and the new `oncall.escalation.refused` (FR-007) event types with a human-readable summary, not silently drop them — "loud, never silent" (User Story 3) requires the event to be visible to a human reading the room, not merely present in the raw timeline data.
- **FR-012**: The sweep MUST NOT escalate or evaluate timeouts for an incident that is not OPEN (e.g., already resolved/closed) — no further escalation may fire once the incident is closed.
- **FR-013**: The escalation timeout MUST be evaluated against the organization's *currently* configured value at sweep time, not a value captured when the original page was sent.
- **FR-014**: A PagerDuty escalation-policy lookup failure MUST be reported as an honest failed outcome (visible on the timeline or in logs). If an org fallback list is also configured, resolution MAY proceed via that list (per FR-005), but only with the substitution explicitly recorded (e.g. `reason: pd-lookup-failed`) — it MUST NOT read identically to the ordinary "this org simply has no PagerDuty policy configured" fallback case. If no fallback list is configured either, the outcome MUST be the terminal `lookup-failed` outcome (data-model.md), never silently reinterpreted as `no-chain-configured` (which implies nothing was ever set up, a materially different operator-facing fact).

**Standing pre-approval (User Story 4, formerly story #211 — implemented directly in this spec as of the 2026-08-19 revision, not deferred):**

- **FR-015**: The system MUST let an org admin grant a standing approval for that org's current escalation configuration (timeout + fallback responder list), recording who approved it and when.
- **FR-016**: The system MUST bind each standing approval to the exact content of the org's OWN stored escalation configuration at the moment of approval (a deterministic content hash, mirroring feature 009's `versionOf` — research.md), such that any subsequent edit to that configuration invalidates the existing approval automatically (the admin must re-approve). PagerDuty-side policy content (when a PD policy, not the fallback list, ends up driving chain resolution per FR-004) is explicitly OUTSIDE this hash — Landfall does not snapshot or diff PagerDuty's own policy content for this purpose, since it does not own or store it.
- **FR-017**: The system MUST let an org admin revoke the standing approval at any time, recording who revoked it and when. A revoked approval MUST NOT be treated as valid again without an explicit new approval.
- **FR-018**: Only an org admin MAY grant or revoke the standing approval; the system MUST refuse the action for any other role.
- **FR-019**: Every grant and revocation MUST be recorded through this platform's existing global audit mechanism (`AuditInterceptor`), which records actor + method + URL + tenant + outcome automatically on every state-changing request under `/o/:slug/...` — the specific configuration version an approval covers, and the resolved display name of who granted/revoked it, are additionally stored on the approval record itself, since the interceptor does not capture request bodies.
- **FR-020**: The system MUST expose a way for an admin (and, read-only, other permitted org members) to see the current approval status — valid/none, which configuration version it covers, and its grant/revoke history.
- **FR-021**: The standing approval is scoped per-organization (one approval covers all of that org's escalation activity), not per-service or per-PagerDuty-policy.

*Deferred to sibling story #212 ("PD adapter: read schedules + escalation policies", spec'd at `specs/058-pd-schedules-escalation/`), not duplicated here: the actual `GET /escalation_policies` PagerDuty read adapter (`readEscalationPolicy(config, {policyId}, ctx) => {policyRef, levels}`, throws on transport failure, empty `levels` array on an unresolvable policy). This feature specifies the chain-resolution *behavior* against that adapter's documented output shape; if #212 has not yet landed at implementation time, this feature's PD-policy-branch wiring tasks are sequenced after it — the org-fallback-list path (FR-005/FR-006) has no dependency on #212 and ships independently.*

*Known pre-existing scaffolding*: two rough task issues, #243 ("Escalation chain resolution: PD policy levels + org fallback list") and #244 ("Escalation timer sweep + next-level page draft"), were hand-authored against this story before this epic had a full spec/plan/tasks breakdown. This spec supersedes them with the requirements above; when this feature's own tasks are converted to GitHub issues, task issues covering the same ground as #243/#244 MUST reference them explicitly and instruct checking their content/any linked work before duplicating implementation effort.

### Key Entities *(include if feature involves data)*

- **Escalation round**: The state, derived purely from the timeline (not a separate table), of one outstanding page-and-response cycle for an incident — which responder was paged, at what level, under which `resolutionSeq`, and whether/how it was answered (ack, join, or still outstanding).
- **Escalation chain resolution (outcome)**: The result of resolving "who is next" for an organization — either a specific next responder (sourced from a PagerDuty policy level or an org fallback-list entry, each tagged with its source), a "no chain configured" outcome, or a "lookup failed" outcome. Never a fabricated responder. (Shipped as `EscalationStep`/`EscalationOutcome`/`EscalationChainSource` in `libs/oncall/src/types.ts` — see data-model.md's revision note for the exact mapping from this spec's earlier vocabulary to the shipped one.)
- **Per-organization escalation configuration**: The admin-configured timeout (minutes) and, when PagerDuty is not the source, the ordered fallback responder list — organization-scoped. Stored as columns on `organizations` (data-model.md), not a dedicated table (revised 2026-08-19 — see data-model.md's revision note for why).
- **Standing escalation-policy approval** *(new, 2026-08-19 — formerly story #211)*: A per-organization, audited, revocable record that a specific admin approved a specific content-version of the org's own escalation configuration for unattended automatic use. Has a validity state (valid / revoked / superseded-by-edit) and an append-only grant/revoke history.
- **`oncall.escalation.exhausted` (event, new)**: An immutable timeline event recording that every level of the resolved chain was tried with no ack/join — the "loud, never silent" backstop this feature adds to the existing closed `oncall.*` event vocabulary (`libs/oncall/src/events.ts`).
- **`oncall.escalation.refused` (event, new, 2026-08-19)**: An immutable timeline event recording that an escalation would have fired but was refused because no valid standing approval existed, with a named reason (FR-007).
- **Escalation timeline event (extension of the existing paging-event shape)**: Each next-level page, when sent, is recorded the same way an initial page is (feature 028's `comms.message.*` draft/send events), additionally carrying the escalation level and the chain/policy reference and standing-approval version per FR-009.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An unanswered page reliably escalates to the next responder within one sweep interval of the organization's configured timeout elapsing, with zero manual intervention, verified across a sustained test with multiple concurrent incidents.
- **SC-002**: 100% of escalation pages are idempotent — a test that fires the sweep repeatedly (including overlapping ticks) against the same unanswered round never produces more than one page for the same level of the same round.
- **SC-003**: 100% of exhausted chains produce exactly one `oncall.escalation.exhausted` event, never zero (silent) and never more than one (duplicate) for the same round, verified across repeated sweep runs.
- **SC-004**: Zero escalation pages are sent for any organization lacking a valid standing approval, verified by an automated test asserting no send occurs and a named refusal reason is recorded instead.
- **SC-005**: A process restart between a page being sent and its timeout elapsing does not prevent escalation from firing correctly, verified by a test that re-derives sweep state from the timeline alone with no carried-over in-memory state.
- **SC-006** *(added 2026-08-19)*: An admin can grant, view, and revoke the standing approval entirely self-serve with no engineering involvement.

## Assumptions

- **Sweep mechanism**: A periodic, idempotent sweep (mirroring feature 040's `selfmon-reconcile` / feature 025's provisional-sweep pattern already in this codebase) is the mechanism that evaluates timeouts and drives escalation — not a per-incident in-process timer (`setTimeout`), which would not survive a restart and would not work across Landfall's multiple stateless replicas (Constitution: built for scale from day one). **Fixed at 60 seconds, platform-wide** (research.md R1) — not per-org configurable.
- **Escalation level as an extension of `resolutionSeq`-style idempotency**: `libs/oncall/src/paging.ts`'s existing `pagingIdempotencyKey(incidentId, responderId, resolutionSeq)` covers one responder per round; this feature's escalation levels within a round need their own dimension (level index) added to that key shape rather than a new independent scheme, consistent with reusing existing primitives per repo convention. **Status: already shipped and tested** (`escalationIdempotencyKey`, `libs/oncall/src/paging.ts`) — no new work needed for the key itself.
- **Dependency ordering (revised 2026-08-19)**: This feature depends on story #209 (acknowledgement events + `JoinState` "acknowledged") — confirmed already shipped on `dev`. Story #211 (standing pre-approval) is no longer an external dependency — it is implemented directly by this feature's User Story 4. Story #212 (PagerDuty escalation-policy adapter, `specs/058-pd-schedules-escalation/`) is still a real external dependency for the PD-policy half of chain resolution only; where it has not landed at implementation time, this feature's PD-branch wiring tasks are sequenced/blocked accordingly, and its org-fallback-list path is independently implementable and testable without it.
- **No new mutable timer table**: Consistent with Principle IV (event-sourced truth), "is this page still outstanding" is answered by reading the timeline, not by a bespoke `escalation_timers` row that could drift from what the timeline says actually happened.
- **Escalation pages ride the existing paging/comms path**: Sending the next-level page reuses the same feature-009 approval-gated `comms.message.*` draft/approve/send mechanism story #209's and feature 028's own pages already use, not a new send path — the standing pre-approval (User Story 4) is what authorizes the *automated* drafting AND sending of that page without a human clicking approve each time (FR-011a), not a replacement for the underlying comms mechanism or its `canSend` gate.
- **Audit trail scope** *(added 2026-08-19)*: FR-019's "existing audit mechanism" is the platform's global `AuditInterceptor` — confirmed to record actor + HTTP method + target URL + tenant + outcome automatically on every state-changing request, and confirmed to NOT capture request bodies. The specific configuration version an approval covers, and the resolved display name of who granted/revoked it, are therefore fields on the approval record itself.
