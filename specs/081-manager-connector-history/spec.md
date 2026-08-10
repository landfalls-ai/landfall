# Feature Specification: Manager Connector — Closed-Investigation History & Org-Wide Memory Access

**Feature Branch**: `081-manager-connector-history`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Extend the hosted MCP manager connector (feature 042) so a manager on Claude mobile / Claude desktop / ChatGPT mobile, authenticated via the existing OAuth connector flow into an organization they are a member of, can ask not only about ongoing incidents (already works) but also about the organization's past, already-closed investigations and its accumulated organizational memory. Includes: closed-investigation listing/search with time bounds, a closed-incident brief that leads with resolution/outcome, standalone organizational-memory topic query and summary, the archived-lifecycle defect fix, and ChatGPT alias coverage for the new reads."

## Context — what exists and what is missing (verified by reading the code)

Feature 042 shipped a hosted, OAuth-authenticated, read-only MCP connector: a manager
points Claude mobile/desktop or ChatGPT at their organization's connector address, signs
in with whatever method their organization already uses, and can list **ongoing**
incidents, read status/investigation/brief/decisions for one incident, and (via feature
054) see organizational memory **anchored to that incident's subject**. The gateway is
enabled on the live dev environment.

Four gaps stand between that and "a manager can ask about ongoing *and* past
investigations":

1. **Closed investigations are not discoverable.** The listing capability filters to
   ongoing only; there is no way to ask "what incidents did we have last month?" A
   closed incident is reachable only if the manager already knows its number or a title
   phrase — and even then only if it falls inside the 25-most-recent lookup window.
2. **Organizational memory is reachable only through an incident.** The history
   capability first resolves an incident, then queries memory using that incident's
   title as the topic. A manager asking "have we seen payment-service problems before?"
   with no incident anchor cannot be answered — although the underlying per-topic query
   and org-wide summary already exist server-side, unused by this surface.
3. **A real lifecycle defect**: an incident whose status is `archived` (every first-run
   guided-demo incident ends this way) is classified as *ongoing*, so it appears in the
   ongoing list forever — the first thing a new organization's manager sees is a
   synthetic incident presented as live.
4. **ChatGPT compatibility is dark**: the compatibility aliases exist but are disabled
   in every environment, and the `search` alias covers only incident lookup — none of
   the new history/memory reads.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A manager reviews past incidents (Priority: P1)

A manager connected through their assistant asks "what incidents did we have in the last
30 days?" or "show me recently closed incidents". They get a list of closed/resolved
investigations — human-readable ids, titles, when each started and ended, severity, and
how each was closed out — and can then ask for the full brief of any one of them.

**Why this priority**: This is the core of the request — today the answer is "No ongoing
incidents", which reads as "nothing ever happened here". It is also the prerequisite for
every other past-incident question.

**Independent Test**: Seed an organization with a mix of ongoing, resolved, closed and
archived incidents; connect as a member; ask for closed incidents over a window; verify
the list contains exactly the closed/resolved ones inside the window, newest first, with
no raw identifiers.

**Acceptance Scenarios**:

1. **Given** an organization with 3 closed and 2 ongoing incidents, **When** the manager
   asks for closed incidents, **Then** exactly the 3 closed ones are returned with
   human-readable ids, titles, start/end times, and duration.
2. **Given** a time bound ("last 7 days"), **When** the manager asks, **Then** only
   incidents that closed inside that window are returned.
3. **Given** a closed incident named in a follow-up question, **When** the manager asks
   for its brief, **Then** the brief opens with the outcome — that it is closed, when,
   and how it was closed out — before any investigation detail.
4. **Given** an organization whose only incident is the auto-archived guided-demo
   incident, **When** the manager asks what is ongoing, **Then** the answer is "no
   ongoing incidents" — the archived demo incident is never presented as live.

---

### User Story 2 - A manager asks the organization's memory a question (Priority: P2)

A manager asks "have we had problems with the payments service before?" or "what do we
know about our CDN vendor?" — with **no incident named and none ongoing**. The connector
answers from the organization's accumulated memory (feature 054): matching entries with
their subjects, summaries, confidence labels, and which past incidents each fact came
from — so the manager can follow up on any of those incidents by id.

**Why this priority**: This is the "global knowledge of past investigations" half of the
request. It is P2 only because it depends on the organization having memory entries at
all, whereas Story 1 works from day one.

**Independent Test**: Seed memory entries for two subjects; ask a topic question that
matches one; verify only matching, admitted entries return, with confidence labels and
source incidents given as display ids.

**Acceptance Scenarios**:

1. **Given** memory entries about "payments-api", **When** the manager asks about
   payment problems, **Then** the matching entries return with summaries, confidence
   labels, and source incident display ids.
2. **Given** a topic with no matching memory, **When** the manager asks, **Then** the
   answer clearly states nothing is on record for that topic (not an error).
3. **Given** quarantined or downgraded memory content, **When** any memory read runs,
   **Then** that content is excluded exactly as it is on every other surface.
4. **Given** a manager asking "what does the organization know?" broadly, **When** they
   request the memory overview, **Then** they get the org-wide summary shape that
   already exists (entry counts by status, notable subjects) — not a dump of all entries.

---

### User Story 3 - The same questions work from ChatGPT (Priority: P3)

A manager whose assistant is ChatGPT (which requires the `search`/`fetch` capability
names) can discover past incidents and read briefs through those aliases: `search`
covers closed investigations and memory topics, `fetch` returns the right brief for
either lifecycle.

**Why this priority**: The user's goal names both clients, but the alias layer is a
compatibility veneer over Stories 1–2; nothing new is exposed through it.

**Independent Test**: With compatibility enabled, call `search` with a phrase matching a
closed incident and a memory subject; verify both kinds of results appear; `fetch` on a
closed incident returns the outcome-first brief.

**Acceptance Scenarios**:

1. **Given** compatibility on, **When** `search` is called with a phrase matching a
   closed incident, **Then** the result includes it with its lifecycle.
2. **Given** compatibility off, **When** either alias is called, **Then** the refusal is
   identical to an unknown capability (unchanged from today).

---

### User Story 4 - A prospective customer can discover the connector (Priority: P3)

A person evaluating Landfall finds, on the public docs site, a setup guide for the
manager connector — how to point Claude mobile/desktop or ChatGPT at their
organization, sign in, and what questions it can answer (ongoing incidents, past
investigations, organizational memory) — and the marketing site names the capability
among Landfall's features.

**Why this priority**: Constitution v1.1.0 (2026-08-10): an externally-facing
integration is not Done without a customer-facing docs-site guide; and the connector's
manager story was previously invisible on the marketing site. Same precedent as
054's Story 8 and 079's docs guide.

**Independent Test**: The docs site builds with a "Manager connector" page reachable
from the sidebar and index; the marketing features section includes the capability.

**Acceptance Scenarios**:

1. **Given** the docs site, **When** a visitor opens the integrations section, **Then**
   a manager-connector guide explains connecting each client and lists the questions it
   answers, including past incidents and organizational memory.
2. **Given** the marketing site's features section, **When** a visitor reads it,
   **Then** the manager-on-mobile capability is represented in the site's existing
   voice, with no new visual language.

---

### Edge Cases

- An organization with hundreds of closed incidents: listing is bounded and says so
  ("showing the most recent N; narrow the time window"), never unbounded.
- A phrase that matches both an ongoing and a closed incident keeps today's behavior
  (prefer the ongoing one) — but a query *explicitly about closed incidents* must not
  be silently redirected to an ongoing one.
- An incident-scoped connection (grant pinned to one incident) asking for history or
  memory: sees only what it could already see — the pinned incident — and memory reads
  are refused or scoped identically to the existing incident-anchored history read; the
  refusal must not reveal whether other incidents or memory entries exist.
- A closed incident older than the current 25-row lookup window, referenced by exact
  number: must resolve (the window applies to browsing, not to exact-reference lookup).
- Time bounds the assistant supplies in natural units ("last month"): the capability
  accepts a bounded structured form (days back, or explicit range) — parsing natural
  language stays the assistant's job, never the connector's.
- Statuses that are none of ongoing/resolved/closed/archived (free-text): remain
  classified honestly as ongoing (today's posture), and the classification change for
  `archived` must not reclassify anything else.

## Requirements *(mandatory)*

### Functional Requirements

**Closed-investigation discovery (Story 1)**

- **FR-001**: The connector MUST offer a read that lists an organization's
  closed/resolved investigations — human-readable id, title, severity (if any), start
  time, close time, duration, and how it was closed out — newest-closed first.
- **FR-002**: That read MUST accept an optional bounded time window (a number of days
  back and/or an explicit from/to range) and MUST apply it to the close time.
- **FR-003**: The result MUST be bounded (a fixed maximum per response) and MUST state
  when more results exist beyond the bound, inviting a narrower window.
- **FR-004**: An incident whose recorded status is `archived` MUST be classified as not
  ongoing. It MUST NOT appear in the ongoing list. Whether archived incidents appear in
  the closed list is a presentation decision: they MUST be distinguishable from
  humanly-closed incidents (the guided-demo incident is synthetic and should not read
  as a real past outage).
- **FR-005**: An exact reference (number or display id) to any incident of the
  organization MUST resolve regardless of how many incidents the organization has —
  the browsing window bound MUST NOT apply to exact-reference resolution.
- **FR-006**: Every existing per-incident read (status, summary, shared context, brief,
  decisions, history) MUST keep working when the resolved incident is closed; the
  manager brief for a closed incident MUST lead with the outcome (closed, when, how)
  before investigation detail.

**Org-wide memory access (Story 2)**

- **FR-007**: The connector MUST offer a read that queries organizational memory by a
  caller-supplied topic, with no incident anchor, returning matching entries (subject,
  title, summary, confidence, source incidents as display ids).
- **FR-008**: The connector MUST offer a read that returns the organization's memory
  overview (the org-wide summary shape that already exists server-side), never a full
  entry dump.
- **FR-009**: Both memory reads MUST exclude quarantined and downgraded-hidden content
  via the same admission chokepoint every other memory consumer uses — no second trust
  judgment.
- **FR-010**: Both memory reads MUST be best-effort in the same sense as the existing
  incident-anchored history read: a memory-store failure yields an honest empty result
  with a note, never a connector error.

**Unchanged guarantees (all stories)**

- **FR-011**: Every new capability MUST be read-only, advertised through the single
  existing capability catalog, and MUST NOT widen the write gate: the set of
  non-read-only capabilities remains exactly `acknowledge_incident`.
- **FR-012**: Every new capability MUST enforce the existing per-request scope
  resolution (connector-family token, live grant, path-org match, active membership,
  scope check) with no new code path around it.
- **FR-013**: No response from any new capability may contain a raw incident or entry
  identifier — display ids only, exactly as the existing reads.
- **FR-014**: An incident-scoped grant MUST NOT gain reach through the new reads: closed
  listing shows at most the pinned incident, and memory reads under an incident-scoped
  grant are limited to the pinned incident's subjects (the existing incident-anchored
  behavior); refusals stay byte-identical to existing refusal shapes.
- **FR-015**: All new reads are tenant-scoped to the grant's organization; nothing is
  readable across organizations. "Global" in this feature always means "org-wide",
  never cross-tenant.

**ChatGPT compatibility (Story 3)**

- **FR-016**: The `search` alias, when compatibility is enabled, MUST additionally
  surface closed investigations (already covered by lookup) and memory-topic matches
  for the query, labeled by kind; `fetch` MUST return the outcome-first brief for a
  closed incident. The aliases MUST continue to expose nothing beyond the named
  capabilities.
- **FR-017**: Compatibility remains a deployment flag; when off, aliases behave exactly
  as today (unknown capability).

**Public surfacing (Story 4 — constitution v1.1.0)**

- **FR-018**: The public docs site MUST carry a customer-facing manager-connector setup
  guide — page, route, and navigation/index entry — covering how to connect Claude
  mobile, Claude desktop, and ChatGPT, how sign-in works, and what can be asked,
  including past investigations and organizational memory.
- **FR-019**: The marketing site's features section MUST represent the
  manager-on-mobile capability, reusing the existing design system and copy voice with
  no new visual language.

### Key Entities

- **Closed investigation (view)**: a past incident as a manager sees it — display id,
  title, severity, started/closed timestamps, duration, closure note. A projection of
  existing event-sourced incident state; no new stored entity.
- **Memory topic match (view)**: an organizational-memory entry matched to a topic —
  subject key, title, summary, confidence label, source incident display ids. A
  projection of the existing 054 memory entries; no new stored entity.
- **Memory overview (view)**: the existing org-wide memory summary shape (counts,
  notable subjects), surfaced verbatim through the connector.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A manager can go from "what happened last month?" to reading a specific
  closed incident's outcome-first brief in at most 2 tool calls.
- **SC-002**: 100% of closed/resolved incidents inside a requested window (up to the
  stated bound) appear in the closed listing; 0 ongoing or cross-tenant incidents ever
  appear in it.
- **SC-003**: An auto-archived guided-demo incident appears in the ongoing list of 0
  organizations (today: every organization that completed the guided demo).
- **SC-004**: A topic question with matching memory returns those entries with
  confidence labels and source incidents in 1 tool call; a topic with no matches
  returns an explicit "nothing on record" in 1 tool call.
- **SC-005**: 0 raw identifiers in any new response shape (verified the same way 042
  verifies it today).
- **SC-006**: 0 quarantined/downgraded-hidden memory content in any connector response.
- **SC-007**: The write-gate invariant holds unchanged: exactly 1 non-read-only
  capability exists after this feature, same as before it.
- **SC-008**: With compatibility enabled, a ChatGPT-shaped client using only
  `search`/`fetch` can complete the Story 1 journey (find a closed incident, read its
  brief) — verified against the alias contract in tests.
- **SC-009**: All existing 042 connector tests pass unmodified except where an assertion
  encodes the archived-classified-as-ongoing defect being fixed.

## Assumptions

- "Global investigations that were already closed" means **org-wide within the
  manager's organization** — cross-organization reads are out of the question under the
  platform's tenancy model, and nothing here weakens that.
- The organizational-memory feature (054) is the system of record for cross-incident
  knowledge; this feature surfaces it and deliberately does not build a second
  retrieval mechanism (no embeddings, no new index) — the existing per-topic relevance
  query and org summary are reused as-is.
- The closed-incident brief reuses the existing brief projection with a reordered/
  augmented outcome section — no model call, deterministic, same confidence discipline.
- Live verification against real clients (Claude mobile/desktop, ChatGPT mobile)
  remains an operator activity with a phone, tracked by feature 042's still-open
  runbook (its §6 client matrix and T059–T067); this feature adds the missing
  capabilities those sessions need but does not itself discharge the live matrix.
- Enabling ChatGPT compatibility on the live environment is a deployment decision taken
  with the operator at rollout, not silently by this feature.
- No new tables, no migration, no new external dependency: everything reads existing
  event-sourced incident state and existing memory tables through existing services.

## Out of Scope

- Any write capability beyond the existing acknowledgement.
- Cross-organization or portfolio-level views (a person in many orgs connects per-org).
- Semantic/embedding search over memory or incidents (054's keyword-relevance posture
  is inherited deliberately).
- Postmortem document retrieval as a distinct artifact (the outcome-first brief covers
  the manager's question; artifact download over MCP is a separate concern).
- Changing the OAuth/grant model, scopes, TTLs, or consent flow in any way.
- Discharging 042's live three-client verification matrix (operator task, tracked
  there).
