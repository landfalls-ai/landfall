# Feature Specification: Widen the Structural Shared-Credential Guard

**Feature Branch**: `085-credential-guard-widen`
**Created**: 2026-08-10
**Status**: Draft
**Input**: GitHub issue [landfalls-ai/landfall#291](https://github.com/landfalls-ai/landfall/issues/291) (Epic #289, story 2 of 4) — "Widen the structural shared-credential guard past the telemetry directories"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The next process-wide-credential defect fails CI instead of shipping unnoticed (Priority: P1)

An existing automated check already proves that no telemetry-reading code path pulls a tenant's cloud credential from process-wide configuration instead of resolving it per organization. That check currently only looks inside the telemetry-reading directories. The remediation write path — a *different* directory that also reaches a tenant's cloud account — was not covered, which is exactly how the defect this epic's story 1 fixes (issue #290) went undetected until someone read the code closely enough to find it. This story makes the same class of defect impossible to miss again: any current or future directory that performs third-party egress on a tenant's behalf must be covered by this check.

**Why this priority**: This is the check that would have caught #290 before it shipped, and the one that will catch the next instance of the same mistake without anyone having to remember to update a list by hand.

**Independent Test**: Run the widened check against the codebase as it stood right before issue #290's fix landed. It must report the exact process-wide-credential construction that #290 fixed — proving the check would have caught it. Run it again after #290's fix lands; it must report nothing.

**Acceptance Scenarios**:

1. **Given** the codebase before issue #290's fix, **When** the widened check runs, **Then** it reports the specific process-wide credential construction in the remediation write path.
2. **Given** the codebase after issue #290's fix, **When** the widened check runs, **Then** it reports nothing for the remediation write path.
3. **Given** a hypothetical new directory added later that constructs a cloud SDK client from process-wide configuration instead of a per-organization one, **When** the widened check runs, **Then** it reports that new directory too — without anyone having first added that directory's name to a list.

---

### User Story 2 - Landfall's own infrastructure credentials are never mistaken for a tenant's (Priority: P1)

Landfall's own systems legitimately hold process-wide credentials for its *own* infrastructure — the service that stores tenant secrets, the service that stores uploaded files, and the local development/testing harness. These are not a tenant's credentials and must not be flagged by a check whose entire purpose is catching *tenant* credentials used in the wrong scope.

**Why this priority**: A check that also fires on legitimate, already-reviewed infrastructure code is a check people learn to ignore or work around — which defeats the whole point as surely as not having the check at all.

**Independent Test**: Run the widened check against the codebase as it exists today (with issue #290's fix in place). It must report nothing for Landfall's own infrastructure-credential code.

**Acceptance Scenarios**:

1. **Given** the code that reads Landfall's own secret-storage credential, **When** the widened check runs, **Then** it reports nothing.
2. **Given** the code that reads Landfall's own file-storage credential, **When** the widened check runs, **Then** it reports nothing.
3. **Given** the local simulation/development harness's credential handling, **When** the widened check runs, **Then** it reports nothing.

---

### User Story 3 - The next reviewer understands what the covered scope means (Priority: P2)

Whatever mechanism decides which parts of the codebase this check covers, a reviewer or future contributor reading it must be able to tell, from the code itself, what the boundary means and why — so the next person who adds a new integration widens the check's coverage (or is covered automatically) rather than treating an unflagged gap as permission.

**Why this priority**: The original gap wasn't caused by bad intent — it was caused by a boundary whose meaning wasn't obvious enough for the next change to respect it. This story exists specifically so that mistake has a lower chance of repeating.

**Independent Test**: Read the code that defines the check's coverage; confirm a comment or equivalently discoverable explanation states what "covered" means and why each excluded case is excluded.

**Acceptance Scenarios**:

1. **Given** the code defining what this check covers, **When** a reviewer reads it, **Then** they can determine without asking anyone what makes something "covered" and why Landfall's own infrastructure is excluded.

---

### Edge Cases

- What happens if the mechanism used to widen coverage can't yet distinguish a genuinely new, currently-unwritten kind of tenant-credential-holding directory from one that legitimately isn't? → The check must fail closed on ambiguity for anything that looks like third-party egress rather than silently passing it — an unreviewed gap must read as a finding, not as silence.
- What happens if this check is run before issue #290's fix has landed? → It is expected to report the process-wide credential construction issue #290 fixes; that failure is this story's own proof of correctness, not a bug to be silenced by narrowing scope.
- What happens when a directory is renamed or a new top-level app/lib directory is added later? → The check must not silently stop covering what it used to cover, and should not require a person to remember to extend a list for the new location to be checked.
- What happens to the check's existing, already-passing assertions (the ones this story does not target)? → They must continue to pass unchanged; this story only widens scope, it does not alter what already-covered code is checked for.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The existing structural credential check MUST be extended, not duplicated — no second, separate check covering the same concern may be introduced.
- **FR-002**: The check's coverage MUST include the remediation write path (the code area issue #290 fixes) and any other current code area that constructs a third-party cloud/SaaS client using a tenant's credentials.
- **FR-003**: The check's coverage MUST be determined in a way that does not require a person to remember to add a new code area's name to a list for that area to be covered going forward — or, if a maintained list is used instead, the mechanism MUST cause the check itself to fail when a new top-level code area appears that the list does not account for, rather than silently passing it uncovered.
- **FR-004**: The check MUST NOT flag Landfall's own infrastructure-credential code (its own secret-storage access, its own file-storage access, its local simulation/development harness) as if it were a tenant-credential violation.
- **FR-005**: Running the check against the codebase as it stood immediately before issue #290's fix MUST report the specific process-wide credential construction that fix addresses.
- **FR-006**: Running the check against the codebase after issue #290's fix has landed MUST report nothing for the remediation write path.
- **FR-007**: The code that defines the check's coverage MUST be accompanied by an explanation (in the code itself) of what "covered" means and why any excluded case is legitimately excluded.
- **FR-008**: All of the check's existing assertions that this story does not target MUST continue to pass unmodified.
- **FR-009**: The check MUST require no live infrastructure, external service, or network access to run — it evaluates the codebase itself.

### Key Entities

- **Egress-performing code area**: A directory or module in the codebase that constructs a client for a third-party cloud or SaaS provider on a tenant's behalf. The unit the check's coverage is defined over.
- **Landfall-infrastructure credential**: A credential belonging to Landfall's own operational infrastructure (its secret store, its file store, its local test/simulation harness) rather than to any customer organization — explicitly out of this check's concern.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Run against the codebase immediately before issue #290's fix, the check identifies the specific defect that fix addresses — 100% reproducible.
- **SC-002**: Run against the codebase after issue #290's fix, the check reports zero findings for the remediation write path.
- **SC-003**: Run against the codebase as it exists after this story lands, the check reports zero findings for any of Landfall's own infrastructure-credential code.
- **SC-004**: Every assertion the check made before this story was implemented still passes unmodified after this story lands.
- **SC-005**: A person reading the code that defines the check's coverage can state, without consulting anyone else, what determines whether a code area is covered.

## Assumptions

- This story extends the codebase's existing structural credential-guard test rather than introducing a new testing mechanism or tool — consistent with the source issue's explicit instruction not to write a second check.
- The exact technical mechanism for deriving (versus explicitly listing) covered code areas is an implementation decision for the planning phase; this specification defines the required behavior and guarantees the mechanism must provide, not its internal design.
- This story is independent of issue #290 (epic #289 story 1, already planned as `specs/084-remediation-credential-resolution/`) and is expected to correctly report a finding if run before that story's fix has landed — that is a feature of this story, not something to be avoided by sequencing.
- No new infrastructure, service, or dependency is introduced — this is a change to an existing, infrastructure-free automated check.
- Whether the check is required to pass before code can be merged is an existing property of the codebase's test suite, unchanged by this story.
