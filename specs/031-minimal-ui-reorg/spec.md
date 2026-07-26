# Feature Specification: Minimal UI Reorganization (Clean Top Bar, Right-Edge Side Menu, User Icon + Profile Settings, Consistent Back Button)

**Feature Branch**: `031-minimal-ui-reorg`
**Created**: 2026-07-24
**Status**: Draft
**Input**: User description: "Reorganise the user interface to be as MINIMAL as possible. (1) A small icon for the connected user, with a SETTINGS area where the user can configure their profile. (2) The application TOP BAR should be moved into a SIDE MENU at the RIGHT EDGE of the screen — collapsible just like the chat, and CLOSED by default. (3) The top bar should be as CLEAN as possible, indicating ONLY the incident ID. The incident ID = the ORGANISATION NAME + an INCREMENTAL NUMBER; under the hood this maps to the existing incident hash/uuid. (4) When browsing into SUB-PAGES, the BACK button must ALWAYS be at the TOP-RIGHT — never anywhere else (one consistent placement)."

## User Scenarios & Testing *(mandatory)*

Today the Landfall war-room top bar is crowded: it carries the brand mark, a live indicator, a severity badge, the incident title, a status pill, an elapsed-time counter, four navigation links (Status page, Postmortem, Comms, Integrations), and three action buttons (Share with agent, Voice, Start investigation). It also shows the incident's **raw UUID** (the first 8 characters of the hash) to the user as the incident's identity, both as a fallback title and as a persistent `/ xxxxxxxx` tag. There is no representation of *who the connected user is* anywhere in the app chrome, and there is no place for a user to view or edit their own profile. When a user browses into a sub-page (Postmortem, Comms, Status page), the "back" affordance sits on the **left** of that page's header — a different position from the canvas's own "back to the shared canvas" control, so back is not in one predictable place.

This feature reorganizes the interface to be **as minimal as possible**, along four independently valuable slices. **(1)** A clean top bar that shows **only the incident identity** — a human-readable id built from the **organization name plus a per-organization incremental number** (e.g. "Acme 42"), which maps under the hood to the existing incident UUID; the raw hash/UUID is never shown to a user. **(2)** The former top-bar actions move into a **right-edge collapsible side menu** that opens and closes exactly like the chat, is **closed by default**, and **coexists** with the right-docked chat without overlapping or occluding it. **(3)** A **small connected-user icon** (the user's initials/avatar) that opens a **settings area** where the user can view and edit their profile (starting with their display name). **(4)** On every sub-page, a **single, consistent back control anchored at the top-right** — never anywhere else.

Two properties shape every story below and are absolute, consistent with the platform's identity model (feature 024) and its security principles. **(A) No raw identifier is ever shown to a user.** The incident is presented by its human-readable id (org name + number); a person is presented by their display name and derived initials — never a UUID, hash, Keycloak subject, or other opaque key. **(B) The reorganization is presentation-first and preserves existing guarantees.** Moving actions into a side menu changes *where* an action lives, not *what it does*: every state-changing action it hosts keeps its existing approval/dry-run behavior, and the connected-user identity + tenant scoping already enforced by the platform are unchanged. The one non-cosmetic addition — a per-organization incremental incident number — MUST be tenant-isolated, unique per organization, and stable for the life of the incident.

### User Story 1 - Clean minimal top bar showing only the human-readable incident id (Priority: P1)

As anyone looking at a war room, I want the top bar to show only the incident's human-readable identity — the organization name plus an incremental number — so that I can identify the incident at a glance without visual clutter and without ever seeing a raw hash/UUID.

**Why this priority**: The clean top bar and the human-readable incident id are the most visible, most-requested part of "make the UI minimal," and the id itself is the one piece of information that must remain on the bar. It is independently demonstrable (the bar reads e.g. "Acme 42" and nothing else informational) and it removes the current raw-UUID exposure, which is a standing identity-guardrail gap.

**Independent Test**: Open a war room and confirm the top bar's informational content is exactly the human-readable incident id ("{organization name} {incremental number}") and that no raw UUID/hash string appears anywhere on the bar (or elsewhere in the chrome). Confirm the same incident always shows the same number, and that the number maps to the correct underlying incident.

**Acceptance Scenarios**:

1. **Given** a war room for an incident in organization "Acme", **When** the war room loads, **Then** the top bar shows the incident id as the organization name plus that incident's per-organization number (e.g. "Acme 42") as its only informational text, and shows no raw UUID/hash.
2. **Given** the same incident is opened again later (or by a different member), **When** the war room loads, **Then** the top bar shows the **same** incremental number for that incident (the number is stable).
3. **Given** two incidents in the same organization, **When** each is opened, **Then** they show **different** numbers, and the numbers reflect the order the incidents were created (earlier incident → lower number).
4. **Given** any surface that previously displayed a truncated or full incident UUID to the user, **When** it renders after this change, **Then** it displays the human-readable incident id instead, and the raw UUID is not shown.
5. **Given** the human-readable id, **When** the system needs the underlying incident, **Then** the id resolves deterministically to the correct incident UUID (the mapping is unambiguous within the organization).

---

### User Story 2 - Right-edge collapsible side menu for the former top-bar actions (Priority: P1)

As a war-room participant, I want the navigation and actions that used to crowd the top bar to live in a side menu at the right edge of the screen that opens and closes just like the chat and is closed by default, so that the screen stays minimal until I deliberately reach for those actions — and so the menu never fights with the chat for space.

**Why this priority**: This is the core "move the top bar into a side menu" ask and the other half of the minimal-chrome MVP. It is independently testable (the actions are reachable from a right-edge menu that defaults closed) and it is what makes the clean top bar (US1) possible without losing functionality.

**Independent Test**: On first load of a war room, confirm the right-edge side menu is closed (only a thin edge affordance is visible) and the previously-top-bar actions are not occupying the bar. Open the menu via its edge affordance and confirm all former top-bar actions (navigation to Status page / Postmortem / Comms / Integrations, and the Share-with-agent / Voice / Start-investigation actions) are present and functional. Confirm the open menu and the right-docked chat are both usable at once — neither overlaps or hides the other. Reload and confirm it is closed again by default.

**Acceptance Scenarios**:

1. **Given** a first-ever visit to a war room (no saved preference), **When** it loads, **Then** the right-edge side menu is **closed** and only a minimal edge affordance (a thin rail/handle) is shown.
2. **Given** the closed side menu, **When** the user activates the edge affordance, **Then** the menu opens and reveals the former top-bar navigation and actions.
3. **Given** the open side menu, **When** the user activates its collapse control, **Then** it closes back to the thin edge affordance — using the same open/close interaction model as the chat.
4. **Given** the right-docked chat is expanded, **When** the side menu is also open, **Then** both are visible and operable simultaneously with **no overlap or occlusion** — the menu occupies the extreme right edge and the chat/canvas reflow so nothing is hidden.
5. **Given** an action invoked from the side menu that changes state (e.g. Start investigation, or a navigation that triggers a state change), **When** it is invoked from the menu, **Then** it behaves exactly as it did from the old top bar (same confirmation/approval/dry-run behavior — no guardrail is bypassed by the relocation).
6. **Given** the user opens or closes the side menu, **When** they reload the war room in the same browser, **Then** the closed-by-default rule still governs a *first* visit, while an explicit user preference for this session/browser is honored consistently with how the chat remembers its state.

---

### User Story 3 - Connected-user icon opening a profile settings area (Priority: P2)

As the connected user, I want a small icon showing my identity (my initials/avatar) that opens a settings area where I can view and edit my profile — starting with my display name — so that I can see I am signed in as myself and correct or set how my name appears to everyone else.

**Why this priority**: The user icon + profile settings is a distinct, self-contained slice that delivers value on its own (identity visibility + self-service profile editing), but the incident-id and side-menu slices are the higher-priority "minimal chrome" essence. It depends on a way to know and update the current user, which does not exist yet.

**Independent Test**: As a signed-in user, confirm a small user icon appears in the chrome showing the user's initials (derived from their display name). Open it, reach a settings area, view the current display name, change it, save, and confirm the new display name (and its derived initials) are reflected on the icon and wherever the user is attributed. Confirm that at no point is a raw user id/UUID/subject shown.

**Acceptance Scenarios**:

1. **Given** a signed-in user with a display name, **When** the chrome loads, **Then** a small user icon shows that user's derived initials (or avatar), never a raw id.
2. **Given** the user icon, **When** the user activates it, **Then** a settings area opens showing the user's current profile (at least their display name and email) available for viewing.
3. **Given** the settings area, **When** the user edits their display name to a valid value and saves, **Then** the change is persisted and the user icon's initials and the user's attribution elsewhere update to reflect the new name.
4. **Given** a user whose display name has never been set, **When** the chrome loads, **Then** the icon and settings fall back to a safe human-readable derivation (e.g. from the email local-part) rather than showing a raw id or an empty control, and the user is able to set a display name.
5. **Given** the user enters an invalid display name (empty, whitespace-only, or with no letters, or over the maximum length), **When** they attempt to save, **Then** the save is rejected with a clear message and the previous value is retained.

---

### User Story 4 - Consistent top-right back button on sub-pages (Priority: P2)

As a user who has navigated from a war room into a sub-page (Postmortem, Comms, Status page, or a sub-investigation view), I want the back control to always be in the same place — the top-right — so that returning is predictable no matter which sub-page I am on.

**Why this priority**: Consistent navigation is a real usability win and completes the "minimal, predictable chrome" theme, but the incident-id and side-menu slices are the essence of the request. It is independently testable across the existing sub-pages.

**Independent Test**: Visit each sub-page reachable from a war room and confirm a single back control is present and positioned at the **top-right** of the page on 100% of them, with identical placement and behavior (returns to the expected parent view). Confirm no sub-page places its back control anywhere other than top-right.

**Acceptance Scenarios**:

1. **Given** any sub-page reachable from the war room (Postmortem, Comms, Status page), **When** it renders, **Then** exactly one back control is present and it is anchored at the top-right.
2. **Given** the back control on any sub-page, **When** the user activates it, **Then** they return to the expected parent view (the war room, or the shared canvas for a sub-investigation).
3. **Given** the set of all sub-pages, **When** each is inspected, **Then** the back control's position is top-right in 100% of them — it never appears on the left or elsewhere.
4. **Given** the back control, **When** it is rendered, **Then** it uses one shared control (consistent label, shape, and placement) rather than a different per-page affordance.

### Edge Cases

- **Very long organization name**: the human-readable incident id ("{very long org name} {number}") MUST remain readable in the clean top bar (e.g. truncated with the full value available on hover/title), and MUST never fall back to showing the raw UUID.
- **Very large incident number**: an organization with a very high incident count (e.g. 5+ digits) MUST still render the id cleanly and the number MUST remain correct and unique — the counter does not roll over or collide.
- **Organization renamed**: if the organization's name changes, the incident id's textual prefix reflects the current organization name, while the incremental **number** stays stable (the number identifies the incident within the org regardless of the org's display name). The underlying UUID mapping is unaffected.
- **Existing incidents created before this feature**: incidents that predate the per-org number MUST be assigned numbers deterministically (ordered by creation time within each organization) so every existing incident gets a stable id, with no gaps that break uniqueness and no two incidents in an org sharing a number.
- **Concurrent incident creation**: two incidents created at nearly the same time in the same organization MUST receive distinct numbers (no duplicate/lost number under concurrency).
- **Side menu and chat both open on the right**: with both expanded, there MUST be no overlap, occlusion, or inability to reach either — the layout reflows so both remain fully usable; on a narrow viewport the layout degrades gracefully (e.g. the menu overlays as a drawer) without hiding content permanently.
- **Keyboard and focus / accessibility**: the collapsed side-menu edge affordance, the open menu, and the user icon MUST be reachable and operable by keyboard, expose their expanded/collapsed state to assistive technology, and manage focus sensibly when opening/closing.
- **User with no set display name**: the user icon and attribution MUST show a safe derived name/initials (never blank, never a raw id), and the settings area MUST let the user set one.
- **Unauthenticated / no current user available**: if the current user cannot be resolved, the chrome MUST degrade gracefully (e.g. hide or disable the user icon) rather than show a raw id or crash.
- **Sub-page opened directly (deep link)**: a sub-page loaded directly (not navigated to from the war room) MUST still present the top-right back control that returns to the correct parent view.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The war-room top bar MUST present the incident's **human-readable id** — the **organization name** followed by a **per-organization incremental number** (e.g. "Acme 42") — as its only informational content, and MUST NOT display any raw incident UUID/hash (in whole or truncated form) to the user.
- **FR-002**: Each incident MUST have a **per-organization incremental number** that is **unique within its organization**, assigned at (or before) the incident becomes visible, and **stable** for the life of the incident (it never changes once assigned).
- **FR-003**: The human-readable incident id MUST **map deterministically to the underlying incident UUID** so the system resolves an id to exactly one incident within an organization, and the UUID remains the internal/authoritative identifier.
- **FR-004**: The per-organization incident number MUST be **tenant-isolated** — an organization's numbering is independent of every other organization's, and no organization's numbering can be read from or influenced by another (consistent with the platform's existing tenant isolation).
- **FR-005**: Existing incidents that predate this feature MUST be **assigned numbers deterministically** (ordered by creation time within each organization) so every incident has a stable id, with no duplicate numbers within an organization.
- **FR-006**: The system MUST assign distinct numbers under **concurrent incident creation** within the same organization (no duplicate or skipped-then-reused number that breaks uniqueness/stability).
- **FR-007**: If an organization is **renamed**, the incident id's textual prefix MUST reflect the current organization name while the incident's **number remains unchanged**.
- **FR-008**: The former top-bar actions and navigation (at minimum: navigation to Status page, Postmortem, Comms, and Integrations; and the Share-with-agent, Voice, and Start-investigation actions) MUST be relocated into a **right-edge side menu**, and the top bar MUST no longer host them.
- **FR-009**: The right-edge side menu MUST be **collapsible using the same open/close interaction model as the chat** (a minimal edge affordance when closed; a collapse control when open; user preference remembered consistently with how the chat remembers its state).
- **FR-010**: The right-edge side menu MUST be **closed by default** on a user's first visit to a war room (no prior preference), showing only a minimal edge affordance.
- **FR-011**: The right-edge side menu MUST **coexist with the right-docked chat** such that when both are open there is **no overlap or occlusion** — both remain fully visible and operable, and the layout reflows accordingly (with graceful degradation to an overlay/drawer on narrow viewports).
- **FR-012**: Relocating an action into the side menu MUST NOT change the action's behavior or bypass any existing guardrail — every state-changing action retains its existing confirmation/approval/dry-run flow.
- **FR-013**: The chrome MUST display a **small connected-user icon** representing the current user by their **derived initials (or avatar)**, and MUST NOT display any raw user id/UUID/subject.
- **FR-014**: Activating the user icon MUST open a **settings area** that lets the user **view** their profile (at least display name and email) and **edit** their **display name**.
- **FR-015**: The system MUST provide a way to **read the current connected user's profile** (display name, email, derived initials) and a way to **update the user's display name**, so the icon and settings area can show and save it.
- **FR-016**: A submitted display name MUST be **validated and sanitized** (non-empty, contains at least one letter, within a maximum length, control characters/markup stripped) before it is persisted; an invalid value MUST be rejected without changing the stored value.
- **FR-017**: When a user has **no set display name**, the icon, settings area, and all attribution MUST fall back to a **safe human-readable derivation** (e.g. the email local-part) — never blank and never a raw id — and the user MUST be able to set a display name.
- **FR-018**: When the current user **cannot be resolved**, the chrome MUST degrade gracefully (hide/disable the user icon) rather than show a raw id or fail.
- **FR-019**: Every sub-page reachable from the war room (Postmortem, Comms, Status page, and the canvas sub-investigation view) MUST present exactly **one back control anchored at the top-right**, and MUST NOT place a back control anywhere else.
- **FR-020**: The top-right back control MUST be a **single shared control** (consistent label/shape/placement/behavior across all sub-pages) that returns the user to the expected parent view.
- **FR-021**: Across the entire application chrome, **no raw identifier** (incident UUID/hash, user id/UUID/Keycloak subject, or other opaque key) may be shown to a user; incidents are presented by their human-readable id and people by their display name + derived initials (consistent with feature 024).
- **FR-022**: The collapsed side-menu affordance, the open menu, and the user icon MUST be **keyboard-operable and accessible** — reachable by keyboard, exposing expanded/collapsed state to assistive technology, and managing focus on open/close.

### Key Entities *(include if feature involves data)*

- **Incident Display Id**: the human-readable identity of an incident presented to users — composed of the owning **organization's name** and the incident's **per-organization number** (e.g. "Acme 42"). A presentation value derived from (a) the incident's stored per-org number and (b) the organization's current name; it maps 1:1 to the incident UUID within the organization. The raw UUID remains the internal identifier and is never surfaced.
- **Per-Organization Incident Number**: a stable, unique-within-organization integer assigned to each incident. Tenant-isolated; monotonic with creation order per organization; immutable once assigned; backfilled deterministically for pre-existing incidents.
- **Connected-User Profile (view/edit surface)**: the current user's editable profile as seen in settings — display name (editable), email (read-only here), and derived initials (computed, never stored). Backed by the existing user record's display-name field; initials are derived, never a raw id.
- **Right-Edge Side Menu (chrome state)**: the open/collapsed state and remembered preference of the right-edge menu that hosts the former top-bar actions — mirroring the chat's collapse/persistence model; closed by default on first visit.
- **Shared Back Control (chrome affordance)**: one reusable top-right back control used identically by every sub-page.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The war-room top bar's informational content is **exactly** the human-readable incident id ("{organization name} {number}") — verified across sampled incidents — and **0** raw incident UUIDs/hashes are shown to the user anywhere in the chrome.
- **SC-002**: For any given incident, the displayed number is **identical across reloads, sessions, and viewers** (100% stable), and **0** pairs of incidents within the same organization share a number.
- **SC-003**: Every human-readable incident id resolves to **exactly one** underlying incident within its organization (100% unambiguous mapping), and every incident (including those created before this feature) has a number (100% coverage; **0** un-numbered incidents).
- **SC-004**: On a **first** visit to a war room, the right-edge side menu is **closed** in 100% of cases (only the edge affordance visible).
- **SC-005**: 100% of the actions/navigation that previously lived on the top bar are reachable from the right-edge side menu, and **0** of them remain on the top bar.
- **SC-006**: With both the side menu and the chat open, **0** instances of overlap/occlusion occur — both are fully visible and operable simultaneously (verified across supported viewport widths, with a defined graceful-degradation behavior on narrow viewports).
- **SC-007**: The connected-user icon displays the user's initials/avatar (never a raw id) in 100% of authenticated sessions; a user can open settings and successfully change their display name, with the icon and attribution reflecting the change.
- **SC-008**: A display-name save is rejected for 100% of invalid inputs (empty/whitespace/no-letter/over-length) with the stored value unchanged, and accepted for valid inputs.
- **SC-009**: The back control is positioned **top-right on 100% of sub-pages**, is a single shared control, and **0** sub-pages place it elsewhere.
- **SC-010**: **0** raw identifiers (incident UUID/hash or user id/subject) are rendered to a user across the entire chrome (top bar, side menu, user icon/settings, and sub-pages).
- **SC-011**: The collapsed side-menu affordance, the open menu, and the user icon are each fully **keyboard-operable** and expose their state to assistive technology (100% of these controls).

## Assumptions

- **Incident-id format** (recorded default — flagged for confirmation): the human-readable id renders as "{organization name} {number}" with a single space separator and no leading symbol (e.g. "Acme 42"). A leading "#" ("Acme #42") or a zero-padded number are equally acceptable presentation variants; the exact separator/prefix is a cosmetic decision to confirm and does not affect uniqueness or the UUID mapping.
- **Numbering scheme + backfill** (recorded default — flagged for confirmation): each organization has an independent counter starting at 1; a new incident receives the next number atomically at creation (within the existing tenant-scoped transaction), and the number is **stored on the incident** and **unique per organization**. Existing incidents are backfilled by ordering each organization's incidents by creation time (oldest = 1). This is a persisted, tenant-isolated, event-sourcing-respecting backend concern — not purely cosmetic. (See the plan/research for the concrete generation and backfill mechanism.)
- **Right-edge menu vs right-docked chat** (recorded default — flagged for confirmation): the chat is currently docked at the right edge (an in-flow panel). The side menu is introduced as a **thin, always-present icon rail pinned at the extreme right edge** that expands into a drawer/panel **inboard of** (to the left of) the very edge; when open it either pushes the chat/canvas layout or overlays as a drawer so that it and the chat never occlude each other. It reuses the chat's collapse-state + persistence + resize interaction model. The exact "push vs overlay" behavior and which side element sits outermost is the layout-reconciliation decision to confirm.
- **Profile save path** (recorded default): the connected user's profile is read and updated via a small current-user endpoint pair (a `GET`/read of the current user and a guarded update of the display name), reusing the existing session-auth mechanism (the caller is the authenticated user; no id is passed by the client). This is net-new (no such endpoint exists today), validated/sanitized with the existing display-name sanitizer, and the web app gains a current-user context/hook (none exists today).
- **Shared back control**: implemented as one reusable top-right control used by all sub-pages, replacing the current left-placed "Back to War Room" link and standardizing placement; "back" navigates to the parent view within the app's existing navigation model.
- **Scope of "top bar"**: this feature applies to the war-room chrome (and its sub-pages). Other chromes (org dashboard, onboarding) are out of scope except where they already display a raw incident/user id, which MUST be brought into compliance with the no-raw-id rule where they render incident/user identity.
- **Identity reuse (feature 024)**: display name, initials derivation, sanitization rules, and the participant identity model are reused from feature 024 (`User.displayName`, `initials`/`initialsOf`, `sanitizeDisplayName`, `participantName`) — this feature does not introduce a second identity source.
- **Existing guarantees inherited**: multi-tenant isolation (RLS), event-sourced incident truth, audit-by-default, approval gates on state-changing actions, and realtime state are provided by the existing platform and are reused/preserved, not rebuilt.
