# Feature Specification: Bi-Directional Paging-Tool Sync (System of Engagement on PD/OG)

**Feature Branch**: `195-paging-sync`
**Created**: 2026-09-11
**Revised**: 2026-09-11 (post senior design review — 7 must-fix, 10 should-fix; see
"Senior Design Review Resolution" below)
**Status**: Implemented (PR #2220) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: GitHub epic [landfalls-ai/landfall#195](https://github.com/landfalls-ai/landfall/issues/195)
"[EPIC] P1-4 · Bi-directional paging-tool sync — system of engagement on top of PD/OG", stories
#214 (PD ack/resolve — **create dropped from v1, see below**), #215 (PD room-link + status
writeback into notes), #216 (Opsgenie ack/close parity, sunset-aware).

## Verified starting state (2026-09-11, against `origin/dev`)

- `libs/integrations/src/pagerduty-adapter.ts` is **strictly read-only** today: `verify`,
  `readOnCall`, `readSchedules`, `readEscalationPolicy`. Its header states "This adapter NEVER
  writes to PagerDuty."
- `libs/integrations/src/opsgenie-adapter.ts` is strictly read-only: `verify` only.
- Every existing PD/OG unit of work (issues #1027, #1074, #1159, #1319, #892, #610, feature-052's
  `normalize-opsgenie` trigger pipeline) is **inbound only** — a PD/OG webhook becomes a Landfall
  timeline event. None of it writes back.
- **No write-back path exists yet.** This spec adds one, in the reverse direction: a human
  decision made inside a Landfall war room, mirrored outward to the paging tool.

## Senior Design Review Resolution (2026-09-11)

The mandatory senior design review (constitution v1.3.0) came back with 7 must-fix findings, 5 of
which made a stated acceptance criterion literally unimplementable as designed. This section
records each resolution; the rest of this document has been rewritten to match. Full mechanical
detail lives in `research.md`.

| # | Finding | Resolution |
|---|---|---|
| M1 | `action` verb never reached the adapter and wasn't version-bound | **Encode the verb in the `channel` string** (`pagerduty:acknowledge:PD123`), exactly the `BuzzCommsAdapter`/`parseBuzzTarget` precedent. Zero port changes: `channel` is already part of `versionOf`'s hash and every drafted-event payload. No `action` field is added anywhere. |
| M2 | The "create" flow could open a second Landfall room when PD's own echo webhook arrived | **"Create" is dropped from v1 scope** (see below) — this eliminates the bug's precondition entirely. |
| M3 | "Create" needs a PD `service_reference` Landfall never collects | **Dropped along with M2** — no config field needed. |
| M4 | The channel-mirror **standing-approval** path (feature 056) could auto-approve a paging write with no per-message human click | **Enforced in code**: `CommsService.approve()` refuses (`ForbiddenException`) any call marked `viaStandingApproval` whose message channel is a `pagerduty:`/`opsgenie:` target. `ChannelMirrorService`'s only auto-approve call site is the one thing that ever sets that flag; the guard is in the shared chokepoint (`CommsService`), not in that one caller, so a future feature reusing standing approval inherits the refusal automatically. FR-007's note-mirror is redesigned to **never** use the standing-approval path (see FR-007). |
| M5 | `realEgressEnabled`'s disjunction never included `pagerDutyConfigured` — a PD-only org (this feature's actual target customer) could never get a real write | **Decision: paging write-enable is fully INDEPENDENT of `isRealEgress`.** The new per-provider flag (FR-004) is already the tenant's explicit opt-in; requiring the chat-egress kill switch on top would be double-gating, and is the exact double-gate that produced this bug. `CommsService.adaptersFor` constructs `PagerDutyCommsAdapter`/`OpsgenieCommsAdapter` unconditionally (not inside the `isRealEgress` branch); each adapter resolves its OWN write-enabled flag at send time. |
| M6 | Opsgenie echo-suppression suppressed the wrong webhook (a note-marker, when AddNote isn't even dispatched) | **Key suppression on actor attribution instead.** Every OG write Landfall performs sets `user: 'landfall-writeback'` in the request body (OG's acknowledge/close/notes endpoints accept a free-text `user` attribution field — it need not be a real OG user). OG's inbound webhook echoes it back verbatim (`username`/`alert.username`); the inbound handler treats a matching value as self-authored and produces no timeline event. |
| M7 | PD echo-suppression compared an email PD's webhook never carries, against a field type (email) PD's real `agent` never is (a user_reference, id+name) | **Resolve `writeAsEmail` to a real PD user id once, at write-enable time**, via the read-only `GET /users?query=<email>` endpoint (already-scoped read token). Store `writeAsUserId`. Extend `PdWebhookEvent`/`PdIncidentData` to carry `agent: {id, type}` (parsed from `event.agent`, which the existing parser drops). Compare **ids**, never emails. Scope note: with `create` dropped and PD's `PD_EVENT_TYPES` still `{triggered, escalated, resolved}` (ack/note produce no PD webhook event at all), the **only** self-authored echo PD can produce is `incident.resolved` — so this is the one case actually implemented. |

**Dropping "create" from v1** (operator-directed judgment call, applying this session's
established pattern of narrowing an over-scoped epic rather than force-fitting it): US1's scope
is now **acknowledge and resolve only**. Story #214's "create" sub-scope is a **documented
deferral**, tracked as a follow-up against epic #195 — not silently dropped. Rationale: M3 is a
real blocker (no `service_reference` is collected anywhere and none is derivable from an
escalation policy) and M2 is a real bug (opening a second room), and fixing both properly (a
config field for a default PD service, an atomic externalRef write against the room, an
idempotency key per S6) is materially more work than the ack/resolve slice that is this epic's
core value — PagerDuty-as-a-second-tab elimination — for a feature that already has 7 must-fixes.
Acknowledge/resolve do not need a service id and cannot create a duplicate room (they only ever
address an *existing*, already-linked PD incident).

Should-fix and nit resolutions (S1-S10, nits) are folded into the Requirements/Assumptions/Edge
Cases sections below rather than listed separately, to avoid the spec disagreeing with itself.

## Constitution Check — the suggest-only boundary, reasoned explicitly

Principle V (v2.0.0, "Human-in-the-Loop: Agents Suggest, Humans Apply") states that automation
"MUST NOT write to production or mutate tenant state, attended or not," and names exactly one
standing exception: "the comms gate — a stakeholder update drafted by an agent is sent only after
a human approves it."

This feature adds a second class of external write (PD/OG ack, resolve, note) that is not
literally "a stakeholder update," so the fit has to be argued:

1. **What Principle V's remediation clause guards against**: Landfall never becoming the actor of
   record for a change to the *customer's monitored infrastructure* — a class of action with real
   blast radius, where a human must execute the change in the system that owns it.
2. **Why ack/resolve/note on PD/OG is not that shape**: PagerDuty and Opsgenie are notification/
   paging tooling, not the customer's monitored infrastructure — the same category Landfall
   already writes to via the comms gate (Slack, Teams, Buzz). The write changes the *paging tool's
   bookkeeping* to match a decision a human already made in the room, with no undo-cost asymmetry
   (a human trivially un-acknowledges directly in PagerDuty). It mirrors a mechanism the product
   already fully accepts in the other direction (an Opsgenie webhook already appends a timeline
   event with no in-room approval at all, #1027/#1074/#1159/#1319) — this is that same mirror
   running the other way, and it is *more* gated, because every outbound write additionally
   requires an in-room human approval before it leaves Landfall.
3. **Why the comms gate, not a new mechanism**: a PD/OG "add note" call is structurally a message
   send; ack/resolve are state-transition calls but are drafted, approved, and sent through the
   identical gate and event family. **The one place this reasoning could be silently defeated —
   the standing-approval auto-send path — is explicitly, structurally excluded (M4).** Without
   that exclusion, this constitutional argument (built entirely on "every write requires an
   in-room human approval") would not hold; with it, it does.
4. **Where this reasoning is not free of doubt**: Principle V's text names its exception narrowly.
   Treating PD/OG ack/resolve/note as inside it is an extension by analogy, not a re-reading the
   text spells out. **Flagged for the mandatory senior design review, which has now run** (see
   above) — the review did not re-litigate this scope question (already resolved by the operator);
   it checked implementation-mechanical correctness, and M4's finding is exactly the kind of gap
   that would have quietly defeated point 3 above. The constitution-amendment question (naming
   this a second explicit Principle V exception) remains open and is still not blocking — the
   epic's human author already directed this mechanism reuse.

**Conclusion**: PD/OG ack/resolve/note writes are an extension of the existing comms
`draft → approve → send` gate. No remediation blast-radius/undo fields. A human's approval of the
specific drafted action — **never a standing/auto approval (M4)** — is the one and only gate.

## Clarifications

### Session 2026-09-11 (non-interactive, resolved from the codebase — see `research.md`)

- Q: What write API shape for PD and OG? → A: PagerDuty REST API v2 (`PUT /incidents/{id}` for
  ack/resolve, `POST /incidents/{id}/notes`), not Events API v2. Opsgenie REST API's alert-scoped
  `acknowledge`/`close`/`notes` endpoints.
- Q: What Landfall action triggers a write-back? → A: An explicit human action per linked
  incident/alert (a button, drafted → approved → sent), never an automatic mirror of every
  internal status change.
- Q: Does the existing stored credential already have write scope? → A: Unknowable up front;
  reuse the stored credential as-is behind a new, tenant-scoped, admin-only, audited, default-off
  write-enable flag per provider, **independent of the general real-egress flag (M5)**; fail
  closed with an actionable reconnect message on the first permission-denied write.
- Q (added in this revision): How does a write know which verb (ack/resolve/note) was approved,
  without extending the comms port? → A: Encode it in `channel` (M1) — no port change.
- Q (added): How does Landfall recognize its own writes on the inbound webhook path without a
  field neither provider's webhook actually carries? → A: Actor-attribution comparison — a real
  resolved PD user id (M7) and a self-controlled OG `user` attribution string (M6) — not a
  note-marker or an email comparison.

<details>
<summary>Full reasoning for each answer above</summary>

- **Write API shape**: PagerDuty REST API v2: `PUT /incidents/{id}` (ack/resolve via
  `{incident: {type: "incident_reference", status: "acknowledged" | "resolved"}}`, with a
  `From: <requester email>` header), `POST /incidents/{id}/notes` (room-link + status notes).
  Not the Events API v2 — that is the mechanism behind the *inbound* trigger path
  (`POST /triggers/pagerduty/:slug`) and is event-shaped, not incident-addressed. Opsgenie REST
  API: `POST /v2/alerts/{identifier}/acknowledge`, `POST /v2/alerts/{identifier}/close`,
  `POST /v2/alerts/{identifier}/notes` — each accepting an optional `user` string (a free-text
  requester attribution OG does **not** validate against a real account) which this feature uses
  for the self-authored-echo check (M6). OG's acknowledge/close/notes endpoints are
  **asynchronous**: they return `202 {requestId}`, with the actual outcome only checkable via a
  separate `GET` on that id (S4). Landfall records `requestId` on the `sent` timeline event and
  does **not** claim the write succeeded, only that OG accepted it — 401/403 (a credential lacking
  `Update Access`) *do* come back synchronously, so the fail-closed permission story still holds
  for auth failures specifically.
- **Write-back trigger**: An explicit human action per linked incident/alert, drafted then
  approved then sent through the comms gate — never automatic.
- **Credential reuse / re-auth**: No re-entry required. A tenant-scoped, admin-only, audited,
  default-off boolean per provider (`pagerduty-write`, `opsgenie-write`), stored the same way as
  `EGRESS_FLAG_ID`/`realEgressEnabled`, but **computed and checked entirely independently of
  `isRealEgress`/`realEgressEnabled`** (M5) — see FR-004/FR-005.

</details>

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Acknowledge or resolve the linked PagerDuty incident from the room (Priority: P1)

A responder working a PD-triggered incident wants PagerDuty itself to reflect the decision they
just made in the room, without a second tab. They click "Acknowledge in PagerDuty" (or "Resolve in
PagerDuty"); Landfall drafts the write, a human approves it, and it goes out.

**Why this priority**: The smallest, most self-contained slice that proves the write path end to
end and is the direct prerequisite for Story 2's notes. ("Create a new PD incident from the room"
is explicitly deferred — see "Dropping 'create' from v1" above.)

**Independent Test**: With PD writes enabled for a tenant and an incident linked to a real (or
mocked) PD incident, a room member can acknowledge or resolve the PD incident from the room; the
PD incident's own status changes; the timeline shows drafted → approved → sent with the
approver's identity.

**Acceptance Scenarios**:

1. **Given** a war room whose incident is linked to a PagerDuty incident, and PD writes are
   enabled for the org, **When** a member clicks "Acknowledge in PagerDuty," **Then** Landfall
   drafts a `pd-action` comms message addressed at `pagerduty:acknowledge:<pdIncidentId>`
   (unsent), visible to the room for approval.
2. **Given** a drafted acknowledge message, **When** a human with permission approves and sends it
   (a genuine per-message approval — **never** a standing/auto-approval, M4), **Then** Landfall
   calls PagerDuty's REST API to acknowledge the linked incident, and on success appends a
   `comms.message.sent` timeline event carrying the approver's identity and PD's response outcome.
3. **Given** PD write is NOT enabled for the org, **When** a member opens the incident's PD panel,
   **Then** no acknowledge/resolve action is offered, AND drafting one directly against the API is
   refused explicitly (`403`, never a `simulated: true`-looking success — S7) — see Edge Cases.
4. **Given** an incident with **no** linked PD incident, **When** a member wants to page from the
   room, **Then** there is no affordance to do so — creating a new PD incident from the room is
   explicitly out of scope for v1 (deferred, not silently missing).
5. **Given** a drafted-but-not-yet-approved `pd-action`, **When** the underlying PD incident
   changes state via PagerDuty itself before the Landfall draft is sent, **Then** sending still
   attempts the call and surfaces PD's own response (PD's ack/resolve calls are idempotent
   state-set operations, so a repeat acknowledge against an already-acknowledged incident succeeds
   harmlessly) rather than silently failing or double-recording.

---

### User Story 2 - Room link and approved status updates mirrored into PD incident notes (Priority: P2)

Anyone who lands in PagerDuty should find one link back to the room where the incident is actually
being worked, and should see the same stakeholder-approved status updates the room already sends
to Slack/Teams/Buzz.

**Why this priority**: Depends on Story 1's linked-incident plumbing and the write-enable flag.

**Independent Test**: Linking a room to a PD incident results in exactly one PD note carrying the
room URL, added once; a human who explicitly chooses to also send an existing stakeholder
status-update draft to the linked PD incident produces a second PD note with that update's text;
nothing sent by this feature ever triggers a second, duplicate note or timeline event when PD's
own webhook echoes the note or resolve back to Landfall.

**Acceptance Scenarios**:

1. **Given** a war room linked to a PD incident via the existing inbound trigger path (this
   feature does not change how the link itself is created — a human linking an *already-existing*
   PD incident to an *existing* room is out of scope for v1, see Assumptions), **When** the link is
   established, **Then** Landfall drafts a `pd-action` note (`pagerduty:note:<pdIncidentId>`)
   containing the room's URL; once a human approves and sends it, PagerDuty shows the note and the
   timeline shows it sent — **at most once** per room↔PD-incident link (re-triggering the link
   event does not duplicate the note; see FR-006 for the exact at-most-once mechanism, S5).
2. **Given** an approved, sent stakeholder status-update, **When** a human, while drafting it,
   explicitly also addresses a second copy at the linked PD incident's note channel (their own
   deliberate per-message decision — **not** an automatic side effect of the Slack send, and
   **never** eligible for the standing-approval auto-send path, M4/FR-007), **Then** that second
   message goes through its own draft → approve → send and the same text appears as a PD note.
3. **Given** PagerDuty delivers a webhook for a `resolved` event caused by Landfall's own write
   (the acting PD user id matches the tenant's resolved `writeAsUserId`, M7), **When** Landfall's
   inbound PD webhook handler processes it, **Then** it is recognized as self-authored and produces
   **no** new timeline event.

---

### User Story 3 - Opsgenie acknowledge/close parity, sunset-aware (Priority: P3)

A team still on Opsgenie during the platform's EOL migration window (through 2027-04-05) gets the
same two capabilities PD gets — ack/close the linked alert, and a room-link note.

**Why this priority**: Deliberately smallest and last; hard expiry, serves migrating teams only.

**Independent Test**: With OG write enabled and an incident linked to a real (or mocked) OG alert,
a room member can acknowledge or close the OG alert from the room and add the room-link note; the
OG alert's own state changes; the write path is isolated enough to delete cleanly at EOL.

**Acceptance Scenarios**:

1. **Given** a war room linked to an Opsgenie alert, and OG writes are enabled, **When** a member
   clicks "Acknowledge in Opsgenie" (or "Close"), **Then** the same draft → approve → send gate
   produces the OG API call (`202 {requestId}` — accepted, not yet confirmed, S4), and the
   timeline records it with approval provenance, mirroring Story 1.
2. **Given** a war room linked to an OG alert with no room-link note yet, **When** the link is
   established, **Then** the same at-most-once room-link note behavior from Story 2 applies to
   `POST /v2/alerts/{id}/notes`.
3. **Given** an OG webhook whose `username`/`alert.username` equals the fixed `landfall-writeback`
   attribution string every OG write Landfall performs sets (M6), **When** it is processed by the
   existing inbound OG handler, **Then** it is recognized as self-authored and produces no
   duplicate timeline event.
4. **Given** the code implementing this story, **When** the 2027-04-05 EOL is reached, **Then**
   the write path is isolated enough — by module/file boundary — to be deleted in one
   self-contained change.

### Edge Cases

- What happens when a room is linked to a PD/OG incident/alert but the tenant has never enabled
  the write flag for that provider? → All write affordances are hidden in the UI; **drafting**
  is refused outright (`403 {error:'paging-writes-not-enabled', provider}` — S7, the spec's
  stricter reading over the earlier "simulate" draft: a customer who has not opted in must never
  see a response shaped like a success). If an already-approved draft somehow reaches `send` after
  writes were disabled in between (an admin flipped the flag mid-incident), the adapter itself
  performs the same explicit check and returns a `failed` outcome with the same reason — never a
  silent `simulated: true` (S7's resolution: reject explicitly in both places, never fall through
  to `SimulationCommsAdapter`, because `PagerDutyCommsAdapter`/`OpsgenieCommsAdapter` are
  registered unconditionally, M5, and therefore always the ones that answer a `pagerduty:`/
  `opsgenie:` channel).
- What happens when the stored credential lacks write permission? → The real API call fails closed
  with the provider's permission-denied response surfaced verbatim on the failed-send timeline
  event and an actionable reconnect message; the write-enabled flag is **not** silently flipped
  off (spec and contract now agree — S8: a flag flip mid-incident-response as a side effect of one
  failed write would be a surprising, dangerous UX change nobody asked for). The integrations panel
  separately shows "needs reconnection for writes" computed from the most recent failed-with-
  permission-error write (read from the audit trail), without touching the flag itself.
- What happens when two room members approve conflicting actions concurrently? → The existing
  comms version-binding (`canSend`) already prevents sending a stale/superseded draft.
- What happens when the incident has no linked PD/OG incident/alert at all? → Rejected before
  drafting — with "create" dropped, this is now the **only** way to reach this edge case (no
  create-flow exception).
- What happens when a PD/OG write is rate-limited or the incident was deleted/merged server-side
  between draft and send? → Surfaced as a failed send, not retried automatically.
- What happens at Opsgenie's 2027-04-05 EOL if a tenant still has OG writes enabled? → Out of
  scope for this feature to auto-disable; tracked as a follow-up.
- What happens when an org has 2+ PagerDuty (or Opsgenie) connections? → **Refused explicitly at
  enable time** (S1): `POST .../pagerduty/write-enable` returns `400` when more than one PD
  connection is configured for the tenant ("paging writes are single-connection-only in v1").
  Multi-connection paging writes are a follow-up, not silently mis-attributed to the wrong
  credential.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow a human in a war room to draft an acknowledge or resolve action
  against the room's linked PagerDuty incident, through the existing comms `draft` step
  (`kind: 'pd-action'`, `channel: 'pagerduty:acknowledge:<id>' | 'pagerduty:resolve:<id>'`), never
  automatically. Drafting a "create" action is out of scope for v1 (deferred).
- **FR-002**: System MUST require an explicit, **per-message, non-standing** human approval
  (existing `approve` step, version-bound) before any PD or OG write leaves Landfall.
  `CommsService.approve()` MUST refuse (not silently downgrade) any call flagged
  `viaStandingApproval` whose message channel addresses `pagerduty:`/`opsgenie:` (M4). An agent's
  session (no `req.user`) MUST NOT be able to approve one.
- **FR-003**: System MUST perform the actual PagerDuty/Opsgenie write only at the existing comms
  `send` step, via a new `PagerDutyCommsAdapter`/`OpsgenieCommsAdapter` selected by `channel`
  prefix exactly as `SlackCommsAdapter`/`BuzzCommsAdapter` are today, with the specific verb
  (acknowledge/resolve/close/note) decoded from the channel string itself (M1) — no `action` field
  is added to `OutboundEnvelope`, `DraftBody`, or `versionOf`/`reduceMessage`.
- **FR-004**: System MUST gate PD/OG writes behind a new, tenant-scoped, admin-only, audited,
  **default-off** capability flag per provider (`pagerduty-write`, `opsgenie-write`), computed and
  checked **entirely independently of `isRealEgress`/`realEgressEnabled`** (M5) — an org with a
  paging provider configured and no chat provider configured MUST be able to reach a real (non-
  simulated) write once it enables the flag. `PagerDutyCommsAdapter`/`OpsgenieCommsAdapter` MUST be
  constructed and registered in `CommsService.adaptersFor` unconditionally (not behind the
  `isRealEgress` check), each resolving its own write-enabled flag internally.
- **FR-005**: System MUST NOT require re-entry of PD/OG credentials to enable writes — the
  already-stored token/key is reused. PagerDuty additionally requires resolving the operator-
  supplied `writeAsEmail` to a real PD user id (`writeAsUserId`) via the read-only
  `GET /users?query=<email>` endpoint **at enable time**, storing the id (M7) — enabling MUST fail
  (`400`) if no PD user matches that email, rather than deferring all validation to the first write.
  If the stored credential itself lacks write permission, the first real write attempt MUST fail
  closed with the provider's own permission error surfaced, and MUST NOT be retried automatically
  or flip the write-enabled flag (S8).
- **FR-006**: System MUST add exactly one room-link note to the linked PD incident / OG alert, at
  most once per room↔incident (or room↔alert) link. The at-most-once check MUST join the
  `drafted` event carrying an explicit `roomLinkNote: true` marker to a corresponding `sent` event
  by `messageId` (S5) — never a marker that would need to survive onto the `sent` payload, which
  `sentEvent()` does not carry forward.
- **FR-007**: A human MAY explicitly address a second copy of an approved, sent stakeholder
  status-update (the existing `status-update`/`milestone` kinds) at the linked PD incident's / OG
  alert's note channel, as their own deliberate per-message drafting decision. This message goes
  through its own full draft → approve → send cycle and MUST NEVER be eligible for the standing-
  approval auto-send path (M4) — "reusing the feature-028 channel-mirror allow-list discipline"
  means reusing the *concept* of an allow-listed set of mirror-eligible message kinds
  (`status-update`/`milestone`), not literally routing through `ChannelMirrorService`'s
  auto-approve mechanism, which structurally cannot apply here.
- **FR-008**: System MUST recognize a PD/OG inbound webhook event caused by this feature's own
  write and MUST NOT produce a duplicate or new timeline event from it, via actor-attribution
  comparison (M6/M7) — never a note-marker (rejected, M6) and never an email comparison against a
  field PD's webhook never carries (rejected, M7).
- **FR-009**: Every PD/OG write MUST append its own timeline event carrying: the drafting actor,
  the approving actor, the approval version, and the provider's own outcome — for Opsgenie
  (async, `202 {requestId}`), this MUST be recorded as "accepted" (the `requestId`), never
  represented as a confirmed success (S4).
- **FR-010**: System MUST scope the Opsgenie write path (adapter methods, comms adapter,
  controller surface, config-schema fields) to be removable as one self-contained change ahead of
  the 2027-04-05 Opsgenie EOL, without touching the PagerDuty write path's code.
- **FR-011**: System MUST NOT offer or perform any write that Principle V still forbids — no
  remediation action is introduced. Its writes are limited to PD incident / OG alert acknowledge,
  resolve/close, and note.
- **FR-012**: The docs site MUST document the new write capability under the existing PagerDuty and
  Opsgenie setup guides, with the connection flow's new "enable writes" step captured in annotated
  screenshots.
- **FR-013**: The investigator agent's existing dynamic discovery surface MUST continue to
  describe PD/OG as read-capable exactly as today; this feature's writes are human-triggered room
  actions, not a new agent tool.
- **FR-014**: The docs site's single "Integrations Architecture" page MUST be updated to describe
  the new write direction for PD/OG rather than forking a parallel architecture description.
- **FR-015**: A war-room **member** (not only an admin) MUST be able to read whether PD/OG writes
  are enabled for their org, so the UI can decide whether to render the action buttons at all (S2)
  — via a method-level `'member'` permission override on the otherwise admin-gated integrations
  controller, the same pattern `escalation-config.controller.ts` already uses. The admin-only
  toggle route itself remains admin-only.
- **FR-016**: System MUST refuse to enable paging writes for a provider when the tenant has more
  than one connection configured for it (`400` — S1); multi-connection paging writes are an
  explicit v1 non-goal, not an accidental gap.

### Key Entities *(include if feature involves data)*

- **Paging write-enable flag**: a per-tenant, per-provider (`pagerduty` | `opsgenie`), admin-only,
  audited boolean, default off, computed **independently** of `realEgressEnabled` (M5). For
  PagerDuty it also carries `writeAsEmail` and the resolved `writeAsUserId` (M7).
- **`pd-action` / `og-action` comms message**: a new `kind` value in the existing comms message
  family. The verb (acknowledge/resolve/close/note) lives entirely in `channel`
  (`pagerduty:<verb>:<id>` / `opsgenie:<verb>:<id>`, M1) — there is no separate `action` field.
  Goes through the identical drafted → approved → sent → failed lifecycle every other comms `kind`
  already has, with the M4 standing-approval refusal as the one new gate behavior.
- **Room↔PD-incident / Room↔OG-alert link**: read-only reuse of the existing linkage (the
  `incident.triggered` event's `externalRef` for PD, `OpsgenieAlertLink` for OG) — this feature
  adds a **reverse** lookup (incident id → external id) alongside the existing forward one, and
  does not change how the link itself is created. A human manually linking an *already-existing*
  PD/OG incident to an *existing* room (rather than the room being opened by the incident's own
  webhook) is out of scope for v1 (S10) — narrowing US2 AC1 accordingly.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A responder can acknowledge or resolve the paging-tool incident tied to their room,
  from inside the room, in under 30 seconds from decision to the paging tool reflecting it.
- **SC-002**: 100% of PD/OG writes performed by Landfall carry a recorded human approval on the
  incident timeline, with zero writes ever observed to originate from an unapproved, autonomous,
  or standing-approval path (M4).
- **SC-003**: Zero duplicate room-link notes AND zero duplicate incidents (M2's actual failure
  mode, corrected from measuring only timeline-entry duplication) are produced across 100
  consecutive room↔incident/alert link events and their corresponding provider webhook echoes, in
  the deterministic regression scenario built for this feature.
- **SC-004**: An organization that has not opted into paging writes sees zero behavior change from
  today.
- **SC-005**: When a stored credential lacks write permission, the responsible admin sees an
  actionable reconnect message within one write attempt.
- **SC-006** (new): An organization with a paging provider configured and **no** chat provider
  configured, that enables paging writes, gets a real (non-simulated) write on the first attempt
  (M5's regression test).

## Assumptions

- The existing per-tenant PD REST API token and OG GenieKey are the same credentials reused for
  writes.
- PagerDuty's REST API v2 (not Events API v2) is the correct write surface. **Not validated against
  a live PD sandbox call** — implementation must re-verify request/response shapes against
  PagerDuty's current documentation (carried over from the original spec; this remains open).
- Opsgenie's alert-scoped `acknowledge`/`close`/`notes` endpoints are the correct write surface.
  Opsgenie also exposes a separate `/v1/incidents` API family, not used here — the alert-scoped v2
  surface is correct since `OpsgenieAlertLink` indexes alert ids (nit fix: an earlier draft implied
  no second write API family exists at all; one does, it's just not the relevant one).
- "The room" performing a write means any member with the existing `member`-level room permission.
- Landfall Edge / external coding agents are not given a new tool to trigger PD/OG writes.
- A human manually linking an existing PD/OG incident to an existing room (as opposed to the room
  being opened by that incident's own inbound webhook) is out of scope for v1 (S10) — the "Key
  Entities" section's "this feature does not change how the link is created" and US2 AC1 now agree.
- Multi-connection PD/OG orgs cannot enable paging writes in v1 (S1, FR-016) — a documented,
  explicit refusal, not silent misbehavior.
- "Create" a new PD incident from the room is deferred out of v1 (M2/M3) — tracked as a follow-up
  against epic #195, not silently dropped (`tasks.md` records it as such).
