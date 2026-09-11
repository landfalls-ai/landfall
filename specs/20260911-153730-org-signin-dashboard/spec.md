# Feature Specification: Landfall Edge Organization Sign-In & Dashboard

**Feature Branch**: `20260911-153730-org-signin-dashboard`
**Created**: 2026-09-11
**Status**: Draft
**Input**: User description: "Landfall Edge: organization sign-in and dashboard. Wire up the existing, unused daemon browser-handoff sign-in flow, decide and build the right credential scope for org-wide data (not just one incident), add a dashboard home surface to the now-regular desktop app, and a combined account/org + OS-level Settings screen."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in to my organization (Priority: P1)

An investigator opens Landfall Edge for the first time (or on a machine where they've never signed in) and wants to connect it to their organization, the same way they'd sign in to the web app, rather than only ever being able to join incidents one link at a time.

**Why this priority**: Everything else in this feature — the dashboard, seeing more than one incident, combined settings — depends on the app knowing who the person is and which organization they belong to. Without this, nothing else can exist.

**Independent Test**: Can be fully tested by opening the app with no prior session, choosing to sign in, completing authentication through the organization's normal method, and confirming the app now knows the user's identity and organization — deliverable and demonstrable even before a dashboard exists to show afterward.

**Acceptance Scenarios**:

1. **Given** the app has never been signed in on this machine, **When** the user chooses to sign in, **Then** they are taken through their organization's normal authentication (the same method the web app uses) and return to the app successfully signed in.
2. **Given** the user completes sign-in, **When** they close and reopen the app, **Then** they are still signed in and do not have to authenticate again (until their session naturally expires).
3. **Given** the user is signed in, **When** they choose to sign out, **Then** the app forgets their identity on this machine and returns to the not-signed-in state, without affecting their session anywhere else (the web app, another machine).
4. **Given** the user is offline or their organization's authentication is temporarily unreachable, **When** they attempt to sign in, **Then** the app tells them clearly that sign-in could not be completed and lets them retry, rather than hanging indefinitely.

---

### User Story 2 - See my organization's incidents, postmortems, and team without waiting for a link (Priority: P2)

A signed-in investigator wants to see what's happening across their organization — which incidents are open, which are recent, what past incidents concluded and why, and who's on their team — instead of only being able to join whichever single incident a teammate happened to send them a link for.

**Why this priority**: This is the actual payoff of signing in — it's what turns Edge from "a tool I use only when someone pages me a link" into something that reflects the organization's real, current state, matching what the web app already shows.

**Independent Test**: Can be fully tested by signing in (User Story 1), then confirming the incidents, postmortems, and team directory shown match what the same user sees in the web app, and that selecting an incident opens it as a live war room — deliverable and demonstrable independently of the Settings work in User Story 3.

**Acceptance Scenarios**:

1. **Given** a signed-in user whose organization has open incidents, **When** they view the dashboard, **Then** they see those incidents, matching what they would see signed in to the web app.
2. **Given** a signed-in user selects an incident from the dashboard, **When** they open it, **Then** they enter it as a live war room the same way opening a shared `/j/<code>` link does today.
3. **Given** a signed-in user's organization currently has no open incidents, **When** they view the dashboard, **Then** they see a clear, honest empty state rather than a blank or broken-looking screen.
4. **Given** the app cannot currently reach the organization (offline, a network partition), **When** the user views the dashboard, **Then** they see their most recently known list, clearly marked as possibly out of date, rather than an empty list that reads as "nothing is happening."
5. **Given** a signed-in user, **When** they view postmortems or the team directory, **Then** the content matches what they would see signed in to the web app, at whatever access level they're authorized for.
6. **Given** a user who belongs to more than one organization, **When** they switch which organization is active, **Then** everything on the dashboard (incidents, postmortems, team) updates to reflect the newly active organization only.

---

### User Story 3 - Manage my account and this machine's settings in one place (Priority: P3)

A signed-in investigator wants one settings screen where they can see who they're signed in as and which organization, sign out, and also control how the app behaves on this specific machine (such as whether it starts automatically), rather than hunting across multiple menus.

**Why this priority**: This is real, expected polish for a desktop app people will use daily, but the app is usable and valuable without it — sign-in and the dashboard deliver the core value on their own.

**Independent Test**: Can be fully tested by opening Settings as a signed-in user and confirming both account/organization information and machine-level preferences are present, readable, and changeable — deliverable and demonstrable independently of Users Stories 1-2 having any particular data in them.

**Acceptance Scenarios**:

1. **Given** a signed-in user opens Settings, **When** they view it, **Then** they see who they're signed in as and which organization, separate from and above the settings that only affect this machine.
2. **Given** a user changes a machine-level preference (for example, whether the app starts automatically), **When** they close and reopen Settings, **Then** the change has taken effect and persisted.
3. **Given** a user who is not signed in opens Settings, **When** they view it, **Then** they see an invitation to sign in in place of account information, and machine-level settings remain available regardless.

---

### Edge Cases

- What happens when a user signs in on a machine that is also mid-incident via a directly shared link? (The existing single-incident session must keep working unchanged — signing in is additive, never a replacement for or interruption to it.)
- What happens when a signed-in session expires while the dashboard is open? (The user should be told plainly and offered to sign in again, without losing an incident they separately have open via a direct link.)
- What happens when a user's access to the organization is revoked (e.g., they leave the company) while still signed in on a machine? (The next time the app needs to confirm their standing, they should be signed out rather than continuing to show stale organization data indefinitely.)
- What happens if the user starts sign-in, then closes the app or their browser before finishing? (The app should not appear to hang in a half-signed-in state; a later attempt should start cleanly.)
- What happens on a machine with no default web browser configured? (The user needs a clear explanation of why sign-in can't proceed, not a silent failure.)
- What happens if a user who was only ever a member of one organization is added to a second one while signed in? (The app should offer switching once it learns of the new membership, without requiring a full sign-out/sign-in cycle to discover it.)

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST be able to sign in to their organization from within the desktop app, without needing a separate tool.
- **FR-002**: Sign-in MUST use the organization's own existing authentication method (native account or SSO), the same one the web app and any other existing Landfall client already use — never a second, desktop-specific login system.
- **FR-003**: The app MUST remember a signed-in user across restarts, without requiring them to authenticate again on every launch. The session MUST be long-lived (on the order of weeks, not hours) and refresh quietly while the app is in active use, the way a trusted personal-machine session on a desktop app normally behaves — re-authenticating on every workday is not acceptable for something meant to be the user's daily home surface.
- **FR-004**: Once signed in, users MUST be able to view a dashboard of their organization's data without needing to be sent a link to each item individually. For this feature, that dashboard covers: open and recent incidents, postmortems, and the organization's team/member directory.
- **FR-005**: From the dashboard, users MUST be able to open any incident they are authorized to see and enter it as a live war room.
- **FR-006**: The set of data a user can see on the dashboard MUST match exactly what that same user is authorized to see in the web app for their currently active organization — never more, never less.
- **FR-006a**: A user who belongs to more than one organization MUST have exactly one organization active in the desktop app at a time, with a clear, explicit way to switch which one is active — never a merged, ambiguous multi-organization view.
- **FR-007**: Users MUST be able to sign out, which stops the app from showing organization-wide data on that machine and returns it to today's link-only behavior; signing out on one machine MUST NOT affect the user's session anywhere else.
- **FR-008**: The existing single-incident join-by-link flow and the existing harness-attach flow MUST continue to work exactly as they do today, whether or not the user is signed in.
- **FR-009**: Users MUST be able to view and change settings for their account/organization and for this machine's own app behavior (at minimum: whether the app starts automatically) from one combined settings surface, with the two kinds of settings clearly separated.
- **FR-010**: When the dashboard cannot currently reach the organization, the app MUST show the most recently known data, clearly marked as possibly stale, rather than an empty or broken-looking screen.
- **FR-011**: When a signed-in session expires or the user's access is revoked, the app MUST detect this and return the user to a clear, actionable sign-in prompt rather than continuing to display stale organization data as if it were current.

### Key Entities

- **Organization Session**: Represents a signed-in user's authenticated connection to one of their organizations from one desktop app installation — who they are, which organization is currently active (if they belong to more than one), and how long the session remains valid before they need to sign in again.
- **Dashboard**: The organization-wide view a signed-in user sees for their currently active organization: open and recent incidents, postmortems, and the team/member directory, scoped to what they are authorized to know about.
- **App Settings**: The combined set of account/organization-level preferences (visible identity, active-organization switcher, sign-out) and machine-level preferences (this installation's own behavior) a user manages in one place.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A first-time user can go from opening the app to viewing their organization's dashboard, fully signed in, in under 2 minutes.
- **SC-002**: A returning user, within their session's validity (on the order of weeks), sees their organization's dashboard immediately on opening the app — zero additional sign-in steps, on every normal working day.
- **SC-003**: 100% of the incidents, postmortems, and team directory entries a signed-in user is authorized to see in the web app also appear on the desktop dashboard for their active organization — no gaps between the two surfaces.
- **SC-004**: A user can locate and open a specific active incident from the dashboard in under 15 seconds, without needing a teammate to send them a link.
- **SC-005**: Signing out on one machine has zero effect on that user's session on any other device or on the web app.
- **SC-006**: The existing single-incident link-join and harness-attach flows show no measurable change in success rate or speed after this feature ships — confirming the addition is genuinely additive.
- **SC-007**: A user who belongs to more than one organization can switch their active organization in under 10 seconds, with the entire dashboard reflecting only the newly active organization immediately after.

## Assumptions

- Organization sign-in reuses the identity and authentication the organization already has configured for the web app (native accounts, or SSO/OIDC where the organization uses it) — this feature does not introduce a new login system.
- The existing single-incident join-by-link flow (`/j/<code>`) and the existing per-harness attach flow are unaffected by this feature and require no changes; this work is purely additive.
- Administrative organization-wide surfaces the web app has beyond incidents/postmortems/team (billing, integration configuration, and similar) remain exclusive to the web app — this feature is about *seeing* organization data, not managing it.
- "Team/member directory" means who is in the organization and their role — not member management (inviting, removing, changing roles), which stays a web-only, administrative action.
- A user who chooses not to sign in, or who signs out, can continue using every part of Edge that works today (joining one incident via a link, attaching a harness) with no loss of function.
- The combined Settings screen groups account/organization information together, visually separate from machine-level app preferences, rather than interleaving the two.
