# Feature Specification: On-Call Contact Details at Onboarding

**Feature Branch**: `feat/oncall-contact-details`
**Created**: 2026-10-17
**Status**: Implemented (PR pending) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: Operator, 2026-10-17: "each team member, when he onboards into the tenant, we need to ask him a few things, for example, email and phone number, in order to be able to contact him if he's in schedule."

## Context

Native on-call (`specs/20261017-130858-native-oncall`) puts people on schedules, and pages them by Slack DM, or by their account email when Slack cannot be matched. Landfall knows nothing else about how to reach them: there is no phone number, no time zone, and no preference anywhere. The automatic paging coming next will wake people in the night, so the organization has to know how each person wants to be reached before anyone is put on call.

This feature asks every member, when they join an organization, how to reach them when they are on call. It keeps that answer private to the person and the organization's admins. It also warns admins when someone on a rotation has not given their details.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A new member is asked how to reach them (Priority: P1)

Dana accepts an invitation to Acme. Before she reaches the dashboard, a short step on the invitation page asks: "How should we reach you when you're on call?" It asks for:
- a mobile number with country code;
- her time zone, pre-filled from her browser;
- which way to try first: Slack, email or phone;
- optionally, a second email address.

She can save, or choose "Not now". If she skips, the app reminds her with a small banner until she fills it in. Members who arrive by single sign-on or directory provisioning, and existing members, never see the invitation page. They get a reminder banner in the app linking to Your settings, Contact.

**Why this priority**: This is the request. Without it nobody can be reached by phone, and nobody's preference is known.

**Independent Test**: Accept an invitation as a new user. The contact step appears; save a phone, time zone and order. Reload: no prompt. Create a second user who is provisioned without an invitation and opens the organization: the prompt appears. Choose "Not now": the banner remains on later visits.

**Acceptance Scenarios**:

1. **Given** a person who just became a member by invitation, **When** they finish accepting, **Then** they see the contact step before entering the organization.
2. **Given** a member who joined any other way (created the organization, single sign-on, directory provisioning), or an existing member, without details, **When** they open the organization, **Then** a reminder banner links them to the Contact settings.
3. **Given** a member who chose "Not now", **Then** a dismissible reminder banner shows on later visits until details are saved.
4. **Given** an invalid phone number, **Then** it is rejected with a clear message. Valid numbers are stored in a single international format.
5. **Given** a member who already gave details, **Then** they are never prompted again in that organization.

---

### User Story 2 - Members manage their own details (Priority: P1)

Any member opens "Your settings → Contact" and changes their phone, time zone, order or second email, or removes the phone.

**Why this priority**: Details change, and people must control their own.

**Independent Test**: Edit and remove the phone in Your settings. The saved values come back, and the change is audited without recording the values.

**Acceptance Scenarios**:

1. **Given** a member, **When** they open Your settings → Contact, **Then** they see and can edit only their own details for the current organization.
2. **Given** a member saves a change, **Then** it is stored, and an audit record notes that it changed, without the values.

---

### User Story 3 - Admins see who cannot be reached (Priority: P2)

An admin building a schedule sees a warning next to anyone on a rotation who has not given their contact details, or who prefers phone but has no number. The admin can open a person's contact details when they need to call them.

**Why this priority**: The point is to catch the gap before the night someone has to be paged.

**Independent Test**: Put two members on a layer, one with details and one without. The layer editor and the schedule view flag the second. An admin can view the first member's phone, and that view is audited. A non-admin cannot view anyone else's phone.

**Acceptance Scenarios**:

1. **Given** a person on a schedule or a policy step who has not given contact details, **Then** the schedule view, the layer editor and the policy editor show "has not set contact details" next to their name.
2. **Given** an admin, **When** they open a member's contact details, **Then** they see them, and the access is audited.
3. **Given** a non-admin, **Then** they can see no one's contact details but their own.

---

### User Story 4 - Pages follow the person's preference (Priority: P2)

When Landfall pages someone, it tries their chosen order:
- **Slack** if they are matched in Slack;
- **email** to their account email, then to their second email;
- **phone** is skipped for delivery until a phone provider exists. The room line says so ("phone not yet supported, sent by email").

**Why this priority**: The preference is only useful if paging honours it.

**Independent Test**: A member with order email, Slack is paged by email even when Slack is matched. A member with no saved order keeps today's behaviour (Slack, then email).

**Acceptance Scenarios**:

1. **Given** a saved order, **When** the person is paged, **Then** the first usable method in their order is used, and the page record notes which method was chosen (kinds only).
2. **Given** no saved details, **Then** paging behaves exactly as today.
3. **Given** phone first, **Then** the page goes to the next usable method, and the page record says phone is not yet supported.

---

### Edge Cases

- **Several organizations.** A person in several organizations gives details per organization. One organization never sees another's.
- **Leaving.** When someone leaves the organization, is suspended or is deprovisioned, their contact details for it are deleted. If they come back, they are asked again.
- **Guests and agents** are never prompted. They are not members.
- **Exposure.** The phone number never appears in the war room, the incident timeline, anything an agent reads, analytics, or logs.
- **Time zone** must be a valid time zone. The browser zone is only a suggestion.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Each member MUST be able to save, per organization: a mobile number (validated, stored in international E.164 format), a time zone (IANA), a contact order (any order of slack, email, phone; each at most once), and an optional second email.
- **FR-002**: Every member without saved details MUST be prompted, whatever the path that made them a member. The invitation page shows the full step. Everywhere else a reminder banner shows (never a modal over a live room), and "Not now" hides it for the session. Saving ends the prompting. Guests and agent sessions are never prompted.
- **FR-003**: The invitation acceptance flow MUST include the contact step after its existing steps.
- **FR-004**: Your settings MUST have a Contact section, in the web app and the desktop app.
- **FR-005**: A member's details MUST be readable only by that member and by the organization's admins. Every admin read MUST be audited. No list endpoint may expose phone or second email.
- **FR-006**: Phone, time zone and contact order MUST NOT appear in incident timeline events, agent context, analytics properties or logs. Audit records name the fields that changed, never their values. The second email is the same class of address as the account email: when it is used to deliver a page, it is recorded as the destination, exactly as the account email is today. The contact step says so.
- **FR-007**: Details MUST be deleted in the same step that ends a membership. Today the only such step is directory deprovisioning; any future removal path must use the same erase. A returning member is prompted again.
- **FR-008**: On-call editors and the schedule view MUST flag scheduled people whose details are missing, or whose first choice is phone with no number. The flag is computed server-side and exposes only a reason, never values.
- **FR-009**: Paging MUST follow the person's saved order among the methods Landfall can deliver today (Slack DM, account email, second email), then MUST try any deliverable method missing from their list, in today's order, so nobody becomes unreachable. The order applies to people paged from Landfall's own schedules. People without saved details keep today's order exactly.
- **FR-010**: Phone delivery is out of scope. Where phone is chosen, the page record states it was not yet supported and which method was used instead.

### Key Entities

- **Member contact details**: organization, member, phone, time zone, contact order, second email, prompted/skipped time, updated time. One per member per organization; it ends with the membership.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of new members, by every join path, are prompted on first entry in testing.
- **SC-002**: A member completes the contact step in under 1 minute.
- **SC-003**: In testing, no endpoint returns another member's phone to a non-admin, and no timeline event, analytics property or log line contains a phone number.
- **SC-004**: Admins can see everyone without contact details on a schedule in one view.

## Assumptions

- Phone verification (sending a code) needs an SMS provider, which is not chosen. Numbers are format-checked, not proven to belong to the person.
- The account email counts as an email method. A second email is optional.
- Members are trusted to give their own details. Admins cannot edit someone else's details in this slice, only view them.
- Phone validation uses an adopted library, not a hand-written pattern (Principle I).

## Out of Scope

SMS and voice delivery, phone verification codes, quiet hours, per-urgency preferences, admin editing of others' details, and importing contact data from directories.
