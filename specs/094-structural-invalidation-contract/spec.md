# Feature Specification: Make the invalidation contract structural

**Feature Branch**: `094-structural-invalidation-contract`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Make the invalidation contract structural, so the next credential consumer inherits it (GitHub issue #310, epic #307). As a maintainer adding the next path that resolves tenant credentials, I want the invalidation contract enforced by the build rather than by my having read this epic, so that the gap #307 describes cannot be quietly reintroduced."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A future credential-store mutation cannot silently skip invalidation (Priority: P1)

A maintainer adds a new way of writing to the stored integration configuration (or modifies an existing one) without knowing — or without remembering — that a write must also invalidate the resolved-credential cache. Today nothing in the build catches this; the original gap (#307) existed for months as exactly this kind of silent omission. The build itself must refuse to stay green if this happens again.

**Why this priority**: This is the entire point of the story — a test that would have caught the original gap is the deliverable, not a restatement of a rule in a comment or a wiki page that nobody reads before making the change.

**Independent Test**: Can be fully tested by adding a throwaway new mutating method to the credential config store in a local, disposable branch and confirming the new structural test fails without any additional wiring — then removing the throwaway addition and confirming the test passes again.

**Acceptance Scenarios**:

1. **Given** the credential config store's mutating operations, **When** the structural test runs, **Then** it derives which operations must invalidate the cache from the store's own interface rather than from a hand-maintained list, so a newly added mutating operation is covered automatically.
2. **Given** a mutating operation that changes credential-relevant stored state (a secret or its non-secret configuration), **When** that operation's write path does not also call the invalidator, **Then** the structural test fails, naming the contract and pointing at the epic.
3. **Given** a mutating operation that does not change credential-relevant state (e.g. recording a health-check outcome), **When** the structural test runs, **Then** it is correctly excluded from the must-invalidate set — over-including it would make the test pass trivially without proving anything about the operations that actually matter.

---

### User Story 2 - A credential consumer that bypasses the shared resolver cannot silently reach an unrevoked credential (Priority: P1)

A maintainer adds a new place in the codebase that needs a tenant's cloud or telemetry credential, and — reasonably enough, since nothing stops them — builds it directly from the process-wide application config instead of going through the tenant-scoped, cache-invalidation-aware resolver. That new path is invisible to every invalidation mechanism this epic (#307) built, so a revoked credential keeps working there indefinitely, regardless of how correct the resolver's own invalidation is.

**Why this priority**: Equal in importance to User Story 1 — the two are the same underlying defect (a path around the one mechanism that guarantees revocation takes effect) seen from opposite ends: one is about writes that don't announce themselves, the other is about reads that don't ask.

**Independent Test**: Can be fully tested by identifying a production source file that constructs a credentialed telemetry or cloud client without going through the shared resolver, and confirming the structural test fails naming that exact file — then confirming the test passes once that file is routed through the resolver instead (or is the one documented, dated exception).

**Acceptance Scenarios**:

1. **Given** every production file under the backend service, **When** the structural test runs, **Then** it fails for any file that constructs a credentialed client from tenant configuration without going through the shared resolver, except for a single, explicitly named and dated exception.
2. **Given** the one known violation that predates this story (a remediation write path building its own client from process-wide configuration), **When** the structural test runs before that violation is fixed, **Then** it fails specifically against that file, with a comment naming the sibling story whose landing removes the exception.
3. **Given** that sibling story has since landed and the violation is fixed, **When** the structural test runs, **Then** it passes with no exception needed, and a maintainer who left the stale exception in place would have it flagged as unnecessary.

---

### Edge Cases

- A newly added `ConfigStore`-family method that only updates operational metadata (not a secret or non-secret credential field) must not be forced into the must-invalidate set merely because it is technically "mutating" — the test's derivation must be precise enough to tell the two apart, or it will pass vacuously the moment every method is included by default.
- If the one currently-known excepted file is fixed by a change this story does not control (i.e., its own dependency story lands first), the structural test must start passing against that file automatically, with no edit to this story's test required.
- A failure message must be actionable to someone with zero context on this epic — it must name the contract and point at the epic issue, not just report "structural test failed."

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide an automated check that fails when a mutating operation on the credential configuration store does not result in the resolved-credential cache being invalidated for the affected organization and integration.
- **FR-002**: The set of operations that check MUST verify MUST be derived from the credential configuration store's own interface (or an equivalent structural source), not from a separately hand-maintained list that a future change could add to without also updating.
- **FR-003**: The derivation in FR-002 MUST correctly distinguish operations that change credential-relevant stored state (a secret value or its associated non-secret configuration) from operations that mutate other stored state (such as health-check metadata) — only the former are required to invalidate.
- **FR-004**: The system MUST provide a second automated check that fails when a production code path constructs a credentialed telemetry or cloud client from tenant configuration by any means other than the shared, cache-invalidation-aware credential resolver.
- **FR-005**: The check in FR-004 MUST allow at most one explicit, named, and dated exception for a violation that predates this story, MUST NOT allow a new exception to be added silently, and MUST have that exception's removal condition documented as the landing of a specific, named dependency.
- **FR-006**: If the exception named in FR-005 is resolved by another change (independent of this story) before this story's check is written, the check MUST pass with zero exceptions rather than requiring this story to be updated.
- **FR-007**: Both checks MUST run as part of the project's standard automated unit test pass and MUST NOT require any external infrastructure (such as a database or container) to execute.
- **FR-008**: A failure from either check MUST produce a message that names the underlying contract being enforced and references the originating epic, so a maintainer encountering the failure for the first time — while working on something unrelated — understands what it means without prior context.
- **FR-009**: This story MUST NOT change the runtime behavior of any existing production code path — its entire deliverable is verification (automated checks), and any production file it touches is limited to the one documented exception's own annotation.
- **FR-010**: Both checks MUST demonstrably be capable of failing — proven, at implementation time, by deliberately introducing the violation each check exists to catch and observing the check fail, before confirming it passes again in the shipped state.

### Key Entities

- **Mutating configuration-store operation**: Any operation on the credential configuration store's interface that changes durable, credential-relevant tenant state (a secret value or its non-secret configuration) — the derived set FR-001/FR-002 checks against.
- **Credential-resolving code path**: Any production code location that turns a tenant's stored integration configuration into a usable, credentialed client (an SDK client, an API client) — the set FR-004 checks for improper (non-resolver) construction.
- **Documented exception**: The single allowed, named, dated departure from FR-004's rule, carrying the specific dependency story whose landing removes it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A newly introduced mutating operation on the credential configuration store that does not invalidate the cache is caught by the automated check in the same test run that would otherwise report success — verified by demonstrating a deliberately introduced omission fails the check.
- **SC-002**: A newly introduced production code path that constructs a credentialed client without the shared resolver is caught by the automated check the same way — verified the same way, by demonstration.
- **SC-003**: Both checks run to completion, and pass in the story's final shipped state, using only the project's standard unit test command — no additional infrastructure, container, or manual step.
- **SC-004**: Zero regressions — every existing automated check continues to pass, or any change to an existing check is explained.
- **SC-005**: The single allowed exception (if still present when this story ships) is visibly and unambiguously tied to its removal condition, such that a reviewer can determine, without asking anyone, whether the exception is still justified.

## Assumptions

- Story #308 (`specs/091-credential-cache-invalidation/`, GitHub issue #308) and story #309 (`specs/093-credential-invalidation-fanout/`, GitHub issue #309) either land before this story's checks are implemented, or this story is planned against their already-drafted contracts (the `CredentialCacheInvalidator` port and its local + fan-out implementations) and implemented once those contracts exist in the tree — the check in FR-001 has nothing to assert against until the invalidator it verifies exists.
- The one currently-known violation of FR-004 (a remediation write path building its own credentialed client from process-wide configuration rather than the tenant-scoped resolver) is fixed by a separate, already-scoped sibling story; this story's own responsibility is limited to detecting the violation and naming that sibling story as the exception's removal condition, not to fixing the violation itself.
- "Derived, not hand-maintained" is satisfied by a static/structural analysis over the actual source (interface declarations, call-site patterns) rather than by runtime reflection, consistent with the structural-test precedents already established elsewhere in this codebase.
- No new externally-facing integration, provider, or credential type is introduced by this story — it adds only verification around already-existing credential-handling code, so no new customer-facing setup documentation is implicated.
- This story produces no user-visible or API-visible change; its two checks are internal engineering guardrails, consistent with how the epic (#307) itself frames this story as being about "the build," not "a feature."
