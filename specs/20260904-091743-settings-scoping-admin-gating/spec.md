# Feature Specification: Organization Settings for Admins, Personal Settings for Members

**Feature Branch**: `20260904-091743-settings-scoping-admin-gating`
**Created**: 2026-09-04
**Status**: Draft
**Input**: User description: "Make sure org-level settings live at the org level and user settings stay at the user level. Only admins can access the org-level settings (security audit logs and exporting, SSO config, other vetting config, etc.)."

## Current State and Motivation

The organization's Settings page (General, Members, Security & SSO, Billing, Governance,
Workflows, Beacon) is shown to every member. The server already refuses a non-admin's writes on
almost every organization-level setting (SSO, identity provider, domain claims, guest join,
governance, admission policy, integrations, escalation configuration, agent definition, ingest
tokens, SCIM, voice retention), but the web app does not know that: a member sees every tab, every
form and every Save button, and learns they are not allowed only when a save comes back as an
error. Some panels read a setting any member may see and then present a control only an admin can
use, which reads as broken rather than as scoped.

Two kinds of settings are also mixed on one screen. The Security & SSO tab holds the
organization's identity provider, domain claims and SSO policy (organization-level, admin) next to
the signed-in member's own connected assistants and API keys (personal credentials that belong to
the member, not the organization). Meanwhile the member's actual personal settings (display name,
theme) live in a small profile dialog opened from the rail, so a member has personal settings in
two unrelated places, one of them inside an organization page.

Finally, the audit log, which the platform records for every security-relevant action, has no
reading surface at all: the only client that reads it is an integration panel that filters it for
its own events. An owner or admin cannot review or export their organization's audit trail from the
product, although the server already restricts the query to owners and admins.

This feature draws the line the operator asked for:

- **Organization settings** are one area, reachable and usable only by an organization's owners
  and admins, and it gains the **Audit log** with export.
- **Personal settings** are the member's own area, reachable by every member, and it takes in the
  personal credentials that were sitting inside the organization page.
- A member who is not an admin sees no organization settings entry at all, and a direct link to
  one shows a clear "organization settings are managed by your admins" page rather than a form.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A member manages only their own settings (Priority: P1)

A member who is not an admin opens Landfall. The rail offers "Your settings" and no organization
Settings entry. In Your settings they can change their display name and theme, connect or
disconnect their own coding assistants, and create or revoke their own API keys. A direct link to
the organization Settings page shows a short explanation and the names of their admins, never a
form.

**Why this priority**: it is the line the operator drew, and it removes the misleading experience
of forms a member cannot save.

**Independent Test**: sign in as a member: the rail has no organization Settings entry; Your
settings shows Profile, Connected assistants, API keys; visiting the organization Settings URL shows
the "managed by your admins" page; every organization-settings request from that session is
refused by the server.

**Acceptance Scenarios**:

1. **Given** a member who is not an owner or admin, **When** they open any page, **Then** the rail
   shows "Your settings" and does not show the organization "Settings" entry.
2. **Given** that member, **When** they open Your settings, **Then** they see Profile (display
   name, email, theme), Connected assistants and API keys, each fully usable.
3. **Given** that member, **When** they open the organization Settings URL directly (any tab),
   **Then** they see a page saying organization settings are managed by the organization's admins,
   listing the admins' display names, with no form and no Save control.
4. **Given** that member's session, **When** any organization-level settings read or write is
   attempted (SSO, identity provider, domains, guest join, governance, admission policy, workflows,
   Beacon instructions, integrations, ingest token, audit log), **Then** the server refuses it; the
   refusals the platform records today (the audit log read and export, invitations, the admins
   list) stay recorded, and a refusal by the permission guard itself is not (recording guard
   denials platform-wide is its own change, out of scope here).
5. **Given** a member who is an admin of one organization and a plain member of another, **When**
   they switch organizations, **Then** the rail entry and the Settings page follow the role in the
   organization they are in.

---

### User Story 2 - An admin manages organization settings in one place (Priority: P1)

An owner or admin sees the organization Settings entry. Its tabs hold only organization-level
matters: General, Members, Security & SSO (identity provider, domain claims, SSO policy), Billing,
Governance, Workflows, Beacon, and the new Audit log. Personal credentials are no longer there.

**Why this priority**: the organization area must be coherent for the people who use it, and the
personal items have to leave it for the member story to make sense.

**Independent Test**: sign in as an admin: the rail shows both entries; the organization Settings
tabs are as listed; the Security & SSO tab has no connected-assistants or API-keys section; the
same admin's Your settings has them.

**Acceptance Scenarios**:

1. **Given** an owner or admin, **When** they open Settings, **Then** the tabs are General,
   Members, Security & SSO, Billing, Governance, Workflows, Beacon, Audit log.
2. **Given** the Security & SSO tab, **When** an admin reads it, **Then** it contains the identity
   provider, domain claims and SSO policy only; a short note points to Your settings for personal
   credentials.
3. **Given** an admin, **When** they open Your settings, **Then** it holds the same Profile,
   Connected assistants and API keys a plain member has.
4. **Given** an organization setting whose server rule already limits it to admins, **When** an
   admin saves it, **Then** it behaves exactly as today.

---

### User Story 3 - An admin reviews and exports the audit log (Priority: P1)

An owner or admin opens Settings → Audit log, filters by time range, actor and outcome, reads the
entries (who did what to which target, when, allowed or denied), and exports the filtered result as
a CSV or JSON file. Exporting is itself recorded in the audit log.

**Why this priority**: the operator named it explicitly, the record already exists on the server,
and reviewing security events is the reason an audit log is kept.

**Independent Test**: as an admin, open the Audit log tab, filter to the last 7 days and outcome
"denied", see the matching entries, export as CSV, open the file and find the same entries; the
export appears as a new entry in the log. As a member, the tab is absent and the export request is
refused.

**Acceptance Scenarios**:

1. **Given** an admin on the Audit log tab, **When** it loads, **Then** entries are listed newest
   first with time, actor (display name and type), action, target, outcome, and a way to load more.
2. **Given** the list, **When** the admin sets a time range, an actor, an outcome or an incident
   filter, **Then** the list reflects the filter and the filter is visible in the address so it can
   be shared with another admin.
3. **Given** a filtered list, **When** the admin exports as CSV or JSON, **Then** a file with those
   entries downloads, and the export (format, filter, entry count) is recorded in the audit log
   with the admin as actor.
4. **Given** a member who is not an admin, **When** they request the audit log or an export by
   any means, **Then** the server refuses and records the refusal.
5. **Given** an export larger than the page size, **When** the admin exports, **Then** the file
   contains every entry matching the filter up to a stated maximum, and the page says so when the
   maximum was hit.

---

### Edge Cases

- An owner is an admin for every purpose here; no separate owner-only surface is introduced.
- A member promoted to admin while signed in sees the organization Settings entry after the next
  organization read, without signing out.
- An admin demoted to member while on the Settings page: the next save is refused by the server,
  and the page switches to the "managed by your admins" view on its next role read.
- A guest or an edge/companion session never sees either settings area.
- Organization-level settings that any member may legitimately read today (the Beacon default
  instructions, the guest-join state shown in a room, governance mode shown in the Context tab)
  keep those read surfaces where they are; only the settings area itself is admin-only.
- The API keys and connected assistants a member created while they sat under the organization tab
  are unchanged; only the page they are managed from moves.
- The audit log export is capped and paged; an admin who needs more narrows the filter.

## Requirements *(mandatory)*

### Functional Requirements

**Scope and access**

- **FR-001**: The web app MUST show the organization Settings entry and page only to owners and
  admins of the current organization, determined from the organization membership the app already
  reads at sign-in and on organization switch.
- **FR-002**: A member who is not an admin who reaches an organization Settings address MUST see
  an explanation page naming the organization's admins, with no settings form.
- **FR-003**: Every organization-level settings read and write MUST be refused by the server for a
  non-admin session. Refusals that go through a service-level admin check (audit read and export,
  the admins list, invitations) MUST be recorded in the audit log, as the audit read is today;
  refusals by the permission guard are not recorded (a platform-wide change, out of scope). Where a
  route today admits any member for a read that only the settings area uses, it MUST be tightened
  to admins.
- **FR-004**: The organization Settings tabs MUST contain organization-level matters only:
  General, Members, Security & SSO (identity provider, domain claims, SSO policy), Billing,
  Governance, Workflows, Beacon, Audit log.

**Personal settings**

- **FR-005**: Every member MUST have a personal settings area, reachable from the rail as "Your
  settings", holding Profile (display name, email, theme), Connected assistants and API keys.
- **FR-006**: Connected assistants and API keys MUST move out of the organization Security & SSO
  tab into the personal area; their behavior and data MUST be unchanged, and the Security & SSO tab
  MUST point to the personal area for them.
- **FR-007**: The personal area MUST show the member's role in the current organization, using
  the organization's actual role names (owner, admin, billing admin, responder, viewer).

**Audit log**

- **FR-008**: The organization Settings MUST include an Audit log tab for owners and admins,
  listing entries newest first with time, actor display name and type, action, target and outcome,
  with paging.
- **FR-009**: The Audit log MUST filter by time range, actor, outcome and incident, with the filter
  reflected in the page address.
- **FR-010**: An admin MUST be able to export the filtered audit log as CSV or JSON, up to a stated
  maximum number of entries, and each export MUST be recorded in the audit log with the format,
  filter and entry count.
- **FR-011**: Audit log reads and exports MUST be refused for non-admin sessions and the refusal
  recorded (the existing service-level check).

**Documentation**

- **FR-012**: The docs site MUST describe the two settings areas and who can reach each, and the
  Audit log with its export, under the existing administration or security documentation.

### Key Entities

- **Organization role**: the organization's seeded roles are owner, admin, billing admin,
  responder and viewer; a membership may also carry no role. Owner and admin are "admins" for
  this feature; everyone else is a member.
- **Organization setting**: any configuration owned by the organization (identity, sign-in,
  guests, governance, workflows, agent instructions, integrations, ingest tokens, billing,
  members, audit).
- **Personal setting**: display name, theme, the member's connected assistants, the member's API
  keys.
- **Audit entry**: time, actor type and id (with display name resolved for people), action,
  target type and id, outcome, optional incident.
- **Audit export**: format, filter, entry count, cap, recorded as an audit entry.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A non-admin member cannot reach any organization settings form through the UI, and
  every organization-settings route refuses their session: verified by a browser walkthrough and by
  automated tests that probe each route as a member (a responder in the tests).
- **SC-002**: An admin completes the same organization settings tasks as before with no change in
  outcome, and finds connected assistants and API keys under Your settings within one click.
- **SC-003**: An admin reviews the last 7 days of denied actions and exports them in under one
  minute; the export contains exactly the filtered entries and appears in the log.
- **SC-004**: Zero organization-level settings routes remain readable by a plain member session
  after the change, verified by a structural test over the controllers.

## Assumptions

- Roles stay as they are (owner, admin, billing admin, responder, viewer, from the organization's
  role table; a membership may carry no role); no new role.
- "Admin" in the UI means owner or admin, matching the server's existing owner/admin rule for
  invitations and the audit query. A billing admin who is not an owner or admin keeps the server
  rights they have today (subscription changes) but does not see the organization Settings area;
  recorded as accepted under the standing no-billing-work rule.
- The audit log's contents and retention are unchanged; this feature adds reading, filtering and
  export, plus recording the export itself.
- Export is a server-produced file (CSV or JSON) fetched by the browser; the cap is a fixed,
  documented number per export.
- The organization Members tab (invitations) already refuses non-admins on the server and stays
  under the organization area.
- Guest and companion (edge) sessions never see either area; the role read is skipped for them.
- Billing stays under the organization area, admin-only, with no other change (standing rule: no
  billing or payment work).
