# Feature Specification: A Global, Org-Agnostic Connector Entry Point

**Feature Branch**: `086-global-connector-entry`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Create an official connector to the Claude connector directory, so when a user installs it they authenticate and it resolves their organization." Confirmed direction (asked directly, since it is a genuine architecture fork): a single global URL, with the organization resolved *after* sign-in via an org picker — not a redirect gateway to today's per-org URLs, and not staying with per-org-only URLs.

## Context — what exists and what this closes (verified by reading the code)

Feature 042 built a real, working OAuth-authenticated MCP connector. It is not addressable by a
directory listing today, for one specific, structural reason: **every connector URL names an
organization in its path** (`/o/{slug}/mcp`, or `/o/{slug}/i/{number}/mcp` for one incident). A
person adds Landfall today by pasting *their own organization's* address, copied from
**Settings → Connected assistants** or shared from inside a war room. A connector directory has no
way to know that address in advance — it stores exactly **one** URL for every installer, the same
way any other listed connector does.

Three things already in place make this smaller than it looks:

1. **`GET /me/organizations`** (feature 037) already returns the signed-in caller's own
   memberships — `{slug, name, role}[]` — everything an org picker needs, with no enumeration risk
   (it is the caller's own list, session-scoped). No new endpoint.
2. **A native (email+password) session already spans every organization its owner belongs to**
   (`libs/auth/src/org-pin.ts`: "a native session legitimately spans every organization its owner
   belongs to, and is constrained by membership + policy checks instead"). Only a tenant-OIDC
   session is pinned (`tid`) to one organization. This is exactly why the org can't be inferred
   from the session alone for most people — and exactly why an explicit picker step is the correct
   design, not a shortcut around one.
3. **The consent screen already re-verifies active membership server-side**, independent of
   anything the client or the envelope claims (`mcp-gateway.controller.ts`'s `consentDecision`).
   That existing discipline is what makes trusting a client-supplied organization choice safe: the
   choice is just a hint until the server re-checks it.

What is genuinely new: the OAuth `authorize()` call today receives a `resource` parameter that
**always** names an organization, and builds a consent envelope pinned to that organization before
the person has signed in. A directory-installed connector's `resource` names nothing but Landfall
itself — so the organization has to be chosen **after** sign-in, on the consent screen, from the
list `GET /me/organizations` already provides.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Install once, connect to your organization (Priority: P1)

Someone finds Landfall in their assistant's connector directory and installs it — no URL to find,
copy, or paste. They are sent to sign in to Landfall however their organization already requires,
then asked to approve the connection for **the organization they belong to** — automatically, if
they belong to exactly one; by picking, if they belong to more than one. From then on the
connection behaves exactly like any other connector session (042): read-only, org-scoped, revocable
from Landfall.

**Why this priority**: This is the entire point of a directory listing — a stranger to Landfall's
URL scheme can still connect, because the connector, not the person, resolves the org.

**Independent Test**: Install through the global address with a fresh account belonging to zero,
one, and several organizations; verify the correct outcome for each (a clear "you belong to no
organization yet" state, silent auto-selection, and an explicit picker, respectively) and that the
resulting connection can read only the picked organization's incidents.

**Acceptance Scenarios**:

1. **Given** a person who is an active member of exactly one organization, **When** they install
   through the global connector address and approve, **Then** the connection is scoped to that
   organization with no picker shown.
2. **Given** a person who is an active member of three organizations, **When** they reach the
   consent screen, **Then** they see all three and must pick exactly one before approving; the
   resulting connection reaches only the picked organization.
3. **Given** a person who belongs to no organization, **When** they reach the consent screen,
   **Then** they see an explicit "you don't belong to an organization yet" state and cannot
   approve a connection to nothing.
4. **Given** a connection made through the global address, **When** the person later asks the
   assistant about an organization they picked against, **Then** the answers are identical in
   shape and content to a connection made the existing per-org way (042/081) — this is the same
   connector, reached by a second door.
5. **Given** a connection whose token was minted for the global resource, **When** it is presented
   at a specific organization's per-org URL (or vice versa), **Then** it is refused exactly as a
   credential for the wrong resource already is (existing resource-binding behavior, unchanged).

---

### User Story 2 - The existing per-org and incident-scoped ways to connect are untouched (Priority: P1)

A manager sharing one incident from inside the war room, or an admin copying their organization's
address from Settings, sees no change at all: same URLs, same consent screen, same behavior.

**Why this priority**: The global entry point is a second door, not a replacement. Nothing about
042's or 081's shipped behavior may regress.

**Independent Test**: Run the full existing 042 connector integration suite unmodified; it must
pass without a single assertion changed.

**Acceptance Scenarios**:

1. **Given** the existing "Connect an assistant to this incident" action in the war room, **When**
   it is used exactly as before, **Then** the resulting URL, consent screen, and connection scope
   are byte-identical to today.
2. **Given** the existing per-org URL from Settings → Connected assistants, **When** it is added to
   an assistant, **Then** nothing about the flow changes — no org picker appears, because the
   organization is already named in the URL.

---

### Edge Cases

- A person approves the global connection while signed in with a session that IS org-pinned
  (tenant-OIDC, `tid` present): the picker is skipped and that one organization is used — showing a
  picker would be presenting a false choice, since a pinned session cannot act on any other org
  anyway.
- A person picks an organization on the consent screen that they are (or have since become) not an
  active member of by the time they approve: refused with the same "authentication failed" shape
  membership re-verification already produces — never a different error that would leak whether the
  organization exists.
- A person opens the global connector's consent screen, then their membership changes (removed from
  an org, added to another) before they approve: the picker's list is not re-fetched mid-flow in
  this increment; approving against a since-changed membership fails the server-side re-check
  exactly as above — safe, if momentarily surprising, and documented as a known limitation rather
  than solved.
- The global address is requested with an `mcp:ack` scope: the same default-unchecked, separately
  itemized checkbox as today — nothing about consent granularity changes because the organization
  is picked later.
- A directory installer never completes the org picker (closes the tab): no code is minted, no
  grant exists — identical to abandoning the existing per-org consent screen today.

## Requirements *(mandatory)*

### Functional Requirements

**The global entry point**

- **FR-001**: The connector MUST expose one additional, organization-agnostic resource address
  alongside the existing per-org and per-incident ones. It MUST NOT replace or change either
  existing address.
- **FR-002**: `authorize()` MUST accept this global resource, MUST NOT require an organization to
  be named for it, and MUST 302 the caller into Landfall's ordinary sign-in exactly as it does
  today for the per-org case — the identity provider decision remains entirely delegated (043).
- **FR-003**: Discovery (RFC 8414 authorization-server metadata, RFC 9728 protected-resource
  metadata) MUST cover the global resource in the same shapes already served for the per-org one.

**Organization resolution — after sign-in, never before**

- **FR-004**: Once signed in, the consent screen MUST resolve which organization(s) the person may
  connect to using their own existing memberships (`GET /me/organizations`) — never a new
  enumeration surface, never a guess.
- **FR-005**: Exactly one active membership MUST auto-select with no picker shown. More than one
  MUST require an explicit pick before approval is possible. Zero MUST show an explicit, honest
  "not a member of an organization" state that cannot proceed to approval.
- **FR-006**: An org-pinned (tenant-OIDC) session MUST use its pinned organization directly, with
  no picker, regardless of any other memberships that session's owner may hold outside that pin.
- **FR-007**: Whatever organization is resolved MUST be **re-verified server-side as an active
  membership** before a code is minted — a client-supplied or client-remembered choice is a hint,
  never a decision, exactly matching the trust model the existing per-org consent decision already
  uses.
- **FR-008**: A client-supplied organization choice submitted alongside a consent envelope that
  ALREADY names an organization (the existing per-org/incident case) MUST be ignored — the
  envelope's own binding is authoritative and MUST NOT be overridable by anything the client posts.

**Everything else stays the same connector**

- **FR-009**: A connection made through the global entry point MUST be indistinguishable in
  capability, scope enforcement, response shape, revocation, and audit from a connection made the
  existing per-org way, once the organization is resolved — same grant model, same
  `McpGrant`/token machinery, same "Connected assistants" list and revoke action.
- **FR-010**: Resource binding MUST hold across both address families: a credential minted for the
  global resource MUST be refused at any per-org or incident-scoped address, and vice versa —
  the existing per-request resource-equality check, extended to a new resource string, not a new
  mechanism.
- **FR-011**: The kill switch remains `MCP_GATEWAY_ENABLED` — no new flag. When the gateway is
  disabled, the global address 404s exactly as every other connector route does today.

### Key Entities

- No new stored entity. `McpAuthorizationCode`/`McpGrant` already store `resource` as free text and
  already carry `tenantId`; the global flow populates the same columns with the global resource
  string and a tenant id resolved one step later than the per-org flow resolves it. Zero migrations.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person belonging to exactly one organization goes from "open the global address" to
  an approved, working connection in the same number of screens as today's per-org flow (sign-in +
  one consent screen) — the picker adds a screen only when there is a real choice to make.
- **SC-002**: 100% of the existing 042 connector integration suite passes with zero assertions
  changed (User Story 2's independent test).
- **SC-003**: 0 cross-organization or cross-resource leakage: every combination of
  {global, per-org, incident-scoped} resource × {global, per-org, incident-scoped} token is
  refused except the matching pair — asserted as an explicit battery, not inferred from the
  existing per-org cases alone.
- **SC-004**: 0 new enumeration surfaces: the org picker's population is provably always a subset
  of the caller's own active memberships, for every account shape tested (0, 1, many; native and
  tenant-OIDC).
- **SC-005**: A membership re-check refusal (FR-007) and an unknown-organization refusal are
  byte-identical, exactly as the existing per-org refusal battery already asserts for its own
  cases (FR-011 of 042, held here for the new path too).

## Assumptions

- The global resource address's exact path is an implementation choice for planning (a natural
  candidate is the connector's existing base with no `/o/{slug}` segment) — not a business decision
  needing sign-off, since it is never hand-typed by an end user; the directory stores it once.
- The org picker lives on the existing consent screen (`ConnectAssistantPage`) as an added step
  when the organization is not yet known, reusing its existing session/sign-in gating — no new
  page, no new route in the SPA's sense.
- No change to `resolveAuthBranch`, tenant-OIDC, or any sign-in mechanism (043/045) — this feature
  only changes **when** the organization is chosen relative to sign-in for the connector flow
  specifically, never how a person authenticates.
- Submitting Landfall to Anthropic's (or OpenAI's) actual connector directory — branding assets, a
  listing description, a privacy policy and terms-of-service URL (neither exists on the site
  today), a production-grade hosting decision (the live environment today is `dev`, explicitly
  documented elsewhere as an interim evaluation environment), and the review/approval process
  itself — is an external, non-engineering process this feature does not perform. This spec builds
  the technical prerequisite a listing would need; it does not submit one.

## Out of Scope

- Actually registering/submitting a listing with any assistant vendor's connector directory.
- Any legal/marketing asset (privacy policy, terms of service, listing copy, icon) beyond what
  already exists.
- Deciding or provisioning a production hosting environment for the listing to point at.
- Any change to which identity providers or sign-in branches exist.
- A "remember my last organization" convenience for repeat global-address connections beyond
  ordinary session behavior (a possible follow-up, not required for a working listing).
