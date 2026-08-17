# Feature Specification: CXI Context Driver Interface

**Feature Branch**: `117-cxi-context-driver-interface`
**Created**: 2026-08-15
**Status**: Draft
**Input**: User description: "A CSI/Kubernetes-storage-driver-style pluggable interface so the war-room context store can be swapped without rewriting the application. Following the pattern Kubernetes uses for storage (CSI): the application asks for context through a class, a claim gets provisioned against it, and a driver behind a thin, capability-negotiated, idempotent contract decides how it is actually stored, indexed, streamed and served — with policy (tenancy, identity, vetting, ranking) always staying in the application, never in a driver. Scoped to CXI-1 only from `docs/architecture/context-sharing-interface.md`: formalize the internal port that feature 116 built into a real, documented, conformance-tested contract with two implementations (the existing store, plus an in-memory one for tests), and prove the existing edge/incident behavior is unchanged running against either. Out-of-process (gRPC) drivers, a Tacnode driver, and publishing the interface externally are explicitly separate, later work — not in this feature."

## Clarifications

### Session 2026-08-17

- Q: FR-001/FR-009 say the CXI contract covers "durable knowledge" and that every code path reading/writing it must move onto the contract. Does that mean the whole incident timeline event store (findings, claims, remediations, severity changes, artifacts — `IncidentsService`'s core append path too), or just the context-frame/presence surface feature 116's `RoomStateService` already isolated? → A: **Narrow.** Scoped exactly to `RoomStateService`'s existing surface — the `ContextFrame` read/delta/search path plus presence — which is what feature 116 built and what the Assumptions section already ties this feature to. `IncidentsService`'s own timeline append/read (findings, claims, remediations, severity, artifacts, etc.) is untouched; it keeps writing directly to Postgres exactly as it does today. This is a refactor behind an existing seam, not a rewrite of the event store.
- Q: The Assumptions section says the in-memory driver is for "tests and local/offline use." Should a developer's local `pnpm nx serve core-api` (no Postgres/Redis running) auto-select the in-memory driver, or is it test-harness-only for this feature? → A: **Test-harness-only for now.** The in-memory driver is wired into the conformance suite and unit/integration tests only; local development keeps requiring real Postgres/Redis (`pnpm dev:up`), same as today. Environment-based auto-selection is separate, later work — it would add a runtime-detection decision this feature doesn't otherwise need, and overlaps with FR-014's "no external-configuration swap" exclusion.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A platform engineer changes context storage without touching product code (Priority: P1)

An engineer needs to change how or where incident context is stored — for performance, for a new deployment target, or to support an isolated/regulated environment — without re-reading or re-testing every place in the application that currently assumes one specific storage mechanism.

**Why this priority**: This is the entire point of the interface. If a storage change still requires touching identity, tenancy, ranking, or vetting code, the abstraction has failed at its one job.

**Independent Test**: Provide a second, independently-implemented storage backend that fulfills the same contract; run the application's existing context-sharing behavior against it with zero changes to any code outside the storage layer, and confirm behavior is identical to the original backend wherever both support the same capabilities.

**Acceptance Scenarios**:

1. **Given** the application's existing context-sharing behavior (append knowledge, read it back, track live presence, ask "what changed") is fully covered by existing tests, **When** those same tests are run against a second, independently-built storage implementation, **Then** they pass without modification to the tests themselves.
2. **Given** a storage implementation that cannot support an optional capability (for example, meaning-based search), **When** the application asks what that implementation supports, **Then** it receives a clear, structured answer rather than a failure the first time that capability is actually used.
3. **Given** a change is made only inside one storage implementation, **When** the application's identity, tenancy, ranking, or human-decision logic is inspected, **Then** none of it needed to change.

---

### User Story 2 - A storage change can never widen who sees what (Priority: P1)

Whoever is responsible for the product's tenant-isolation guarantees needs assurance that swapping or evolving the storage layer cannot, even accidentally, let one tenant's incident context leak into another's — regardless of which storage implementation is behind the interface.

**Why this priority**: Tenant isolation is a hard security requirement for this product (see the platform's existing multi-tenant isolation principle); an abstraction that makes the storage layer swappable must not become the one place that guarantee gets forgotten.

**Independent Test**: Attempt to read one tenant's context using a request scoped to a different tenant, against each storage implementation; every attempt is refused (or returns nothing), never real content, and the refusal behaves the same way regardless of which implementation is behind the interface.

**Acceptance Scenarios**:

1. **Given** two separate tenants each have their own incident context, **When** a request scoped to tenant A attempts to read tenant B's context, **Then** it is refused or returns nothing, for every storage implementation this feature ships.
2. **Given** a storage implementation that does not itself enforce tenant separation, **When** it is used behind the interface, **Then** the application-level scoping still prevents cross-tenant access, and the implementation is clearly marked as not natively enforcing isolation so this is never assumed silently.

---

### User Story 3 - Every claimed capability is actually verified (Priority: P2)

Someone adding or reviewing a new storage implementation needs an automatic, repeatable way to confirm it actually behaves the way the interface requires (ordering, idempotency, isolation, capability honesty) before it is trusted with real incident data, rather than relying on manual review or waiting for a production incident to expose a gap.

**Why this priority**: A contract nobody checks is a contract nobody can rely on; this is what makes the interface trustworthy enough to hand to a second implementation at all, now or later.

**Independent Test**: Run the shared verification suite against a deliberately broken storage implementation (for example, one that occasionally reorders entries) and confirm it fails loudly and specifically, rather than passing or failing silently elsewhere.

**Acceptance Scenarios**:

1. **Given** a storage implementation, **When** the shared verification suite is run against it, **Then** it reports pass/fail per behavior (ordering, idempotency, isolation, capability honesty) rather than one opaque result.
2. **Given** a storage implementation claims a capability it does not actually support correctly, **When** the suite is run, **Then** that specific claim fails clearly.
3. **Given** a storage implementation correctly declares that it does not support an optional capability, **When** the suite is run, **Then** it is not penalized for the capability it never claimed.

### Edge Cases

- What happens when two requests try to record the same piece of knowledge at the same time (a retry after a dropped connection, for instance)? The result must be that the knowledge is recorded exactly once, not duplicated, regardless of which storage implementation is used.
- What happens when a caller retries a request that already fully succeeded, using the same retry identifier? The system must return the original outcome rather than creating a second one.
- What happens when the application asks a storage implementation to do something it has already declared it cannot do? The system must refuse clearly and immediately, in a way any caller can act on, never silently no-op.
- What happens if the two implementations shipped in this feature disagree on ordering or timing under concurrent load? The verification suite must be able to catch and report that disagreement.
- What happens to code and tests written against today's single storage mechanism? They must keep working unchanged through this feature — this is a seam introduced underneath existing behavior, not a rewrite of it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST define one documented contract, scoped to the context-frame/presence surface feature 116's `RoomStateService` already isolated (not the incident's full event store — see Clarifications), for how the application asks a storage implementation to: record a new piece of durable knowledge; read recorded knowledge back, optionally only what's new since a given point; report how current its knowledge is; record and read short-lived participant presence; and (optionally) support additional capabilities such as meaning-based search.
- **FR-002**: Every storage implementation MUST be able to declare, in a structured and machine-checkable way, exactly which parts of the contract it supports, including which capabilities beyond the required minimum it offers.
- **FR-003**: The application MUST be able to ask a storage implementation what it supports before relying on any capability, and MUST receive a clear, structured refusal (never a confusing failure) if it requests something an implementation has correctly declared it does not support.
- **FR-004**: Recording a new piece of durable knowledge MUST be safe to retry: repeating the same recording request with the same retry identifier MUST produce the original result again, never a duplicate.
- **FR-005**: Recorded knowledge MUST be strictly and consistently ordered per incident, regardless of which storage implementation is behind the interface.
- **FR-006**: The contract MUST expose a way to learn how current a storage implementation's knowledge is (a point-in-time marker plus a measure of how stale the most recent knowledge is), usable by the application without the application needing to know how the implementation tracks this internally.
- **FR-007**: Presence/participant-activity data reached through this contract MUST be treated as short-lived by every implementation — never mixed into, or mistaken for, the durable knowledge covered by FR-001.
- **FR-008**: This feature MUST ship at least two independently working storage implementations behind the contract: the one already in production use, and a lightweight one suitable for automated testing (with no production-grade durability guarantee).
- **FR-009**: Every code path outside the storage layer that reads or writes the context-frame/presence surface today (i.e. `RoomStateService`'s existing responsibilities: `ContextFrame` read/delta/search, presence) MUST be moved to go through this one contract; no other direct path to the underlying storage may remain for the capabilities this contract covers. This does NOT extend to `IncidentsService`'s own incident timeline (findings, claims, remediations, severity, artifacts, etc.), which is out of scope for this feature and keeps its existing direct Postgres access unchanged.
- **FR-010**: The system MUST include an automated, repeatable verification suite that can be run against any storage implementation and independently checks each required behavior (ordering, retry-safety, tenant isolation, honest capability declaration), reporting failures per behavior rather than as one pass/fail result.
- **FR-011**: The verification suite MUST include a check that a request scoped to one tenant can never read another tenant's recorded knowledge, run against every storage implementation this feature ships.
- **FR-012**: A storage implementation that does not itself natively enforce tenant separation MUST still be prevented from returning cross-tenant data when used through this contract, and MUST be identifiable (via its capability declaration) as not natively enforcing that isolation.
- **FR-013**: This feature MUST NOT change any existing behavior governing who is allowed to see or act on incident content (identity, tenancy resolution, vetting/admission rules, or approval requirements) — it changes only where and how that content is stored and retrieved underneath those existing rules.
- **FR-014**: This feature MUST NOT introduce a network-accessible (out-of-process) storage implementation, a way to swap implementations at runtime via external configuration, or any storage implementation beyond the two required by FR-008; those are explicitly separate, later work.

### Key Entities

- **Context Class**: A named configuration choice (which storage implementation, plus its parameters) that a deployment picks for a given scope; not exposed to or chosen by an individual investigator.
- **Context Space**: The provisioned storage handle for one incident's context — created when the incident's context is first needed, addressed opaquely by the application.
- **Storage Implementation ("driver")**: One concrete fulfillment of the documented contract; this feature ships exactly two.
- **Capability Declaration**: The structured, queryable statement of which parts of the contract, including which optional features, a given storage implementation actually supports.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the application's existing BEHAVIORAL/HTTP tests covering context read/write, presence, and "what changed" behavior (the `context/*` route contract from feature 116) pass unmodified against the production (Postgres) storage implementation — zero regression from the refactor. A separate, driver-agnostic conformance suite (FR-010) — covering exactly the contract every implementation supports (append/read/head/presence) — passes unmodified against BOTH shipped implementations. A small, named set of pre-existing UNIT/structural tests that assert on the pre-refactor internal shape (a constructor signature, a "which file touches the presence Redis key" structural guard) are updated, not left unmodified, to match the new shape — enumerated in `plan.md`'s Project Structure, with the PROPERTY each one guards preserved, not weakened. (Corrected during planning: the original wording implied full behavioral parity across BOTH drivers for every existing integration test, which is not achievable — see spec's own scope note below and `research.md` R1/R6.)
- **SC-002**: A reviewer can determine, from a single structured declaration, exactly which capabilities any given storage implementation supports, without reading that implementation's internal code.
- **SC-003**: In a concurrent-retry test (the same recording request repeated under load), the recorded knowledge contains exactly one entry per unique retry identifier, with zero duplicates, for both shipped storage implementations.
- **SC-004**: In a cross-tenant access test, 100% of attempts to read another tenant's context are refused or return nothing, for both shipped storage implementations.
- **SC-005**: Zero call sites in `EdgeService`/`RoomStateService` (the two owners of the context-frame/presence surface, per the Clarifications' scope boundary) read or write incident context, presence, or "what changed" data through any path other than the documented contract. Durable `edge.`-prefixed events written by OTHER services outside this module (`edge.provisional`, written by `join-before-create.resolver.ts`/`provisional-sweep.service.ts` via `IncidentsService.appendSystemEvent`) are a different module's write path and are explicitly OUT of scope for this feature's contract migration — named here rather than silently missed.
- **SC-006**: The verification suite, run against a storage implementation deliberately altered to violate one specific required behavior, fails specifically on that behavior and passes on the others.

**Scope note (added during planning, `plan.md`'s Constitution Check / `research.md` R1)**: `Log.read()`/`head()` see the incident's FULL timeline (every domain's events — findings, claims, remediations, severity changes), because that is what the context frame has always needed; `Log.append()` covers only the ONE write path this feature's owning module (`EdgeService`) is responsible for. This is a deliberate asymmetry, not an oversight — see the Clarifications entry above and `research.md` R1/R4/R6 for the consequences this has for SC-001's exact wording (an in-memory driver cannot reproduce a full incident's read history when nothing else writes to it, so the "swap and get identical behavior" proof is scoped to what the in-memory driver can actually see: the edge/presence surface it and Postgres both implement, not incident lifecycle events only Postgres receives from other domains).

## Assumptions

- This feature formalizes the seam feature 116 is required to build (a narrow internal port with exactly one implementation); it does not require 116 to have shipped first, but 116's implementation is the one that becomes this feature's "production" storage implementation, so the two are sequenced with 116 first in practice.
- "Two implementations" in FR-008 means: the existing production storage mechanism, refactored to conform to the new contract, plus a new lightweight in-memory implementation for tests and local/offline use; no third-party storage system is adopted in this feature. The in-memory implementation is wired into the conformance suite and unit/integration tests only in this increment — `core-api` running locally still requires real Postgres/Redis, same as today; auto-selecting a driver by environment (e.g. an infra-less local dev mode) is separate, later work.
- Out-of-process access to a storage implementation (over a network), a way to choose an implementation via external runtime configuration, and any implementation beyond the two required are explicitly deferred to later, separately-scoped work.
- Publishing this contract for use outside this product (a separate, externally consumable package or repository) is explicitly deferred to later, separately-scoped work; this feature only needs the contract to exist and be enforced inside this codebase.
- Meaning-based (semantic/embedding) search is an optional capability the contract can express, but this feature does not require either shipped implementation to support it.
- The existing multi-tenant isolation mechanism already in production remains the source of truth for tenant scoping; this feature adds a second, storage-implementation-independent check (FR-011/FR-012) rather than replacing the existing one.
