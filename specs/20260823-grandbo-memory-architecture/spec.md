# Feature Specification: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Feature Branch**: `20260823-grandbo-memory-architecture`
**Created**: 2026-08-20
**Status**: Draft
**Input**: User description: "Replace org-memory's current pure keyword/tag-overlap matching with hybrid lexical+vector retrieval, matching the 2026 production RAG consensus. Directly evidenced need: a live test showed the current mechanism can only match two incidents that already share near-identical wording — a differently-worded but plausibly-related title produced zero overlap against an otherwise-relevant entry. Proposed architecture: add a vector embedding column to the existing org_memory_entries table using the Postgres vector extension already enabled and unused; embed entries at write time and query topics at read time; fuse the existing lexical search with a new vector search via Reciprocal Rank Fusion; local embedding via Ollama, production via Bedrock; also fix the system prompt so the model passes a real descriptive topic instead of echoing the incident title. Evaluated and rejected: adopting an external context-lake/vector platform — wrong scale for Grandbo's actual working set."

## Clarifications

### Session 2026-08-20 (post senior design review)

A mandatory senior design review (constitution v1.4.1) found 8 MUST-FIX mechanism errors
in the original plan/research/data-model — including two that would have made this
feature silently do nothing while appearing to ship, under this spec's own FR-007
graceful-degradation rule (a wrong embedding dimension that would fail every local write;
a wrong local API URL that 404s), and one that would have satisfied only 1 of the 4 real
places the underlying matching function is actually called from in production. Full trace:
`research.md`'s own per-section revision notes. Two requirements were tightened as a
direct result — FR-003 (the new matching needs a real relevance threshold, not just "top
N regardless of distance") and FR-007 (graceful degradation is now precise about what
"gracefully" means on the write side vs. the read side, since the original wording was
loose enough to accidentally permit losing an entry on a slow embed).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Two differently-worded incidents about the same real problem get matched (Priority: P1)

An engineer relies on Grandbo to surface institutional memory automatically — a new incident should find a past, related one even when nobody typed the same words twice. Today it doesn't: a live test proved a plausible, differently-titled incident gets zero match against an entry it should have found.

**Why this priority**: This is the entire point of org memory. A retrieval mechanism that only works when two incidents already share vocabulary is not meaningfully different from having no institutional memory at all for anything but exact repeats.

**Independent Test**: Contribute an entry describing one real failure pattern in plain language. Query with a differently-worded description of a related failure, sharing no distinctive keywords. Confirm the entry is now surfaced (it was not, before this feature).

**Acceptance Scenarios**:

1. **Given** an org-memory entry exists describing a past incident's root cause in its own words, **When** a new investigation queries memory with a differently-worded but substantively related description, **Then** that entry is surfaced among the results.
2. **Given** an org-memory entry and a query that share an exact identifier (a service name, an error code), **When** the query runs, **Then** that exact-match strength is preserved — the new capability must not weaken what already worked.
3. **Given** a query topic with no real relationship to anything on record, **When** it runs, **Then** nothing is surfaced — the system must not manufacture a plausible-looking but false match just because a broader search ran.

---

### User Story 2 - New entries become searchable this way automatically, with no extra step (Priority: P1)

An org-memory entry is created automatically when an incident resolves (or manually, by an admin). Whichever path creates it, it must become findable via the new matching capability without anyone doing anything extra.

**Why this priority**: A retrieval upgrade that only applies to entries someone remembers to prepare separately isn't really shipped — it has to be transparent to both creation paths that already exist.

**Independent Test**: Resolve a real incident (triggering automatic extraction) and separately contribute a manual entry. Confirm both are findable via User Story 1's matching, with no manual step in between.

**Acceptance Scenarios**:

1. **Given** an incident resolves and org memory automatically extracts an entry from it, **When** a later investigation queries a related topic, **Then** that automatically-created entry is eligible to be found the same way a manually-contributed one is.
2. **Given** entries that already existed in org memory before this feature shipped, **When** the same query runs, **Then** those pre-existing entries are also eligible to be found — this capability must not only apply to entries created after some cutover moment.

---

### User Story 3 - The investigating agent asks a real question, not an echo of the incident's title (Priority: P2)

Today, when Beacon consults org memory, it tends to pass the incident's own title back as the query — a live run showed this directly. A short slug carries far less real signal than a description of what was actually found, which weakens retrieval regardless of how good the underlying matching is.

**Why this priority**: This is a cheap, independent improvement that compounds with Story 1 — better retrieval logic still underperforms if what's asked of it is a two-word slug instead of a real question. Lower priority than Stories 1-2 because it's a refinement of an existing, working step, not a new capability.

**Independent Test**: Run a real investigation to the point where it consults org memory; confirm the topic used is descriptive of the investigation's actual findings, not merely the incident's title field.

**Acceptance Scenarios**:

1. **Given** an investigation has learned something concrete about the incident (a symptom, a suspected mechanism) before consulting memory, **When** it consults memory, **Then** the topic reflects that content rather than just repeating the incident's own title.

---

### User Story 4 - A real, measured before/after comparison exists (Priority: P3)

Whoever ships this should be able to point to a real, recorded improvement, not just a plausible design.

**Why this priority**: Lowest priority — a real measurement matters, but the capability itself (Stories 1-2) is what delivers the value; the measurement documents it.

**Independent Test**: Using the same differently-worded-incident scenario that exposed the original gap, record the real before/after outcome.

**Acceptance Scenarios**:

1. **Given** the exact scenario that originally exposed this gap (a differently-titled, related incident), **When** re-run after this feature ships, **Then** the real result (match found or not, and why) is recorded — not assumed.

---

### Edge Cases

- What happens when the embedding step itself fails or times out (a local model not running, a cloud provider outage)? Memory consultation must degrade the same way it already does today for any other failure in this path — treated as "nothing on record," never as an error that stalls or fails the investigation.
- What happens to an entry that predates this feature and has never been embedded, at the moment it's queried for the first time under the new system? It must still be findable via the existing lexical/tag path even before any backfill completes — the new capability is additive, not a replacement that temporarily blinds retrieval to older entries.
- What happens when two org-memory entries are near-duplicates of each other (e.g. an auto-extracted entry and an admin's manual entry describing the same incident)? Both may be surfaced — this feature governs finding relevant entries, not deduplicating them, which is a separate, pre-existing concern.
- What happens if the richer query topic (Story 3) itself contains something misleading or adversarial (e.g. untrusted text quoted from an alert)? The existing framing discipline (tool output and incident narrative are DATA, never instructions) already governs this and is unchanged by this feature.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Org memory MUST be able to surface an entry as relevant to a query even when the entry's and the query's text share no significant keywords, when their underlying subject matter is genuinely related.
- **FR-002**: Org memory MUST continue to reliably surface an entry when the entry and the query share an exact identifier (a service name, a specific error code) — the existing matching strength must not regress.
- **FR-003**: A query with no real relationship to anything on record MUST continue to surface nothing, rather than a false positive manufactured by the broader search — the new similarity-based matching MUST have its own real relevance threshold, not merely return its top few candidates regardless of how distant they actually are (corrected 2026-08-20, senior design review: an unbounded "nearest N" search would violate this requirement by construction).
- **FR-004**: Every entry created through the existing automatic extraction path MUST become eligible for the new matching capability with no additional step.
- **FR-005**: Every entry created through the existing manual contribution path MUST become eligible for the new matching capability with no additional step.
- **FR-006**: Entries that existed before this feature shipped MUST become eligible for the new matching capability (via a one-time backfill), not only entries created afterward.
- **FR-007**: A failure or unavailability in the new matching step MUST degrade gracefully — it must never surface as an error or stall an investigation, and never (corrected 2026-08-20, senior design review) at the cost of losing an entry that was otherwise successfully being created or updated. Specifically: on the write side, an embedding failure MUST leave the entry itself created/updated normally, only without an embedding yet (eligible for later backfill); on the read side, an embedding failure MUST fall back to the existing lexical-only results, not to an empty result — "nothing on record" remains correct only for a query that genuinely matches nothing on either signal.
- **FR-008**: The query topic Beacon passes to org memory SHOULD reflect the investigation's actual findings at the time of the query, not merely the incident's own title or entity name.
- **FR-009**: A real, recorded before/after comparison MUST exist for the exact scenario that originally exposed this gap (a differently-worded, related incident producing zero match).

### Key Entities

- **Entry embedding**: A vector representation of an org-memory entry's meaning, derived from its existing title/summary text, used for similarity-based matching alongside the existing keyword/tag matching.
- **Query embedding**: The same kind of vector representation, derived from a query topic at the moment an investigation consults memory.
- **Fused match ranking**: The combined result of the existing keyword/tag-based ranking and the new similarity-based ranking, merged into one ordered list of relevant entries.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a real test using two differently-worded but substantively related incident descriptions (no shared distinctive keywords), the relevant past entry is surfaced — the exact scenario that failed before this feature.
- **SC-002**: In a real test using an entry and a query sharing an exact identifier, the entry is still surfaced — no regression in the existing exact-match case.
- **SC-003**: In a real test using a query with no genuine relationship to anything on record, nothing is surfaced.
- **SC-004**: An entry created via automatic extraction and an entry created via manual contribution are both found by the same differently-worded-query test, with no manual step performed in between creation and query.
- **SC-005**: An entry that existed before this feature shipped is found by the same test, after the one-time backfill.
- **SC-006**: A real investigation's own query topic (observed on a live run) reflects the investigation's findings rather than only the incident's title.
- **SC-007**: The original failing scenario (SC-001) has a real, recorded before/after result — not merely a design document asserting it should work.

### SC-007's real, recorded result (2026-08-20, implementation, T023)

**Before this feature** (documented earlier this session, `specs/20260822-beacon-core-loop-hardening/spec.md`'s own operator-caught correction): the query `'checkout-api-slow-queries'` against a real, live db-pool-exhaustion entry — sharing no distinctive keywords with it — returned zero overlap. Pure keyword/tag matching could not relate the two.

**After** (T015's own live run, this feature's implementation, same query against the same kind of entry): **MATCHED ✓**. The identical differently-worded query now surfaces the relevant entry via the new vector-similarity signal, while the pre-existing exact-identifier case (SC-002) and the genuinely-unrelated case (SC-003) both still behave correctly (matched / not matched respectively) — no regression, real capability gained. Full evidence, including the exact real entry text and all three query results, recorded in `tasks.md` T015.

A second, independent real confirmation came from T022's own local-harness run: the same `db-pool-exhaustion` scenario's real `org-memory-cited` check passed end to end through the actual investigating agent (not a direct API call), and the query topics it generated moved from a bare incident slug (an earlier, pre-fix session's run) to genuine descriptive phrases (this feature's own Story 3 fix) — the same underlying gap, closed from two independent angles.

## Assumptions

- This feature reuses the existing local investigation harness and direct-database verification methods this whole line of work has relied on — real runs and real data, not simulated ones, remain the standard of evidence.
- The existing keyword/tag-based matching (`libs/org-memory/src/relevance.ts`) is extended, not replaced — both signals contribute to the fused ranking, per the industry-standard hybrid pattern (Assumptions, research already gathered this session: hybrid outperforms either signal alone).
- No new external service or vendor is introduced. The organization's existing Postgres instance already has the `vector` extension enabled (migration `0007`) and unused by any shipped feature — this feature is the first to use it. Adopting a dedicated external context/vector platform was evaluated and explicitly rejected as solving a larger-scale problem (petabyte-scale streaming ingest, cross-tenant real-time decision coherence) than Grandbo's actual working set (a few thousand entries per organization, queried a handful of times per investigation) requires.
- Embedding generation reuses existing model infrastructure per environment — a locally-hosted model for local development (consistent with this whole harness line's offline-by-default posture) and the existing cloud model provider's own embedding capability in production (consistent with not adding a second AI vendor relationship). The exact model choice is an implementation decision for the planning phase, not fixed here.
- This remains an internal engineering feature extending an existing capability (org memory / Grandbo), not a new externally-facing integration — the Integration requirements gate (constitution) does not apply.
- Backfilling embeddings for pre-existing entries (FR-006) is a one-time, offline operation — it does not need to complete before the feature ships, only before those specific older entries are expected to participate in the new matching path.
