# Feature Specification: Grandbo Context Lake Explorer

**Feature Branch**: `20260818-180433-grandbo-context-lake-explorer`
**Created**: 2026-08-18
**Status**: Draft
**Input**: User description: "Grandbo Context Lake Explorer — give the org a first-class front door into Org Memory (feature 054's 'second brain'), branded as Grandbo." Source: monday.com epic 3170321724 ("Epics" board), 4 linked tasks (3170309249, 3170318900, 3170319150, 3170336506) on the "Tasks" board.

## Why now

Feature 054 (Org Memory) already does the hard part: it extracts corroborated facts from closed incidents into a tenant-isolated, event-sourced memory, lets the investigating agent cite it mid-investigation, and lets an admin correct or delete an entry. What it does not have is a front door. Today the entire surface is `OrgMemoryPanel.tsx` — one flat, unpaginated, chronological list, one tab among many under Org Settings. An org with real incident history has no way to search it, no way to see it grouped by the service or subject it actually concerns, and no way to tell whether any of it has ever mattered to a later investigation. Marketing already personifies this capability as **Grandbo** ("the org remembers what already went wrong and gives good advice"); the product has no page that lives up to that.

This is a discoverability and interaction epic on top of already-shipped, already-trustworthy data. It does not touch extraction, corroboration, or quarantine — those rules are 054's and stay exactly as they are.

## Clarifications

### Session 2026-08-18

- Q: Story 4's "cited in" backlinks — should this include only the investigating agent's automatic citations (054 Story 2), or also human Q&A in chat (054 Story 3, "has this happened before?")? → A: Agent investigation citations only. Note (per review of `apps/core-api/src/org-memory/org-memory-read.service.ts`, feature 054 R14): both the diagnosis agent (Story 2) and the chat-reactive lookup (Story 3) call through the *same* shared `OrgMemoryReadService.findRelevant()` read seam ("no story below implements a second one"). Recording a citation therefore cannot live inside that shared method without capturing both consumers — it must be written at the diagnosis-agent call site specifically (`diagnosis.service.ts`), not the shared read service, to keep this epic's scope to investigation citations only. This is planning guidance, not a spec-level requirement change.
- Q: Story 2's search/filter/group — is client-side filtering over the org's already-loaded entries sufficient, or does it need a server-side search endpoint (pagination, indexed query)? → A: Client-side filtering over the full entry list already returned by the existing admin/list read path (`OrgMemoryReadService.listAllForAdmin` / `listActiveEntries`) — no new paginated or indexed backend search endpoint in this epic.
- Q: Story 3's manual-entry form — how does an admin pick the entry's subject? → A: Pick `subject_type` from feature 054's existing fixed enum (`service` / `dependency` / `alert_pattern` / `vendor` / `runbook` / `other`) plus a free-text `subject_key`, reusing 054's existing `(subject_type, subject_key)` vocabulary rather than introducing a new one.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Grandbo gets a first-class home (Priority: P1)

As an org member, I want organizational memory to live in its own dedicated, branded place in the product, not buried as one tab inside Org Settings, so that I think to look for it and recognize it as something the platform actively maintains, not a hidden admin utility.

**Why this priority**: Every other story in this epic renders inside this page. Without a real home, search/filter has nothing dedicated to search within, the influence backlinks have no page section to appear on, and manual contribution has no natural place to launch from. This is the foundation.

**Independent Test**: Navigate the app as an org member. Verify a dedicated, top-level nav entry (not a Settings sub-tab) reaches a page branded as Grandbo, that the page renders the same entries `OrgMemoryPanel` renders today (title, summary, confidence badge, status badge, source-incident count) with the same edit/delete behavior for admins, and that Org Settings no longer carries its own separate "memory" tab. For an organization with zero memory entries, verify a branded empty state appears instead of a bare "nothing recorded yet" line.

**Acceptance Scenarios**:

1. **Given** an organization with existing memory entries, **When** an org member opens the app's main navigation, **Then** a dedicated entry (branded "Grandbo") takes them directly to the memory page — not through Org Settings.
2. **Given** the Grandbo page is open, **When** an admin edits or deletes an entry, **Then** the behavior is identical to today's `OrgMemoryPanel` (same fields editable, same confirm-before-delete, same 403 for a non-admin) — relocated and reskinned, not rebuilt.
3. **Given** an organization with no memory entries yet, **When** a member opens Grandbo, **Then** they see a branded empty state explaining that it fills in as incidents close, not a generic "no data" message.
4. **Given** the relocation is complete, **When** an org member looks in Org Settings, **Then** there is no longer a separate "memory" tab there — Grandbo is the only home for this content.

---

### User Story 2 - Search, filter, and browse by subject (Priority: P1)

As an org member with real incident history behind me, I want to search Grandbo by keyword or subject, filter by confidence and status, and see entries grouped by subject instead of one long list, so that "everything we know about checkout" is a single view instead of a scroll-and-scan exercise.

**Why this priority**: The flat list is usable for a handful of entries and unusable past that — this is what makes Grandbo actually useful once an org has real history, which is the entire point of the epic. Tied for top priority with Story 1 because a home nobody can use past a few entries isn't meaningfully more discoverable than the tab it replaced.

**Independent Test**: Seed an organization with memory entries spanning multiple subjects, confidence levels, and statuses. Verify a keyword typed into search narrows the visible entries to ones matching that keyword in title/summary/subject; verify a confidence filter (established/unconfirmed) and a status filter (active/downgraded/conflicted) each narrow the list correctly and compose together; verify the default view groups entries by subject rather than presenting one flat chronological list.

**Acceptance Scenarios**:

1. **Given** an organization with entries across several subjects, **When** a member types a keyword matching one subject's title or summary, **Then** only matching entries remain visible, grouped under their subject.
2. **Given** entries with a mix of `established` and `unconfirmed` confidence, **When** a member filters to `established` only, **Then** `unconfirmed` entries disappear from view without being deleted or altered.
3. **Given** entries with a mix of `active`, `downgraded`, and `conflicted` status, **When** a member filters to a specific status, **Then** only entries in that status are shown.
4. **Given** a keyword search and a confidence filter are both applied, **When** results are shown, **Then** they satisfy both conditions simultaneously (AND, not OR).
5. **Given** no search or filter is applied, **When** the page loads, **Then** entries are grouped by subject (e.g., service/dependency name) rather than shown as one flat chronological list.
6. **Given** a search or filter matches nothing, **When** results render, **Then** an honest "nothing matches" state is shown rather than an empty page indistinguishable from "no memory at all."

---

### User Story 3 - Admins can add supplementary context (Priority: P2)

As an org admin, I want to manually add context to Grandbo — a known issue, a runbook link, background nobody filed an incident for — so the organization's memory isn't limited to what happened to trigger an incident.

**Why this priority**: Real value, but strictly additive on top of Stories 1–2 (there must be a home and a way to browse before manual entries are worth adding), and scoped to admins only, unlike Stories 1–2 which serve every member.

**Independent Test**: As an org admin on the Grandbo page, add a new entry with a title, summary, and subject. Verify it appears in the list immediately, clearly labeled "added by <name>" rather than "extracted from incident <id>," and that it goes through the same confidence/status vocabulary as an extracted entry (starts `established`/`active` since a human is directly asserting it, not `unconfirmed`). Verify a non-admin cannot see or reach the add action, and that the server refuses the write if attempted directly.

**Acceptance Scenarios**:

1. **Given** an org admin on the Grandbo page, **When** they submit a new entry with a title, summary, and subject, **Then** it appears in the list immediately, correctly grouped by its subject.
2. **Given** a manually-added entry, **When** any member views it, **Then** its provenance is visibly labeled "added by <name>" — distinct in the UI from an "extracted from incident <id>" entry, never blended or indistinguishable.
3. **Given** a non-admin org member, **When** they view the Grandbo page, **Then** no add-entry action is presented to them, and a direct write attempt against the underlying capability is refused by the server.
4. **Given** a manually-added entry exists, **When** an admin later edits or deletes it, **Then** the existing Story-1-preserved edit/delete behavior applies identically to it as to an extracted entry.

---

### User Story 4 - See what memory has actually influenced (Priority: P2)

As an org member reading a Grandbo entry, I want to see which incidents it came from and which later investigations cited it, so the page reads as "what this has actually done for us," not just "what's stored."

**Why this priority**: High value for building trust in the feature, but it is read-only enrichment of entries Stories 1–2 already display — nothing else in the epic depends on it existing first.

**Independent Test**: Open an entry that was extracted from one incident and has since been cited by the investigating agent during a later, different incident (per feature 054 Story 2's citation behavior — investigation citations only, not chat Q&A; see Clarifications). Verify the entry shows both its source incident(s) and a separate "cited in" list of the later incident(s), each linking back to that incident. Verify an entry that has never been cited since extraction shows only its source, with no fabricated or placeholder "cited in" content.

**Acceptance Scenarios**:

1. **Given** an entry extracted from incident A, **When** viewed on Grandbo, **Then** it shows incident A as its source, linking to that incident.
2. **Given** the investigating agent later cites that same entry while working incident B, **When** the entry is viewed again, **Then** it additionally shows incident B under a distinct "used in" / "cited in" section, linking to incident B.
3. **Given** an entry has been cited during several different later incidents, **When** viewed, **Then** all of them are listed, not just the most recent.
4. **Given** an entry has never been cited since it was created, **When** viewed, **Then** the "cited in" section is honestly empty (or absent) rather than showing placeholder or fabricated content.
5. **Given** an entry manually added by an admin (Story 3, no source incident), **When** viewed, **Then** the source section reflects that provenance (an admin, not an incident) while the "cited in" section still works identically once/if it is later cited.

### Edge Cases

- What happens to a saved search/filter/group state when a member navigates away and back? Out of scope to persist across sessions for this epic — each visit starts from the default (grouped-by-subject, no filters) view.
- What happens when a keyword search matches an entry's subject but the entry itself is `deleted` (per 054's status state machine)? Deleted entries are excluded from Grandbo exactly as they are excluded from every other retrieval path today (054 FR-014) — search must not be a backdoor that resurfaces them.
- What happens when an admin manually adds an entry whose subject collides with an existing extracted entry's subject (e.g., both are about "checkout")? They remain separate entries grouped under the same subject heading — this epic does not introduce automatic merging; a human notices and can edit/delete manually if consolidation is wanted.
- What happens when the investigating agent's citation of an entry (Story 4) happens in an incident belonging to a different organization? It cannot — citation is already scoped by 054's tenant isolation (FR-005/FR-007); this epic's "cited in" list only ever surfaces same-organization incidents, and must be verified to behave that way rather than assumed.
- What happens when search/filter/group is used on an organization with zero entries? The same branded empty state from Story 1 is shown; search/filter controls may be present but inert, never presented as if they returned zero results from a real search.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a dedicated, top-level navigation entry, branded "Grandbo," that is not a sub-tab of Org Settings.
- **FR-002**: The Grandbo page MUST preserve every existing capability of `OrgMemoryPanel.tsx` (view, edit, delete an entry; confidence and status badges; admin-only mutation with a server-enforced 403 for non-admins) without regressing any of it. Viewing is member-level (any org member, per FR-006's widened scope below); editing and deleting stay admin-only, exactly as today.
- **FR-003**: Once the Grandbo page is live, Org Settings MUST NOT retain a separate "memory" tab — this content has exactly one home.
- **FR-004**: An organization with zero memory entries MUST see a branded empty state on Grandbo, distinct from a generic "no data" placeholder.
- **FR-005**: The system MUST let a member search Grandbo entries by keyword, matching at minimum title, summary, and subject.
- **FR-006**: The system MUST let a member filter entries by confidence (`established` / `unconfirmed`) and by status (`active` / `downgraded` / `conflicted`), independently and in combination with each other and with keyword search. This requires every non-admin member — not just admins — to be able to *read* `conflicted`/`downgraded` entries (previously, per 054, visible only through the admin-only surface): a deliberate, explicit widening of read visibility this epic introduces, since 054's own data-model already treats a conflicted/downgraded entry as "inspectable," just never as current settled fact (054 FR-011/FR-015) — Grandbo is simply the first general-membership UI able to honor that. Mutation (edit/delete/create) stays admin-only and unchanged (FR-012/FR-013).
- **FR-007**: The system MUST NOT surface `deleted` entries through search, filter, or grouping, to any member including an admin, consistent with 054 FR-014's existing exclusion of deleted entries from retrieval. (054's separate admin audit view, which does retain deleted rows for accountability, is untouched by this epic and is not what Grandbo's browse surface renders.)
- **FR-008**: The default (no search/filter applied) view MUST group entries by subject rather than presenting a single flat chronological list.
- **FR-009**: A search or filter that matches no entries MUST show an explicit "nothing matches" state, distinguishable from an organization having no memory at all.
- **FR-010**: The system MUST let an org admin manually create a new memory entry (title, summary, subject) directly from the Grandbo page. The subject MUST be entered as feature 054's existing `subject_type` (a choice among `service` / `dependency` / `alert_pattern` / `vendor` / `runbook` / `other`) plus a free-text `subject_key`, reusing 054's existing vocabulary rather than a new one, so manually-added entries group correctly alongside extracted entries under Story 2's by-subject view.
- **FR-011**: A manually-created entry MUST be visibly labeled with its provenance ("added by <name>") in a way that is never visually or textually indistinguishable from an extracted entry's "extracted from incident <id>" provenance.
- **FR-012**: A non-admin org member MUST NOT be presented with the add-entry action, and the underlying write capability MUST refuse the request server-side regardless of what the client sends — mirroring 054 FR-013's existing non-admin refusal for edit/delete.
- **FR-013**: A manually-created entry MUST be subject to the same edit/delete/audit behavior (054 FR-012/FR-014) as an extracted entry once created.
- **FR-014**: Each Grandbo entry MUST display its source: the incident(s) it was extracted from (054's existing `source_incident_ids`), or its manually-added provenance (Story 3) when it has no source incident.
- **FR-015**: The system MUST record, for each memory entry, which later incidents' investigations cited it — scoped strictly to the investigating (diagnosis) agent's automatic citations (054 Story 2), never the chat-reactive "has this happened before?" lookup (054 Story 3) — and the Grandbo page MUST display that list ("used in" / "cited in") per entry, linking to each cited incident.
- **FR-016**: An entry never cited since creation MUST show an honestly empty "cited in" section — never a fabricated or placeholder citation.
- **FR-017**: The "cited in" list for any entry MUST include only incidents belonging to the same organization as the entry, consistent with 054's existing tenant isolation (FR-005).
- **FR-018**: All of the above MUST continue to enforce every trust rule feature 054 already established: only corroborated facts are admitted as fact, quarantined content is never surfaced, and organization memory (including search results, groupings, and citation backlinks) is strictly tenant-isolated with no cross-organization leakage under any access path introduced by this epic.
- **FR-019**: A manually-created entry (Story 3) MUST carry a derived keyword/tag set (the same mechanism extraction already uses to make an entry findable) so that a manually-added entry is retrievable by every existing consumer of organizational memory — the diagnosis agent (FR-015), the chat-reactive lookup, and Grandbo's own search (FR-005) — on the same footing as an extracted entry, never silently excluded from retrieval by virtue of having no source incident.
- **FR-020**: The client MUST NOT decide who may see the add-entry action (Story 3) by guessing or by omission — it MUST be told, by the server, whether the current caller may administer memory (create/edit/delete), and hide the action when the answer is no, on top of (not instead of) the server-side refusal FR-012 already requires.
- **FR-021**: A citation (FR-015) and a source (FR-014) MUST both be presented to the member in a form that is simultaneously human-readable (an org-scoped display identifier, never a raw incident UUID shown as text) and actionable (able to navigate to that incident) — the two provenance kinds MUST NOT differ in this respect from each other.
- **FR-022**: Provenance data reachable through a broader-scoped or lower-trust surface than the Grandbo page itself (for example, the existing team-member local-agent/Edge Bridge connection, feature 054 Story 7) MUST NOT gain a raw internal identifier (e.g. a user id) it did not already expose, solely because this epic added a new field to the entry shape — a manually-created entry's human-readable "added by \<name\>" label is fine to add to such a surface; the underlying user id is not.

### Key Entities *(include if feature involves data)*

- **Memory Entry** (existing, feature 054's `org_memory_entries`): unchanged in this epic except two additions — a manually-added entry needs a way to express "added by \<admin\>" provenance instead of a source incident, and every entry needs its citation backlinks (see below). No change to its extraction, corroboration, or status-machine rules.
- **Citation Record** (new): a record that a specific memory entry was consulted and incorporated by the investigating agent while working a specific later incident. Distinct from the entry's `source_incident_ids` (where the knowledge came from) — this is where it was *used*. Scoped to the entry's own organization; never created or visible cross-tenant.
- **Manual Contribution** (new, a specialization of an entry's creation provenance): an entry whose origin is an admin's direct input rather than incident extraction — carries the admin's identity and creation time in place of a source incident, but otherwise participates in the same entry lifecycle (edit/delete/audit) as any other entry.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An org member can navigate from the app's main entry points to organizational memory in one action (a single nav click), without passing through Org Settings.
- **SC-002**: In an organization with 50+ memory entries across 10+ subjects, a member can locate "everything about a given subject" in under 10 seconds using search/filter/grouping, versus scrolling a flat list today.
- **SC-003**: 100% of entries relocated from the old Org Settings memory tab render on Grandbo with identical content and identical edit/delete behavior — zero data or capability loss from the move.
- **SC-004**: 100% of manually-added entries are visibly distinguishable, by provenance label, from extracted entries in a blind review of the entry list.
- **SC-005**: For any entry cited by a later investigation, that citation is visible on the entry's own page within the same session the citation occurred — not just inside the investigation that used it.
- **SC-006**: Zero cross-organization leakage across search results, subject groupings, or citation backlinks, verified under the same adversarial tenant-isolation testing already applied to feature 054's surfaces.
- **SC-007**: An organization with zero memory entries sees a branded, non-generic empty state in 100% of visits, never a bare "no data" placeholder.

## Assumptions

- Feature 054's admission, corroboration, quarantine, and tenant-isolation rules are correct as-is and out of scope to change; this epic is UI/discoverability and two narrowly-scoped additive capabilities (manual contribution, citation backlinks) layered on top.
- "Subject" for grouping purposes reuses 054's existing `(subject_type, subject_key)` on each entry — this epic does not introduce a separate subject-management surface.
- The investigating agent's citation behavior (054 Story 2, "reasoning may incorporate prior knowledge, with a citation back to the incident it came from") already happens; what's missing is only that the citation is never written back to the memory entry itself for later display. This epic assumes recording that backlink is additive to 054's existing citation flow, not a redesign of it.
- A manually-added entry defaults to `established` confidence and `active` status, since it is a direct, attributed human assertion rather than an extraction — consistent with how 054 already treats an admin's correction of an existing entry as trusted content.
- "Admin" for the purposes of Story 3's add-entry gate is the same RBAC+CASL admin check 054 Story 6 already uses for edit/delete (054 R11) — no new permission tier is introduced.
- The existing marketing-site "Grandbo" branding/voice (referenced in the epic's problem statement) is assumed already-approved copy/tone this epic's in-product UI should match, not a new brand decision this spec makes.
- Search, filter, and grouping (Story 2) operate over entries already returned by the existing read paths (`OrgMemoryReadService.listAllForAdmin` / `listActiveEntries`) — client-side filtering, no new paginated or indexed backend search endpoint introduced by this epic.
- The marketing site (`apps/marketing`) currently refers to this capability as "Org Memory," not "Grandbo," in its existing copy — reconciling that with this epic's in-product rebrand is out of scope (054 Story 8's own marketing-copy FRs are untouched by this epic); noted so it isn't mistaken for an oversight.
- This epic's name and branding borrow the "context lake" vocabulary used elsewhere in this codebase for a different subsystem (`docs/architecture/context-scaling-roadmap.md`, feature 117's CXI context-driver interface, which is scoped to the war-room's live `ContextFrame`/presence surface). Grandbo's actual data store remains feature 054's `org_memory_entries`/`org_memory_events` tables — a separate, already-existing, event-sourced Postgres store unrelated to CXI. This epic does not touch CXI, does not depend on it, and does not migrate Org Memory onto it.
