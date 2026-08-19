# Feature Specification: On-Call Escalation Loop — Standing Pre-Approval + Timer Sweep

**Feature Branch**: `20260819-121251-oncall-escalation-loop`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "Complete the P0-2 acknowledgement + escalation loop (GitHub issue #191, epic; stories #209/#210/#211). Story #209 (ack) is already shipped on `dev`. Story #210's pure chain-resolution logic (`libs/oncall/src/escalation.ts`) is already shipped but never wired to anything live — no periodic sweep, no per-org escalation config, nothing calls it outside unit tests. Story #211 (standing pre-approval model) has zero code. This feature closes the remaining gap: a periodic replica-safe sweep that escalates an unanswered page past the org's timeout, per-org escalation configuration, and the standing pre-approval model that lets the sweep's automatic follow-up page comply with Constitution Principle V instead of violating it."
**GitHub**: Epic #191, Stories #210 (escalation timer) and #211 (standing pre-approval model). Story #209 (acknowledgement) is out of scope here — already shipped.

## Clarifications

### Session 2026-08-19

Resolved autonomously against documented best-practice defaults (operator directive: run the full pipeline without a mid-pipeline pause; each answer below is the same "recommended option" analysis the interactive flow would have proposed, accepted rather than left ambiguous).

- Q: For an org whose chain resolves via a PagerDuty escalation policy (content Landfall does not store or own), what does the standing approval's "version-bound, any edit invalidates it" guarantee (FR-002) actually track? → A: The approval is bound to the *org's own* stored escalation configuration record (timeout + fallback responder list) only. Editing that record invalidates the approval. PagerDuty-side policy edits are trusted dynamically at escalation time (Landfall reads whatever PD currently returns) and do NOT retrigger re-approval — Landfall does not snapshot or diff PagerDuty's own policy content, consistent with buy-over-build and with the PD-policy branch being independently in-flight (issue #193) rather than owned here.
- Q: How often does the periodic sweep evaluate outstanding pages? → A: A fixed 60-second interval, platform-wide (not configurable per org). Short enough that SC-001's "within one sweep interval" stays meaningful against the default 5-minute timeout; matches this platform's existing periodic-reconcile precedent (feature 040's `selfmon-reconcile`).
- Q: Is the standing approval scoped per-organization (one approval covers all of that org's escalation activity) or more finely (per-service, per-PagerDuty-policy)? → A: Per-organization. Matches the issue's own framing ("the org's escalation policy is approved ONCE") and the existing org-level admin-toggle precedent (`oncall-egress`); per-service scoping would be a future refinement, not needed for this feature's chain-resolution model which already treats one org as having one resolved chain per incident.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An admin grants a standing, revocable pre-approval so automatic escalation is allowed at all (Priority: P1)

Automatic follow-up paging is a state-changing action, and this platform's rule is that automation proposes while humans approve. Today nothing can escalate automatically without breaking that rule for every single follow-up page. This story gives an org admin a single, deliberate, audited action — approving the org's escalation policy once — that stands as the human decision authorizing every future automatic escalation drawn from that exact policy, until the admin revokes it or changes the policy underneath it.

**Why this priority**: Nothing else in this feature is allowed to send anything automatically without this existing first. It is the constitutional precondition for User Story 2, not an enhancement to it.

**Independent Test**: As an org admin, grant approval for the org's current escalation policy, verify the approval is recorded with who/when/which policy version, then revoke it and verify the record shows the revocation — independently testable via the approval endpoint alone, no timer or paging involved.

**Acceptance Scenarios**:

1. **Given** an org admin is viewing the org's escalation configuration, **When** they approve it, **Then** the system records an audited approval bound to the exact policy content/version at that moment, with the admin's identity and timestamp.
2. **Given** a standing approval exists, **When** the admin revokes it, **Then** the system records the revocation (who/when) and no valid approval exists from that point forward.
3. **Given** a standing approval exists for one version of the escalation policy, **When** the policy (timeout or fallback responder list) is subsequently edited, **Then** the existing approval no longer counts as valid for the new version — the admin must approve again.
4. **Given** a non-admin org member, **When** they attempt to grant or revoke the approval, **Then** the action is refused.

---

### User Story 2 - Silence past the timeout escalates automatically (Priority: P1)

An on-call responder is paged for an incident. They neither acknowledge the page nor join the war room within the organization's configured timeout. Today nothing happens — the page sits unanswered and the incident stalls until a human notices. This story makes the platform notice for them: past the timeout, and only when User Story 1's standing approval is valid, it automatically drafts and sends a page to the next responder in the escalation chain.

**Why this priority**: This is the entire point of the epic — "notice silence." Everything else in this feature exists in service of this behavior actually firing when a responder goes silent.

**Independent Test**: Page a responder, let the configured timeout elapse without an ack or a room join, and verify the next responder in the chain receives a page and a timeline event records the escalation — testable with a fixture roster, a fast-forwarded timeout, and a fixture standing approval, no UI required.

**Acceptance Scenarios**:

1. **Given** a responder was paged for the current round and the org's escalation timeout has elapsed with no acknowledgement and no room join, **When** the periodic sweep runs, **Then** the next responder in the escalation chain is paged and a timeline event records the escalation with the level and chain reference.
2. **Given** a responder acknowledges or joins the room before the timeout elapses, **When** the sweep runs, **Then** no escalation page is drafted for that round.
3. **Given** a responder acknowledges via Slack mere seconds before the sweep would have escalated, **When** the sweep runs immediately after, **Then** it observes the acknowledgement and does not escalate.
4. **Given** an org has no valid standing approval (User Story 1), **When** a page would otherwise escalate, **Then** the escalation is refused, the refusal is recorded on the timeline with a named reason, and no message is sent.

---

### User Story 3 - An exhausted escalation chain is loud, never silent (Priority: P1)

Every level in the escalation chain has been tried and none acknowledged or joined. Silence at this point is the exact failure this epic exists to prevent, so the room must be told loudly that escalation ran out of people to page.

**Why this priority**: An escalation feature that can itself terminate in silence has reintroduced the bug it was built to fix.

**Independent Test**: Drive a fixture chain of two responders through consecutive timeouts with no ack/join from either, and verify a loud escalation-exhausted timeline event appears after the last level's timeout, exactly once even across repeated sweeps.

**Acceptance Scenarios**:

1. **Given** the last responder in the escalation chain has also gone unanswered past the timeout, **When** the sweep runs, **Then** a loud exhaustion event is appended to the timeline and no further page is drafted for that round.
2. **Given** a chain has already been exhausted for a round, **When** the sweep runs again before anything else changes, **Then** it does not append a second exhaustion event for the same round.

---

### User Story 4 - An org admin configures the escalation timeout and fallback responder list (Priority: P2)

An organization needs to control how long "silence" is tolerated before escalating, and — when it has no PagerDuty escalation policy resolvable for an incident's service — needs an ordered list of who to page next. An admin sets both once, self-serve.

**Why this priority**: A documented default timeout lets User Stories 1-3 function without this story, but any real organization needs to tune the timeout and supply its own fallback order rather than live with a fixed default forever.

**Independent Test**: As an org admin, set a timeout and an ordered fallback list, verify the sweep from User Story 2 honors the new value on its very next run (not a value captured earlier), and verify a non-admin cannot change it.

**Acceptance Scenarios**:

1. **Given** an org admin sets the escalation timeout to a new value, **When** the next sweep evaluates an outstanding page for that org, **Then** it uses the newly configured value, not whatever was configured when the page was originally sent.
2. **Given** an org has not configured a fallback list and has no resolvable PagerDuty escalation policy, **When** the next responder is resolved, **Then** the outcome is an honest "no chain configured" rather than a fabricated responder or silent no-op.
3. **Given** a non-admin org member, **When** they attempt to change the escalation configuration, **Then** the action is refused.

---

### Edge Cases

- The org's escalation timeout is reconfigured mid-incident — the sweep evaluates against the *current* configured value, not a value captured when the page was drafted, since no separate timer state exists to have captured one.
- The process restarts (or a different replica picks up the next sweep tick) between a page being sent and the timeout elapsing — escalation still fires correctly, since "page outstanding, unacked past timeout" is derived fresh from the timeline on every sweep, never from in-memory state.
- A responder acknowledges a *previous* round's page after a new round has already started — per the already-shipped round-scoping, this is not mistaken for an acknowledgement of the current round.
- The incident is resolved/closed while an escalation timer would otherwise still be running — no further escalation fires for a closed incident.
- A PagerDuty escalation-policy lookup that previously succeeded starts failing mid-incident — resolution reports an honest "lookup failed" outcome rather than silently falling back without saying so, and does not crash the sweep for other incidents.
- Two sweep ticks overlap (a slow sweep still running when the next tick fires) — escalation for a given round fires at most once regardless.
- An admin approves the escalation policy, then an entirely different admin later edits it — the approval still invalidates (the identity of who edits it is irrelevant to whether the *content* changed).
- An org revokes its standing approval mid-incident, after an escalation round is already partway through the chain — the next sweep tick refuses further escalation for that round rather than treating the mid-chain state as separately grandfathered in.

## Requirements *(mandatory)*

### Functional Requirements

**Standing pre-approval (User Story 1)**

- **FR-001**: The system MUST let an org admin grant one standing approval per organization (per the 2026-08-19 clarification: org-scoped, not per-service or per-PagerDuty-policy) covering that org's escalation activity, recording who approved it and when.
- **FR-002**: The system MUST bind each standing approval to the exact content/version of the org's OWN stored escalation configuration (timeout + fallback responder list) at the moment of approval, such that any subsequent edit to that stored configuration invalidates the existing approval (the admin must re-approve). Per the 2026-08-19 clarification, PagerDuty-sourced policy content is read dynamically at escalation time and is explicitly NOT snapshotted or diffed for this purpose — the approval's validity depends only on the org's own configuration record, not on PagerDuty-side edits.
- **FR-003**: The system MUST let an org admin revoke the standing approval at any time, recording who revoked it and when. A revoked approval MUST NOT be treated as valid again without an explicit new approval.
- **FR-004**: Only an org admin MAY grant or revoke the standing approval; the system MUST refuse the action for any other role.
- **FR-005**: Every grant and revocation MUST be recorded through this platform's existing audit mechanism (the same one already covering other admin-only settings changes), not a bespoke log.
- **FR-006**: The system MUST expose a way for an admin (and, read-only, other permitted roles) to see the current approval status — valid/none, which policy version it covers, and its history.

**Escalation timer sweep (User Story 2)**

- **FR-007**: The system MUST derive "this page is outstanding and unacknowledged past the timeout" purely by reading the incident timeline (the page event and the absence of a later acknowledgement or room-join event for that round) on each periodic evaluation — no escalation timer state may be held only in process memory.
- **FR-008**: A periodic sweep MUST evaluate open incidents with an outstanding page across every organization and escalate exactly those whose current timeout has elapsed with no ack and no join.
- **FR-009**: An escalation page MUST be issued only when a valid standing approval (User Story 1) exists for the organization's escalation policy; when none exists, the system MUST refuse to send, record a named reason on the timeline, and MUST NOT treat the refusal as chain exhaustion (User Story 3).
- **FR-010**: Each escalation page MUST be idempotent per level per round — overlapping or repeated sweep evaluations MUST NEVER send a duplicate page for the same level of the same round.
- **FR-011**: Every successful escalation MUST append a timeline event recording the level escalated to, a reference to the policy or fallback list used, and the standing-approval version that authorized it.
- **FR-012**: The sweep MUST NOT escalate or evaluate timeouts for an incident that is not open — no further escalation may fire once the incident is closed.
- **FR-013**: The escalation timeout MUST be evaluated against the organization's *currently* configured value at sweep time, not a value captured when the original page was sent.

**Exhausted chain (User Story 3)**

- **FR-014**: When every level of the resolved escalation chain has been tried and none has acknowledged or joined within its timeout, the system MUST append a loud, distinct timeline event and MUST NOT silently stop.
- **FR-015**: A chain-exhaustion event MUST be appended at most once per escalation round — a repeated sweep observing an already-exhausted round MUST NOT append a second exhaustion event.

**Per-org escalation configuration (User Story 4)**

- **FR-016**: The system MUST provide a per-organization configurable escalation timeout (in minutes), with a documented default (5 minutes) when an org has not configured one.
- **FR-017**: The system MUST provide a per-organization ordered fallback responder list, used when no PagerDuty escalation policy is resolvable for the incident's service.
- **FR-018**: When neither a PagerDuty policy nor a fallback list is configured/resolvable, chain resolution MUST report an explicit "no chain configured" outcome rather than fabricating a responder or resolving silently to nothing (already true of the shipped pure resolution logic — this story exposes it end-to-end via live configuration).
- **FR-019**: Only an org admin MAY change the escalation timeout or fallback responder list; the system MUST refuse the action for any other role.
- **FR-020**: A PagerDuty escalation-policy lookup failure MUST be reported as an honest failed outcome, distinct from "no PagerDuty policy configured at all," and MUST NOT crash evaluation for other incidents.

### Key Entities *(include if feature involves data)*

- **Standing escalation-policy approval**: A per-organization, audited, revocable record that a specific admin approved a specific version of the org's escalation policy for unattended automatic use. Has a validity state (valid / revoked / superseded-by-edit) and a history of grants and revocations.
- **Per-organization escalation configuration**: The admin-configured timeout (minutes) and ordered fallback responder list for an organization — the "policy" the standing approval covers when no PagerDuty policy is the source.
- **Escalation round**: The state, derived from the timeline (not stored separately), of one outstanding page-and-response cycle for an incident — which responder was paged, at what level, and whether/how it was answered.
- **Escalation-exhausted event**: An immutable timeline event recording that every level of the resolved chain was tried with no ack/join.
- **Escalation-refused event**: An immutable timeline event recording that an escalation would have fired but was refused because no valid standing approval existed, with a named reason.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An unanswered page reliably escalates to the next responder within one sweep interval (60 seconds, platform-wide, per the 2026-08-19 clarification) of the organization's configured timeout elapsing, with zero manual intervention, across a sustained test with multiple concurrent incidents.
- **SC-002**: 100% of escalation pages are idempotent — repeated or overlapping sweep evaluations against the same unanswered round never produce more than one page for the same level of the same round.
- **SC-003**: 100% of exhausted chains produce exactly one loud exhaustion event, never zero and never more than one for the same round.
- **SC-004**: Zero escalation pages are sent for any organization lacking a valid standing approval; every such attempt produces a recorded, named refusal instead.
- **SC-005**: A process restart between a page being sent and its timeout elapsing does not prevent escalation from firing correctly.
- **SC-006**: An admin can grant, view, and revoke the standing approval, and edit the escalation configuration, entirely self-serve with no engineering involvement.

## Assumptions

- **Story #209 (acknowledgement) is out of scope for this feature** — verified already shipped on `dev` (the `oncall.page.acknowledged` event, Slack DM + room ack paths, and join-state folding). This feature only *consumes* that signal (an outstanding page's absence of ack/join) to decide whether to escalate.
- **The pure chain-resolution logic (PagerDuty-policy-or-fallback-list, honest no-chain/exhausted outcomes) is also already shipped** as a library function — verified in `libs/oncall/src/escalation.ts`. This feature wires it to a live, periodic sweep and live per-org configuration; it does not redesign the resolution algorithm itself. Story #210 additionally already shipped the exhaustion-event builder and the level-scoped idempotency key (`libs/oncall/src/events.ts`'s `escalationExhaustedEvent`, `libs/oncall/src/paging.ts`'s `escalationIdempotencyKey`) — Phase 0 research (2026-08-19) confirmed both are written and tested, understating the original draft of this Assumption.
- **REAL DEFECT found during Phase 0 research and in scope for this feature to fix**: the already-shipped `escalationPagedEvent` (`libs/oncall/src/events.ts`) does not carry `resolutionSeq`, so the existing `attemptedEscalationLevels` fold reads across ALL paging rounds of an incident rather than the current one — an incident that re-pages (a new round) would see the previous round's levels as already "attempted" and resolve straight to `chain-exhausted`, never escalating the new round. This directly conflicts with FR-010/FR-015 and the round-scoping edge case below, and must be fixed (adding `resolutionSeq` to the event payload and round-filtering the fold) as part of this feature's Foundational work, not treated as pre-existing/out-of-scope.
- **Sweep mechanism**: a periodic, idempotent sweep (not a per-incident in-process timer, which would not survive a restart and would not work across this platform's multiple stateless replicas) is the mechanism that evaluates timeouts and drives escalation.
- **Escalation pages ride the existing paging/approval-gated messaging path** — the standing pre-approval authorizes the automated *drafting and sending* of a follow-up page without a human clicking approve each time; it does not replace or bypass the underlying messaging mechanism itself.
- **PagerDuty escalation-policy read access**: a sibling, independently in-flight change (GitHub issue #193) is adding the PagerDuty read surface (schedules + escalation policies) this feature's PD-policy branch consumes — confirmed absent from `libs/integrations/src/pagerduty-adapter.ts` today. This feature's org-fallback-list path (User Story 4) works standalone and is independently testable without that surface landing first; the PD-policy branch is designed against its documented output shape and unblocks automatically once it lands, with no rework. FR-020's "lookup failed" vs. "not configured" distinction is honored at the boundary (the sweep/timeline), not inside the existing pure chain-resolution types, since neither ships a `lookup-failed` variant today and extending them is out of scope for this feature.
- **Audit trail scope**: FR-005's "existing audit mechanism" is the platform's global `AuditInterceptor`, confirmed to record actor + HTTP method + target URL + tenant + outcome on every state-changing (`POST`/`PUT`/`PATCH`/`DELETE`) request automatically — it does NOT capture request bodies. The specific version/content an approval covers, and the resolved display name of who granted/revoked it, are therefore fields on the approval record itself, not something the interceptor supplies.
- **No new mutable timer table**: "is this page still outstanding" is answered by reading the timeline, consistent with this platform's event-sourced-truth principle, not by a separate row that could drift from what the timeline says actually happened.
