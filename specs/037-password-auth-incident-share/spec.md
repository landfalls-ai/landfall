# Feature Specification: Username/Password Auth + Incident Share

**Feature Branch**: `037-password-auth-incident-share`
**Created**: 2026-07-30
**Status**: Draft
**Input**: User description: "I want to add functionality. I want to add the ability to register having a username and password so I can just log in to my created organization. And I want to switch from the magic link to the username password. The magic link mechanism should be preserved. It should help us log in into a newly created incident. In an incident, there should be the ability to just share it."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Register with a username and password (Priority: P1)

A new user signs up with a username and password instead of requesting a magic link by email, and lands ready to create their organization.

**Why this priority**: This is the new primary path into the product; every other story in this feature depends on an account existing.

**Independent Test**: Can be fully tested by submitting a new username/password on the registration screen and confirming the user is authenticated and able to create an organization, with no email round-trip required.

**Acceptance Scenarios**:

1. **Given** no existing account for that username, **When** a visitor registers with a username and a password meeting the minimum requirements, **Then** an account is created, they are immediately signed in, and they can proceed to create their organization.
2. **Given** a username that is already registered, **When** a visitor tries to register with it again, **Then** registration is rejected with a clear "already registered" message and no duplicate account is created.
3. **Given** a password that does not meet the minimum strength requirement, **When** a visitor submits registration, **Then** the request is rejected with a specific reason before any account is created.

---

### User Story 2 - Sign in with username and password (Priority: P1)

A returning user signs in with their username and password to reach their organization(s), as the default/primary sign-in method on the web app.

**Why this priority**: Without login, registration alone has no ongoing value — this is the other half of the primary auth path and must ship together with US1 for a usable MVP.

**Independent Test**: Can be fully tested by signing in with a previously-registered username/password and confirming access to the correct organization(s), independent of any incident or share functionality.

**Acceptance Scenarios**:

1. **Given** a registered account, **When** the user submits the correct username and password on the sign-in screen, **Then** they are authenticated and taken to their organization(s).
2. **Given** a registered account, **When** the user submits an incorrect password, **Then** sign-in is rejected with a generic invalid-credentials message (no hint whether the username exists).
3. **Given** repeated failed sign-in attempts for the same username in a short window, **When** the threshold is exceeded, **Then** further attempts are throttled to limit credential-guessing abuse.

---

### User Story 3 - Magic link opens a specific, newly-created incident (Priority: P2)

Magic-link email delivery is preserved, but repurposed: instead of being the way to sign in to an account/organization, it becomes the way a named recipient gets directly into one specific, newly-created incident.

**Why this priority**: Preserves an existing, already-built mechanism and gives it a clear, still-valuable job, but depends on incidents already existing (US1/US2), so it ships after the primary auth path.

**Independent Test**: Can be fully tested by creating an incident, obtaining the incident-scoped link sent for it, and confirming that opening it lands the recipient directly inside that incident without going through username/password sign-in.

**Acceptance Scenarios**:

1. **Given** a newly-created incident, **When** the incident-scoped link for it is issued and opened by its intended recipient, **Then** the recipient is taken directly into that incident without needing a password.
2. **Given** an incident-scoped link that has already been used or has expired, **When** it is opened again, **Then** access is denied with the same "link invalid or expired" behavior the current magic link already uses.
3. **Given** an incident-scoped link for incident A, **When** it is presented against incident B's URL, **Then** access is denied — the link only ever grants entry to the specific incident it was issued for.

---

### User Story 4 - Share an incident with another person (Priority: P2)

From inside a war room, a member can trigger a simple "share" action that produces a link they can hand to another person (teammate or outside responder) to bring that person directly into this incident.

**Why this priority**: High-value collaboration capability, but it is additive to — and can reuse — the incident access mechanism from US3, so it's sequenced alongside it rather than before the core auth stories.

**Independent Test**: Can be fully tested by a member clicking "Share" inside a war room, obtaining a link, and confirming that a different person opening that link (in a separate session) is able to join that same incident.

**Acceptance Scenarios**:

1. **Given** an open incident, **When** a member clicks the incident's share action, **Then** they immediately get a copyable link (no separate agent/CLI setup required) meant for a human recipient.
2. **Given** a share link for an incident, **When** a recipient without an existing account opens it, **Then** they are able to join that incident as a named, clearly-labeled guest, subject to the organization's existing guest-access control.
3. **Given** a share link for an incident, **When** a recipient who already has an account opens it, **Then** they land directly in that incident.
4. **Given** a share link has already been shared, **When** the member wants to stop it working, **Then** they have a way to see that a link is active for that incident (existing single-use/expiry behavior bounds exposure even without manual revocation).

---

### User Story 5 - Reset a forgotten password (Priority: P2)

A user who forgot their password requests a reset link by email, and uses it to set a new password without needing anyone else's help.

**Why this priority**: Once username/password is the default sign-in method and magic-link no longer signs users into their account (US3 repurposes it), a self-serve recovery path is required for the feature to be usable on its own — but it depends on registration/login (US1/US2) already existing.

**Independent Test**: Can be fully tested by requesting a reset for a registered email, obtaining the reset link, setting a new password, and confirming sign-in works with the new password and not the old one.

**Acceptance Scenarios**:

1. **Given** a registered account, **When** the user requests a password reset for their email, **Then** a single-use, time-limited reset link is sent to that address.
2. **Given** a valid, unused reset link, **When** the user submits a new password meeting the minimum strength requirement, **Then** their password is updated and they can immediately sign in with it; the old password no longer works.
3. **Given** a reset link that has already been used or has expired, **When** it is opened again, **Then** access is denied with the same "link invalid or expired" behavior other single-use links already use.
4. **Given** a reset request for an email with no registered account, **When** the request is submitted, **Then** the system responds the same way as for a valid email (no confirmation or denial of account existence), and no email is sent.

---

### Edge Cases

- What happens if someone registers a username that collides only after case-normalization (e.g., `Alice` vs `alice`)?
- What happens if a user who registered with username/password never verifies an email address — does anything in the product require a verified email?
- What happens if an incident-scoped link is opened by someone who is signed in as a *different* user than the intended recipient?
- What happens if the org's guest-access setting is turned off after a share link has already been issued but not yet redeemed?
- What happens when a user tries to register a username that looks like an email address that is already registered via the old magic-link flow?
- What happens if a password-reset link is requested multiple times in quick succession for the same account — does an earlier unused reset link stay valid, or does a newer request invalidate it?
- What happens to any of a user's existing sessions when their password is reset — do they stay signed in elsewhere, or get signed out?

## Clarifications

### Session 2026-07-30

- Q: What identifies an account for sign-in — the same email address used by magic-link today, or a separate handle chosen at registration? → A: Username is the account's email address (reuses the existing unique, case-insensitive email identity — no new handle concept, no collision with pre-existing magic-link-created accounts).
- Q: When an incident share link is opened by someone with no account, what should they get by default? → A: They join as a named guest, gated by the organization's existing guest-access control (already default-OFF) — consistent with today's guest-join behavior, so sharing an incident cannot silently expose it org-wide.
- Q: Since magic-link no longer signs a user into their account, how does a user recover access if they forget their password? → A: In scope for this feature. A self-serve, email-based password-reset flow ships as part of this feature (US5) rather than as a later follow-up.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST let a new user register an account using their email address as the username, plus a password meeting a minimum strength requirement.
- **FR-002**: System MUST reject registration for a username (email) that already has an account, without revealing whether the collision was via a prior password registration or a prior magic-link-only account.
- **FR-003**: System MUST let a registered user sign in with username (email) + password as the default sign-in method on the web app's sign-in screen.
- **FR-004**: System MUST return a generic invalid-credentials error on sign-in failure — never confirming or denying whether a given username is registered.
- **FR-005**: System MUST throttle repeated sign-in and registration attempts (per username and per IP) to limit credential-guessing and account-creation abuse, consistent with the throttling already applied to the magic-link endpoints.
- **FR-006**: System MUST store passwords only as salted, irreversible hashes — never in plaintext or in any reversible form.
- **FR-007**: System MUST continue to issue the same kind of session (usable across the app the same way a magic-link-derived session is today) upon successful username/password sign-in.
- **FR-008**: System MUST preserve the existing magic-link email-delivery mechanism, but no longer use it to sign a user into their account/organization generally.
- **FR-009**: System MUST, when a new incident is created, be able to issue a magic-link-style, single-use, time-limited link scoped to exactly that one incident.
- **FR-010**: System MUST grant access to an incident via its scoped link only for that specific incident, and only until the link is used or expires — reusing the existing single-use/expiry/event-sourced guarantees already built for incident join tickets.
- **FR-011**: System MUST provide a human-facing "share this incident" action, visible to an authenticated member inside a war room, that produces a link intended for a human recipient (not the existing agent-paste flow).
- **FR-012**: System MUST let a recipient with an existing account who opens a share link land directly in that incident (subject to their normal organization-membership authorization).
- **FR-013**: System MUST let a recipient without an existing account who opens a share link join the incident as a named guest only when the organization's guest-access setting is enabled; otherwise access MUST be denied with a clear explanation.
- **FR-014**: System MUST record issuance and redemption of both incident-scoped magic links and human share links as auditable events, consistent with the platform's audit-by-default requirement.
- **FR-015**: System MUST NOT let username/password registration or sign-in bypass or weaken existing tenant-isolation or organization-membership authorization checks.
- **FR-016**: System MUST let a user request a password-reset link by submitting their email, and respond identically whether or not that email has a registered account (no account-existence disclosure).
- **FR-017**: System MUST send a single-use, time-limited password-reset link by email only when the submitted email has a registered account.
- **FR-018**: System MUST let the holder of a valid, unused, unexpired reset link set a new password meeting the minimum strength requirement, and reject the same link if reused.
- **FR-019**: System MUST invalidate a reset link once used or expired, using the same single-use/expiry guarantee already applied to other one-time links in this feature.
- **FR-020**: System MUST record password-reset issuance and redemption as auditable events, consistent with the platform's audit-by-default requirement.

### Key Entities

- **User account credential**: The password half of a `User`'s identity — a salted hash tied to the existing `User` record (keyed by the same unique email already used by magic-link), replacing "email-only" as the normal way to authenticate.
- **Incident-scoped access link**: A single-use, time-limited, incident-bound link (magic-link's repurposed successor) that authenticates its holder directly into one named incident, without a password.
- **Incident share link**: A human-facing link a war-room member can generate for a specific incident, redeemable by an existing member (direct entry) or, when allowed, by a newcomer (as a named guest).
- **Password-reset link**: A single-use, time-limited, email-delivered link that authenticates its holder only enough to set a new password on their own account.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new user can go from registration to viewing their own organization in under 1 minute, with no email round-trip required.
- **SC-002**: A returning user can sign in with username/password in under 15 seconds under normal conditions.
- **SC-003**: 100% of incident-scoped access links and human share links are rejected once expired, already used, or presented against a mismatched incident.
- **SC-004**: A member can generate a human-shareable incident link in one action (a single click) from within the war room.
- **SC-005**: Zero passwords are ever observable in plaintext in logs, audit records, or the database.
- **SC-006**: A user who forgets their password can request a reset link and be signed in with a new password in under 3 minutes, with no admin/owner intervention required.

## Assumptions

- "Username" is the account's existing email address, not a newly-introduced separate handle — this reuses the current unique, case-insensitive `User.email` identity and avoids a second identity namespace.
- Username/password is an additional *native* (non-IdP) authentication method for the same bootstrap/self-serve use case magic-link already served; it does not replace or change behavior for organizations with Keycloak/OIDC SSO configured.
- "Log in into a newly created incident" (US3) and "share it" (US4) both grant *incident-scoped* access, not organization-wide account access — a recipient of either link gets into the one incident, not the whole org, unless they already have their own org-membership account.
- The existing incident join-ticket mechanics (single-use, 15-minute expiry, event-sourced redemption) are reused as the underlying primitive for both the incident-scoped magic link, the human share link, and the password-reset link, rather than building three parallel mechanisms.
- Password reset is in scope for this feature (US5) and ships alongside registration/login rather than as a later follow-up.
- Existing agent-oriented sharing (pasting a link into an MCP-capable coding agent) is unaffected and continues to exist alongside the new human-facing share action.
