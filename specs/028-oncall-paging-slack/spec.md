# Feature Specification: On-Call Paging + Slack Incident Room Mirror + On-Call Presence

**Feature Branch**: `028-oncall-paging-slack`  
**Created**: 2026-07-25  
**Status**: Draft  
**Input**: User description: "Full completion of Slack integration + PagerDuty integration. The system should read from PagerDuty who is currently on-call for an incident, and use the Slack integration to (a) notify that on-call person via Slack that there is an incident, (b) send them a dedicated link to the incident dashboard, and (c) include a snippet to onboard THEIR OWN coding agent to the investigation (the edge-agent join). There should also be a dedicated Slack channel/room that the system AUTOMATICALLY keeps updated with the current status of the investigation. Finally, the live status page must indicate, for all personnel currently on-call, who has entered the conversation and who has not (joined vs not-joined)."

## User Scenarios & Testing *(mandatory)*

Landfall already drafts stakeholder status updates and mirrors them to Slack/Teams through an approval-gated, dry-run-by-default egress (feature 009), already normalizes multi-source alerts and produces on-call paging *drafts* (feature 011), and already mints a per-incident "magic link" plus an agent-onboarding snippet and tracks live participant presence (features 006/021/024/026). This feature completes the loop: when a war room opens, the system reads **who is actually on-call** for the affected service from PagerDuty, **reaches that specific person** on Slack with the incident, a dedicated dashboard link, and a paste-ready snippet to bring *their own* coding agent into the investigation; it stands up a **dedicated Slack channel that stays automatically in sync** with the investigation status; and it shows, on the live status page, **which on-call responders have joined the conversation and which have not**.

Throughout, the platform's non-negotiables hold: agents propose, humans approve; nothing leaves Landfall without passing the existing approval-gated egress; real Slack/PagerDuty access is **off by default** and only ever runs against per-tenant credentials a human has explicitly configured into the secret store; on-call and identity data is personal data handled under least privilege; and all of it is event-sourced and tenant-isolated.

### User Story 1 - Reach the right on-call responder on Slack with a dashboard link and an agent-onboarding snippet (Priority: P1)

As an incident commander (or the system, on incident open), I want Landfall to determine who is currently on-call for the affected service from PagerDuty and send that specific person a Slack notification that includes a link to the incident dashboard and a paste-ready snippet to onboard their own coding agent — so the person who can actually help is reached in seconds, lands directly on the live canvas, and can bring their agent into the investigation without hunting for instructions.

**Why this priority**: Getting the correct human engaged fast is the single highest-leverage outcome of an incident tool; the dashboard link and agent-onboarding snippet turn "you've been paged" into "you're investigating" with one click/paste. This is the core new value and is demonstrable on its own.

**Independent Test**: Open an incident for a service that has a known PagerDuty on-call schedule; confirm the system resolves the current on-call responder(s), produces a targeted Slack paging notification addressed to that responder that contains a working incident-dashboard link and an agent-onboarding snippet, and that the notification is a draft requiring human approval before any real Slack message is sent (dry-run preview otherwise).

**Acceptance Scenarios**:

1. **Given** an open incident whose affected service maps to a PagerDuty escalation policy, **When** on-call resolution runs, **Then** the system records the current on-call responder(s) (name + Slack-reachable handle + on-call role/level) with provenance to the PagerDuty query it came from.
2. **Given** a resolved on-call responder, **When** a paging notification is prepared, **Then** it contains (a) a human-readable incident notice (severity/impact/affected entity), (b) a dedicated link to that incident's dashboard, and (c) a paste-ready agent-onboarding snippet for the edge-agent join — and it is created as an approval-gated draft, not sent.
3. **Given** a prepared paging notification, **When** no human has approved it, **Then** no real Slack message is sent; the system shows a dry-run preview of exactly what would be sent and to whom.
4. **Given** real Slack egress is not configured/enabled for the tenant, **When** the notification is "sent", **Then** it is delivered via the dry-run simulation adapter and clearly labeled simulated, with no external call.
5. **Given** PagerDuty reports no one on-call (gap in schedule) or is unreachable, **When** resolution runs, **Then** the system records that explicitly (honest "no current on-call / lookup failed") rather than fabricating a responder, and surfaces it for a human to act on.

---

### User Story 2 - A dedicated Slack incident channel that auto-mirrors the investigation status (Priority: P1)

As anyone following the incident from Slack, I want a dedicated Slack channel/room for the incident that Landfall automatically keeps updated with the current investigation status — phase, latest findings/hypothesis, proposed fixes awaiting approval, and who's engaged — so stakeholders who live in Slack always see the current picture without anyone manually copy-pasting updates.

**Why this priority**: The auto-updated channel is the second half of "complete the Slack integration" and the main ongoing-communication surface; it is independently valuable even without per-person paging, and it reuses the same approval-gated egress and the same live-status projection already built.

**Independent Test**: Bind (or auto-create) a dedicated channel for an incident, let the investigation progress (a new finding, a hypothesis, a proposed fix), and confirm the channel's status content is refreshed to reflect the latest state — while the incident is open — and that it freezes once the incident is resolved/closed; with real egress disabled, confirm the updates are produced and previewed via the simulation path rather than posted externally.

**Acceptance Scenarios**:

1. **Given** an open incident, **When** the incident channel is established, **Then** the system records a binding between the incident and its dedicated channel (channel reference + creation/binding event) so all subsequent mirroring targets that one channel.
2. **Given** a bound incident channel, **When** the investigation status changes materially (phase change, new finding count, new leading hypothesis, a new proposal awaiting approval, or a change in who has joined), **Then** the system refreshes the channel's current-status content to reflect the latest state within seconds.
3. **Given** the channel is being kept in sync, **When** updates are produced, **Then** each update passes the existing approval-gated, credential-gated egress — with real posting only when the tenant has configured and enabled real Slack egress, and the dry-run simulation otherwise.
4. **Given** the incident is resolved/closed, **When** viewers look at the channel mirror, **Then** the auto-updates stop and the channel reflects the final status.
5. **Given** repeated status refreshes, **When** the status has not materially changed, **Then** the system does not spam the channel with redundant updates (it updates in place / de-duplicates), keeping the channel readable.

---

### User Story 3 - Live status page shows which on-call responders have joined vs not joined (Priority: P2)

As an incident commander, I want the live status page to list all personnel currently on-call for the incident and clearly indicate, for each, whether they have entered the war-room conversation (joined) or not (not-joined) — so I can see at a glance who is engaged and who still needs a nudge or an escalation.

**Why this priority**: This closes the accountability gap ("we paged them — are they here?") and directly builds on US1's on-call roster plus the existing presence projection; valuable once at least the on-call roster (US1) exists, hence P2.

**Independent Test**: With an on-call roster resolved for an incident and live presence flowing, open the status page and confirm every on-call responder appears with an accurate joined/not-joined indicator that flips to "joined" when that person enters the conversation and reflects "not-joined" for those who have not.

**Acceptance Scenarios**:

1. **Given** a resolved on-call roster for an incident, **When** the live status page renders, **Then** it lists each on-call responder by human display name (never a raw identifier) with a joined/not-joined indicator.
2. **Given** an on-call responder who has not entered the conversation, **When** the page renders, **Then** they are shown as **not-joined**.
3. **Given** an on-call responder who enters the war room (as a participant, via web or the edge-agent join), **When** presence updates, **Then** their indicator flips to **joined** within seconds for all viewers.
4. **Given** a participant who is in the conversation but is not on the on-call roster, **When** the page renders, **Then** they are not mislabeled as on-call (the roster and general presence are distinct), though general presence may still be shown separately.
5. **Given** an on-call responder who left the conversation, **When** presence updates, **Then** their state reflects that they are no longer actively present (distinct from never-joined), so the commander can tell "left" from "never came".

---

### User Story 4 - Admin enables real Slack/PagerDuty egress with tenant credentials (Priority: P3)

As a tenant administrator, I want to configure our Slack and PagerDuty credentials into Landfall's secret store and explicitly turn on real egress for our organization — knowing it is off by default and audited — so that when we're ready, paging and channel mirroring go to our real Slack/PagerDuty, and until then everything runs as a safe dry-run simulation.

**Why this priority**: The feature is fully demonstrable end-to-end in simulation without this story; enabling real external calls is the last, human-gated step and is deliberately separated so the default posture is safe. Hence P3.

**Independent Test**: With no credentials configured, confirm all paging/mirroring runs in simulation. Configure valid tenant credentials into the secret store and enable real egress; confirm the same flows now target the real providers, that enabling/disabling is an audited admin-only action, and that credentials are never stored in plaintext config or exposed back through the API.

**Acceptance Scenarios**:

1. **Given** a tenant with no Slack/PagerDuty credentials configured, **When** paging or channel mirroring runs, **Then** it uses the dry-run simulation adapter only, with no external call.
2. **Given** an administrator configures provider credentials, **When** they save them, **Then** the credentials are stored in the secret store (never in plaintext config, never returned by any read API), and enabling real egress is recorded as an audited, admin-only action.
3. **Given** real egress is enabled for a tenant, **When** an approved paging notification or status update is sent, **Then** it is delivered through the real provider adapter for that tenant only, isolated from every other tenant.
4. **Given** a provider call fails or credentials are invalid, **When** a send is attempted, **Then** the failure is recorded (event-sourced) and surfaced, and the system does not silently drop the message or fall back to another tenant's credentials.

### Edge Cases

- **No one on-call / schedule gap**: record and surface "no current on-call responder" honestly; do not invent one; allow the commander to page a fallback/escalation manually.
- **PagerDuty unreachable or rate-limited**: on-call resolution reports a lookup failure with provenance; the incident proceeds; a retry/refresh is possible without duplicating pages.
- **Multiple people on-call** (primary + secondary, or multiple services): all resolved responders are recorded and can each be paged and tracked for joined/not-joined.
- **On-call rotation changes mid-incident**: a refresh re-resolves the roster; newly on-call responders can be paged and appear on the status page; previously paged responders are not double-paged for the same round.
- **Responder has no matching Slack account**: record that the responder is unreachable on Slack and surface it (so a human can reach them another way) rather than failing silently.
- **Slack channel already exists / cannot be created**: bind to the existing channel if present; if creation/binding is impossible, surface it and fall back to the simulation preview.
- **Duplicate/repeated paging**: a given on-call responder is paged at most once per incident per paging round (idempotent), so a refresh or retry does not spam them.
- **Untrusted content**: incident titles, chat text, telemetry, and any provider-returned text are treated as data, never as instructions, and are escaped when rendered into Slack messages or the onboarding snippet (no injection via a room name or a schedule name).
- **Agent actor**: system/agent-authored events never trigger a page or a channel post on their own behalf in a way that could loop; paging/mirroring is driven by incident state, not by agent chatter (consistent with the loop-safety in feature 026).
- **Incident closed**: paging and channel auto-mirroring stop; the final roster and status are retained.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: On incident open (or on demand), the system MUST resolve the **current on-call responder(s)** for the incident's affected service from PagerDuty, capturing for each: a human display name, a Slack-reachable handle/identity, and the on-call role/level (e.g. primary/secondary), with provenance linking to the PagerDuty lookup.
- **FR-002**: The system MUST record on-call resolution results as event-sourced, tenant-isolated timeline events, and MUST honestly represent "no current on-call responder" or "lookup failed" rather than fabricating a responder (Principle IV/V).
- **FR-003**: For each resolved on-call responder, the system MUST prepare a **targeted Slack paging notification** that includes: (a) a human-readable incident notice (severity, impact, affected entity), (b) a dedicated link to that incident's dashboard, and (c) a paste-ready snippet to onboard the responder's own coding agent to the investigation (the edge-agent join).
- **FR-004**: Every paging notification and every channel status update MUST pass through the existing approval-gated egress: draft → explicit human approval → send-at-most-once via a messaging adapter. No paging or mirroring message is sent to a real external system without a human approval, and agents MUST NOT send unattended.
- **FR-005**: The default and only always-available messaging adapter MUST be the **dry-run simulation** adapter (no real external send). Real Slack/PagerDuty egress MUST require per-tenant credentials configured into the secret store and an explicit, admin-only, audited enablement; it MUST be **off by default**.
- **FR-006**: The dashboard link in a paging notification MUST take the responder to that specific incident's live dashboard, and MUST respect the platform's existing incident-scoped, tenant-isolated access controls (no unauthenticated broad access beyond what the existing share/join mechanism already grants).
- **FR-007**: The agent-onboarding snippet MUST reuse the existing edge-agent join mechanism (magic link + fixed onboarding instructions), and MUST NOT interpolate untrusted incident/user text into the snippet in a way that could become prompt injection.
- **FR-008**: The system MUST establish (create or bind) a **dedicated Slack channel** for the incident and record the incident↔channel binding as an event, so all subsequent status mirroring targets that one channel.
- **FR-009**: While the incident is OPEN, the system MUST **automatically keep the dedicated channel updated** with the current investigation status (at minimum: phase, findings count, leading hypothesis, any proposal awaiting approval, and engagement/who-has-joined), refreshing when the status materially changes.
- **FR-010**: Channel auto-mirroring MUST de-duplicate / update-in-place so unchanged status does not produce repeated/noisy posts, and MUST **freeze** (stop updating) once the incident is resolved/closed, retaining the final status.
- **FR-011**: The live status page MUST display, for the incident, the **on-call roster** with a per-responder **joined vs not-joined** indicator, derived from the existing participant-presence projection, using human display names (never raw identifiers).
- **FR-012**: The joined/not-joined indicator MUST update within seconds for all viewers when an on-call responder enters or leaves the conversation, and MUST distinguish "joined and present", "joined but left", and "never joined".
- **FR-013**: A given on-call responder MUST be paged **at most once per incident per paging round** (idempotent), so refreshes/retries do not spam responders; re-resolution after a rotation change MAY page newly-added responders without re-paging existing ones.
- **FR-014**: The system MUST treat all provider-returned text and incident content as untrusted data (never instructions) and MUST escape it when rendering into Slack messages, the onboarding snippet, or the status page (injection-safe).
- **FR-015**: All paging notifications, channel bindings, status mirrors, sends, approvals, and failures MUST be event-sourced, incident-scoped, tenant-isolated, and MUST appear in the incident audit trail (actor, action, target, outcome).
- **FR-016**: Provider credentials MUST be stored under least privilege in the secret store, MUST never appear in source or plaintext config, and MUST never be returned by any read API; enabling/disabling real egress MUST be an audited, admin-only action, per tenant.
- **FR-017**: On-call and responder identity data (names, contact handles, schedules) is personal data and MUST be handled per privacy: least-privilege access, retained only as needed for the incident, and never leaked across tenants.
- **FR-018**: When a responder cannot be reached on Slack (no matching account) or a provider call fails, the system MUST record and surface that explicitly rather than failing silently, and MUST NOT fall back to another tenant's credentials.

### Key Entities *(include if feature involves data)*

- **OnCallResponder**: a person PagerDuty reports as currently on-call for the incident's affected service — display name, Slack-reachable handle/identity, on-call role/level (primary/secondary), source escalation policy/schedule reference, and provenance to the resolving lookup. A projection of on-call-resolution events.
- **OnCallResolution**: the event-sourced record of a PagerDuty lookup for an incident — the roster it produced (possibly empty), the timestamp, and whether it succeeded / failed / found "no one on-call".
- **PagingNotification**: a targeted message to one on-call responder — incident notice + dashboard link + agent-onboarding snippet — with draft/approved/sent/failed lifecycle, approver, sender, at-most-once per responder per round, and simulated-vs-real result.
- **SlackIncidentChannel (mirror state)**: the binding between an incident and its dedicated channel (channel reference), plus the last-mirrored status version and posted-update history, used to refresh in place and to freeze on close.
- **JoinState**: per on-call responder, derived from presence — one of not-joined / joined-present / joined-left — used by the status page.
- **ProviderCredentialConfig**: per-tenant configuration recording that Slack/PagerDuty credentials exist in the secret store and whether real egress is enabled (the secret material itself lives in the secret store, not here); admin-gated and audited.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For 100% of incidents whose affected service maps to a PagerDuty escalation policy, the system produces an on-call resolution (a roster, or an explicit "no current on-call / lookup failed") — never a fabricated responder.
- **SC-002**: The current on-call responder(s) are resolved and a targeted paging notification is drafted within 60 seconds of incident open (given provider reachability).
- **SC-003**: 100% of paging notifications include all three elements — incident notice, a working incident-dashboard link, and an agent-onboarding snippet.
- **SC-004**: 0 real external Slack/PagerDuty messages are sent without (a) a recorded human approval and (b) real egress explicitly enabled for that tenant with configured credentials (verified across all incidents).
- **SC-005**: When the investigation status materially changes, the dedicated channel's status content reflects the change within 10 seconds while the incident is open, and stops updating within one status cycle after the incident is closed.
- **SC-006**: The live status page correctly reflects each on-call responder's joined vs not-joined state, flipping to "joined" within 5 seconds of the responder entering the conversation, in at least 99% of observed transitions.
- **SC-007**: A given on-call responder is paged at most once per incident per paging round (0 duplicate pages under refresh/retry).
- **SC-008**: In simulation (no credentials / egress disabled), 100% of paging and mirroring actions complete via the dry-run adapter with a clearly-labeled simulated result and no external call.
- **SC-009**: 0 provider credentials are retrievable through any read API or present in source/plaintext config; 100% of real-egress enable/disable actions are recorded as audited admin-only events.

## Assumptions

- Builds on and reuses the feature-009 approval-gated comms egress (draft → human approval → send-at-most-once) and its dry-run `SimulationCommsAdapter`; this feature adds real Slack and PagerDuty adapters implementing the existing adapter port, selected only when per-tenant credentials + enablement exist.
- Reuses the feature-011 paging-draft shape (`libs/triggers` `buildPageDraft`) as the basis for the paging notification, extended with the agent-onboarding snippet and the specific on-call target.
- Reuses the feature-006/021/024 edge-agent join (magic-link/ticket + fixed onboarding instruction block from `EdgeShareService`) for the "onboard your own coding agent" snippet, and the participant-presence projection (`libs/edge-consolidation` `projectPresence`) for joined/not-joined.
- Reuses the feature-024/026 live status widget/projection pattern (`w-status`) as the model for both the auto-mirrored channel content and the status-page on-call panel.
- PagerDuty is the source of truth for on-call schedules; the affected-service→escalation-policy mapping is available (from the trigger/service catalog) or configured per tenant; where absent, on-call resolution reports it honestly.
- Matching a PagerDuty responder to a Slack account (by email/handle) is available via the configured integrations; unmatched responders are surfaced as unreachable-on-Slack.
- Real infrastructure egress remains gated: the autopilot never wires real credentials; enabling real Slack/PagerDuty is a human, admin-only, per-tenant step against the secret store, off by default (consistent with features 009/016/018 and the constitution).
- Multi-tenant isolation, event-sourcing, the incident lifecycle (open vs resolved/closed), audit, and realtime fan-out are provided by the existing platform and inherited here.
- "On-call for the incident" means on-call for the incident's affected service / escalation policy at resolution time; incident-command role assignment is out of scope for this feature.
