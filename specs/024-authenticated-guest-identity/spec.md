# Feature Specification: Authenticated + Guest Access, Human Identity, and Live-Build War Room UI

**Feature Branch**: `024-authenticated-guest-identity`
**Created**: 2026-07-25
**Status**: Draft
**Input**: User description: "Add native OAuth to the MCP/CLI and other communications; if a user is already authenticated they are accepted into the room, otherwise an org admin can enable a global 'guest join' setting that lets guests in (off = authenticated only). Never show a participant as a hash — only initials + a name; guests (and agents) must be asked for a name. The chat box must be collapsible and draggable, and each widget an agent creates must show it being built (narration in chat + a skeleton) before it renders."

## Context & Background

Landfall war rooms already let teammates and their coding agents join a live incident through the **`landfall` MCP bridge** and a single-use, incident-scoped **share link** (features 012/021/022). Today, joining requires that share link even for people who are already signed-in Landfall members, participants are attributed by their raw actor UUID (e.g. `019f954c-5e4f-7262-ba48-91a1a7e8386d`) in presence, chat, and the postmortem, the chat panel is fixed in place, and agent-built canvas widgets appear only once fully rendered — the moment of "the agent is building this" is invisible.

This feature closes those gaps while preserving every existing guardrail (propose-only remediations, data-only edge widgets, incident-scoped access, injection-safe pasted instructions, tenant isolation).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Authenticated member joins without a share link (Priority: P1)

A signed-in Landfall member (or their local coding agent) joins a war room in their organization directly, without anyone minting or pasting a share link. If they have already authenticated once, subsequent joins are automatic; if not, they authenticate through the organization's normal sign-in and are then admitted.

**Why this priority**: This is the core of the request — "if the user is already authenticated it should be accepted to the room." It removes the friction of share links for the common case (org members) and establishes the authentication that every other access rule builds on.

**Independent Test**: With guest-join OFF, an authenticated member points their agent/CLI at a war room and is admitted with no share link; a first-time user is sent through sign-in once, and thereafter is admitted automatically until their access expires.

**Acceptance Scenarios**:

1. **Given** a member who has never authenticated on this machine, **When** their agent/CLI attempts to join a war room in their org, **Then** they are guided through the organization's sign-in in a browser, and on success are admitted to the room as a named participant.
2. **Given** a member who authenticated earlier and whose access is still valid, **When** they attempt to join, **Then** they are admitted automatically with no further prompts.
3. **Given** a member whose cached access has expired or been revoked, **When** they attempt to join, **Then** they are re-authenticated before admission (no stale-token access).
4. **Given** the same authenticated identity, **When** it is used across the chat/API, the realtime feed, and the agent tools, **Then** all three accept it uniformly — there is no surface where the authenticated member is refused or downgraded.
5. **Given** an incident share link, **When** it is used, **Then** it still works as an incident-scoped fallback (a member without pre-existing access, or an invited outsider, can still be let in per the guest rules below).

---

### User Story 2 - No hashes anywhere: initials + a real name for every participant (Priority: P1)

Everyone in a war room — authenticated members, guests, and agents — is shown by a human-readable name and an initials avatar, never a raw identifier. Any participant that does not have a resolvable name is asked for one before being admitted; they can never appear as a hash.

**Why this priority**: A hard, explicit requirement ("I don't want to allow any users to be shown with a hash… only user initials"). It is pervasive (presence, chat, summaries, sub-investigation tiles, status page, postmortem) and independently valuable regardless of the auth changes.

**Independent Test**: Across every participant-facing surface, confirm no raw UUID/hash is ever displayed; each participant shows initials + a name. Attempt to join without a resolvable name and confirm a name is requested first.

**Acceptance Scenarios**:

1. **Given** an authenticated member with a profile name, **When** they appear anywhere in the room, **Then** their name and initials are shown (name taken from their profile) and their UUID is never displayed.
2. **Given** a guest attempting to join, **When** they have not provided a name, **Then** they are prompted for a display name before they are admitted, and cannot enter nameless.
3. **Given** an agent joining, **When** it connects, **Then** it must carry a name/label (provided at join or requested), and is shown by that label + initials.
4. **Given** any participant, **When** their contributions appear in chat/timeline, the "who's doing what" summary, a sub-investigation tile, the status page, or the postmortem, **Then** they are attributed by name + initials — never by a raw identifier.
5. **Given** a name cannot be resolved for a would-be participant, **When** they try to join, **Then** admission is blocked pending a name — the system never falls back to showing a hash.

---

### User Story 3 - Admin-controlled guest join (Priority: P2)

An organization administrator can turn a single global "guest join" setting on or off. When off, only authenticated users can join a war room; when on, unauthenticated people can join as named guests. The toggle itself is the gate — there is no per-join approval.

**Why this priority**: Enables outside collaborators (e.g. a vendor during an incident) while keeping the org secure-by-default. Depends on US1's authentication distinction (authenticated vs. not) but delivers standalone value.

**Independent Test**: Toggle the setting as an admin; with it OFF confirm an unauthenticated join is refused; with it ON confirm an unauthenticated person can join after providing a name; confirm a non-admin cannot change the setting; confirm the change is recorded in the audit trail.

**Acceptance Scenarios**:

1. **Given** an organization admin in settings, **When** they view access settings, **Then** they see a "guest join" toggle that is OFF by default, with a clear explanation of its effect.
2. **Given** guest join is OFF, **When** an unauthenticated person tries to join a war room (e.g. via a share link), **Then** they are refused and prompted to authenticate instead.
3. **Given** guest join is ON, **When** an unauthenticated person tries to join, **Then** they are admitted as a guest after providing a display name, and are visibly marked as a guest.
4. **Given** a non-admin member, **When** they open settings, **Then** they cannot change the guest-join setting.
5. **Given** an admin changes the setting, **When** the change is saved, **Then** it takes effect for subsequent joins and is captured in the audit log with who changed it and when.

---

### User Story 4 - Collapsible & draggable chat panel (Priority: P2)

A room member can collapse the chat/composer panel out of the way and reposition (and resize) it, so the canvas can take the full view when they want it. Their preferred layout is remembered.

**Why this priority**: Direct usability request. Independent of the access/identity work; testable on its own.

**Independent Test**: Collapse and expand the chat panel; move and resize it; reload the page and confirm the chosen state is retained.

**Acceptance Scenarios**:

1. **Given** the war room, **When** a member collapses the chat panel, **Then** the canvas expands to use the freed space and a clear affordance to re-open the chat remains.
2. **Given** the chat panel, **When** a member drags it to a new position (and resizes it), **Then** it moves/resizes smoothly and stays where placed.
3. **Given** a member has set a chat layout, **When** they reload or re-enter the room, **Then** their last layout (collapsed/expanded, position, size) is restored.
4. **Given** a small screen, **When** the panel is repositioned, **Then** it remains fully visible and usable (never dragged off-screen or unreachable).

---

### User Story 5 - Watch each agent widget being built (Priority: P3)

When an agent builds a canvas widget, the room shows it happening live: a chat line narrates what the agent is drafting and which tools/queries it is running, and a skeleton placeholder appears on the canvas, which then transitions into the finished widget with data.

**Why this priority**: A "make the magic visible" enhancement. Valuable but the lowest-risk, most cosmetic slice; depends on nothing else here.

**Independent Test**: Trigger an agent that builds a widget; observe a narrated "building" chat line plus a skeleton placeholder, then the placeholder resolving into the rendered widget with real data.

**Acceptance Scenarios**:

1. **Given** an agent begins building a widget, **When** it starts, **Then** a chat line narrates the build (what widget, and the tool/query it is running) and a labeled skeleton placeholder appears on the canvas.
2. **Given** the agent's tool calls complete, **When** the widget's data is ready, **Then** the skeleton transitions into the rendered widget with data in place.
3. **Given** the narration, **When** it is displayed, **Then** it reflects the agent's actual tool activity (no fabricated code streams) and remains attributed to the named agent.
4. **Given** a widget build fails or returns no data, **When** it resolves, **Then** the placeholder clears gracefully (no permanent empty skeleton) and the failure is reflected in the trail.

---

> **Note:** Sharing locally-created artifacts (HTML/images/etc.) via the MCP into the participants' window is tracked as its **own feature, `025-shared-artifacts`**, not here.

### Edge Cases

- **Expired/revoked access mid-session**: a participant whose access lapses while connected is treated as disconnected and must re-authenticate to keep contributing; nothing they post after revocation is accepted.
- **Guest join toggled OFF while guests are present**: existing guest sessions are not retroactively expelled by default; new guest joins are refused immediately. (Assumption — see Assumptions.)
- **Duplicate / impersonating names**: two participants may choose the same display name; the system disambiguates visually (e.g. guest badge, and a stable per-participant color/initials) so a guest cannot silently impersonate a member.
- **Name with no letters / empty / whitespace**: rejected; the participant is re-prompted for a valid name before admission.
- **Very long names / non-Latin scripts**: initials and display are derived safely without breaking layout.
- **Agent joins without a label**: refused until a label is supplied — never admitted as a hash.
- **Share link used by an already-authenticated member**: they are admitted as their authenticated identity (not as an anonymous guest).
- **Chat panel dragged partially off a resized/rotated viewport**: clamped back into view.
- **Injection safety**: a display name (guest-chosen) or agent label is treated as untrusted text wherever shown and can never act as an instruction to any agent, and never breaks out of its display context.

## Requirements *(mandatory)*

### Functional Requirements

**Authentication (US1)**

- **FR-001**: The system MUST let an authenticated organization user (and their local agent/CLI) join a war room in their organization without a manually minted or pasted share link.
- **FR-002**: The system MUST authenticate joiners against the organization's existing identity provider (the same sign-in used elsewhere in Landfall); it MUST NOT introduce a separate/parallel identity system.
- **FR-003**: The agent/CLI MUST be able to complete a browser-based sign-in and retain the resulting access locally, so that a subsequent join by an already-authenticated user is admitted automatically without re-prompting.
- **FR-004**: The system MUST reject expired, revoked, or invalid access and require re-authentication before admission (no stale access).
- **FR-005**: Authentication MUST be enforced uniformly across all war-room communication channels — the request/response API, the realtime feed, and the agent tool surface — so an identity accepted on one is accepted on all, and rejected on one is rejected on all.
- **FR-006**: The incident share link MUST remain available as an incident-scoped fallback for admitting someone who lacks pre-existing access, subject to the guest rules (FR-010..FR-013).

**Guest join setting (US3)**

- **FR-007**: The system MUST provide a single organization-wide "guest join" setting that an organization administrator can turn on or off.
- **FR-008**: The guest-join setting MUST default to OFF and MUST be changeable only by an organization administrator.
- **FR-009**: The system MUST enforce the setting on the server at the moment of join/redeem (not only in the UI), and MUST record each change to the setting in the audit trail with actor and timestamp.
- **FR-010**: When guest join is OFF, the system MUST refuse any unauthenticated join attempt and direct the person to authenticate instead.
- **FR-011**: When guest join is ON, the system MUST admit an unauthenticated person as a guest after they provide a valid display name, with no additional per-join approval step.
- **FR-012**: Guests MUST be visibly distinguished from authenticated members wherever participants are shown.
- **FR-013**: A guest's access MUST be scoped to the specific incident they joined and MUST carry the same investigator limits as edge participants (read + propose-only; no ability to execute changes, and no administrative capabilities).

**Identity & display (US2)**

- **FR-014**: The system MUST NOT display a raw participant identifier (UUID/hash) on any participant-facing surface. Every reference to a participant MUST be by human-readable name.
- **FR-015**: The system MUST show an initials-based avatar for every participant, derived from their display name.
- **FR-016**: Every participant — authenticated member, guest, and agent — MUST have a resolvable display name before admission. Authenticated members' names come from their profile; guests MUST be prompted for a name; agents MUST carry a name/label supplied (or requested) at join.
- **FR-017**: The system MUST block admission of any participant whose name cannot be resolved and request a name first — it MUST NEVER admit or render a participant as a hash.
- **FR-018**: Name + initials attribution MUST apply consistently across presence, chat/timeline attribution, the "who's doing what" activity summary, sub-investigation tiles, the status page, and the postmortem participant sections.
- **FR-019**: Display names and agent labels MUST be treated as untrusted content wherever rendered or passed to an agent (injection-safe; never interpreted as instructions).

**War-room UI (US4, US5)**

- **FR-020**: A room member MUST be able to collapse the chat/composer panel (freeing the space for the canvas) and re-open it via a persistent affordance.
- **FR-021**: A room member MUST be able to reposition and resize the chat/composer panel, and the panel MUST remain fully within the viewport (clamped, never lost off-screen).
- **FR-022**: The system MUST persist a member's chat-panel layout (collapsed/expanded, position, size) across reloads and re-entry to the room.
- **FR-023**: When an agent builds a canvas widget, the system MUST show a live "building" state: a chat line narrating the build and the tools/queries the agent is running, plus a labeled skeleton placeholder on the canvas.
- **FR-024**: The building state MUST transition into the rendered widget with data when the agent's tool activity completes, and MUST clear gracefully (no stuck skeleton) if the build fails or returns no data.
- **FR-025**: The build narration MUST reflect the agent's real tool activity and MUST NOT fabricate code or steps the agent did not perform.

**Preserved guardrails (cross-cutting)**

- **FR-026**: All existing guardrails MUST be preserved: remediations remain propose-only (a human approves and executes), edge/agent widgets remain data-only (no executable code), access remains incident-scoped, pasted join instructions remain injection-safe, and tenant isolation is maintained.

### Key Entities *(include if feature involves data)*

- **Participant**: anyone (or any agent) present in a war room. Attributes: a display name, derived initials, a kind (authenticated member | guest | agent), a stable visual identity (color/initials), and a guest/agent marker. Its raw internal identifier is never surfaced to users.
- **Organization access setting**: the org-wide "guest join" flag (on/off, default off), owned/changeable by admins, with an audited change history.
- **Access grant / session**: the proof that a participant may act in a room — obtained by authenticating with the org identity provider (persisted for automatic re-admission until expiry/revocation) or by redeeming an incident share link under the guest rules. Carries the participant's identity and incident scope.
- **Widget build state**: the transient lifecycle of an agent-built canvas widget — building (skeleton + narration) → rendered (data) or cleared (failed/no-data) — linked to the narrated activity in the trail.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An authenticated organization member can go from "want to join" to "in the room as a named participant" without any share link, in a single sign-in step the first time and zero steps on subsequent joins.
- **SC-002**: 100% of participant references across all surfaces (presence, chat, activity summary, sub-investigation tiles, status page, postmortem) show a name + initials; 0 surfaces ever display a raw identifier/hash.
- **SC-003**: No participant — member, guest, or agent — is ever admitted without a resolvable display name; nameless join attempts are 100% blocked pending a name.
- **SC-004**: With guest join OFF, 0% of unauthenticated join attempts succeed; with guest join ON, an unauthenticated person can join as a named guest with no admin approving that individual join.
- **SC-005**: Only organization administrators can change the guest-join setting; every change is attributable in the audit trail to a specific admin and time.
- **SC-006**: A member can collapse, move, and resize the chat panel, and their chosen layout is retained across a page reload and a fresh entry into the room.
- **SC-007**: Every agent-built widget visibly passes through a "building" state (narration + skeleton) before it renders, and no failed build leaves a permanently empty placeholder.
- **SC-008**: All pre-existing guardrails still hold: no unattended execution of remediations, no executable code in agent widgets, no cross-incident or cross-tenant access, and guest-chosen names/agent labels cannot influence agent behavior.

## Assumptions

- **Reuse existing identity**: authentication reuses Landfall's existing organization identity provider and profile/name data (constitution: adopt over build); this feature does not add a new IdP or a second source of user identity.
- **Guest reach is still via an incident link**: guests arrive at a specific room through an incident share link; the guest-join setting decides whether an *unauthenticated* redeemer becomes a named guest (ON) or is turned away to authenticate (OFF). The setting does not expose a public directory of rooms.
- **Guests toggled off are not retroactively expelled**: turning guest join OFF blocks new guest joins immediately but does not forcibly disconnect guests already present (they lapse normally at session expiry). This can be revisited if stricter behavior is wanted.
- **Guest capabilities equal edge-investigator capabilities**: guests get read + propose-only participation scoped to the incident; they get no execute and no admin powers, and are visually marked as guests.
- **Agents are named like people**: an agent's label is treated as its display name for initials/attribution; the same "no hash, name required" rule applies to agents.
- **Chat layout is per-user, per-device**: the remembered chat-panel layout is a personal preference, not shared room state.
- **Widget build narration is derived from real tool activity**: the "being built" chat/skeleton reflects the agent's actual queries/tool calls; it is presentation of real events, not a simulated code stream.
- **Scope boundary**: SCIM-based provisioning changes, new billing/entitlement gates for guests, and a public/anonymous room directory are out of scope for this feature.

## Dependencies

- Builds on **001** (organization identity/OIDC, org settings, audit log), **006** (edge consolidation: presence, activity summary, sub-tabs), **012/021** (edge bridge + magic-link/live-sync), and **022** (CTF live demo: edge widgets, sub-investigations).
- Traces to **PRODUCT_PLAN §4.5–4.6** (edge agents), **§6** (two-way MCP, realtime), and constitution **Principle I** (buy/adopt, CNCF-first) and **Principle III** (security: OIDC, RBAC, audit-by-default).
