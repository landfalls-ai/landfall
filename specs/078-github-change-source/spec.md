# Feature Specification: GitHub deployments + workflow runs as a change source

**Feature Branch**: `078-github-change-source`
**Created**: 2026-08-09
**Status**: Draft
**Input**: GitHub issue landfalls-ai/landfall#286 (epic #284) — "GitHub deployments + workflow runs as a change source". Depends on the `change` capability and `ChangeSourceRead` port introduced by the seam story (#285, `specs/077-change-source-capability/`).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A responder sees whether their GitHub deploys are visible to Landfall (Priority: P1)

An administrator whose organization ships through GitHub wants to connect that GitHub organization/installation to Landfall as a change source, and wants to know — honestly — whether the connection actually works, before an incident is the first time anyone finds out it doesn't.

**Why this priority**: Without a working, verified connection, nothing downstream (correlation, the room's answer) can be trusted. This is the first slice that has to exist and is independently valuable: a connected-but-unused GitHub adapter is more honest than what exists today (nothing).

**Independent Test**: Configure a GitHub connection with a valid token; confirm it verifies successfully and appears under the `change` capability listing. Configure one with an invalid/revoked token; confirm verification fails with GitHub's own reason.

**Acceptance Scenarios**:

1. **Given** an administrator enters a valid GitHub credential and saves the connection, **When** the connection is verified, **Then** it authenticates against GitHub and is reported connected.
2. **Given** an administrator enters an invalid or revoked credential, **When** the connection is verified, **Then** it is reported failed with GitHub's own rejection reason, and is not silently accepted.
3. **Given** a verified GitHub connection, **When** the integrations listing is queried for the `change` capability, **Then** the GitHub connection appears alongside (or instead of, if that is the only one configured) any other configured change source.

---

### User Story 2 - A responder gets the real deploy timeline for an incident's service (Priority: P1)

A responder investigating an incident on a service their organization ships through GitHub asks whether a deploy correlates with the incident window. They want the room to answer from GitHub's own record of what shipped — which deployment, to which environment, at what time — rather than silence or a guess.

**Why this priority**: This is the actual value the epic exists to deliver — GitHub is explicitly named as the change source `PRODUCT_PLAN.md` is most specific about, and "recent deploys" is listed first among change classes a responder needs.

**Independent Test**: For an entity explicitly mapped to a GitHub repository, request change correlation for a window that contains a real deployment; confirm the deployment's environment and timestamp are returned verbatim, and the response states it answered from deployments (not workflow runs).

**Acceptance Scenarios**:

1. **Given** an entity explicitly mapped to a GitHub repository with a deployment in the incident window, **When** change correlation runs, **Then** the deployment's environment and timestamp are returned exactly as GitHub reported them, and the response records that a deployment answered the question.
2. **Given** the same repository has no deployment record in the window but does have a completed workflow run, **When** change correlation runs, **Then** the workflow run is returned instead, and the response records that a workflow run — not a deployment — answered the question, so a responder does not mistake "a job finished" for "something shipped."
3. **Given** an entity with no explicit GitHub repository mapping, **When** change correlation runs, **Then** the result is the same "not connected for this entity" outcome the seam story defines — never a correlation against a guessed or default repository.

---

### User Story 3 - The read stays honest under failure and never becomes a write (Priority: P2)

An operator wants assurance that a GitHub outage, a rate limit, or an over-broad credential cannot produce a wrong answer, a silent failure, or an unintended write against the organization's GitHub account.

**Why this priority**: This is a safety/trust property rather than new user-facing value on its own — it's what makes Stories 1 and 2 safe to ship, but it doesn't need to exist before them to be independently verified.

**Independent Test**: Simulate a GitHub rate-limit response and a GitHub outage; confirm both surface as the "cannot see changes" outcome (never as "no deploy found"). Statically/structurally confirm the adapter contains no call capable of creating, modifying, or deleting anything in GitHub.

**Acceptance Scenarios**:

1. **Given** GitHub returns a rate-limit response, **When** change correlation is attempted, **Then** the result is the degraded outcome, distinguishable from "no deploy found," and no incident timeline event is appended.
2. **Given** a transient GitHub outage, **When** change correlation is attempted, **Then** the same degraded outcome results, with no false "clean" read.
3. **Given** the GitHub adapter's implementation, **When** it is inspected, **Then** it contains no code path capable of creating, updating, or deleting any GitHub resource.

---

### Edge Cases

- A GitHub credential that authenticates successfully but cannot actually read the mapped repository (insufficient scope/installation access) — the deployment/workflow-run read itself must fail cleanly into the degraded outcome, since `verify()` only proves authentication, not read access to any particular repo (this is the whole reason `verify()` uses a no-scope endpoint rather than the repository read itself).
- An entity is mapped to a repository the organization later loses access to (uninstalled GitHub App, deleted repo) — this must present as degraded/not-connected, never as a stale "last known good" answer.
- Multiple GitHub connections are configured for one organization with none named for a given read — this must fail closed as ambiguous, exactly as every other multi-connection provider already does, never a silent pick of one.
- A deployment and a workflow run both exist for the same window — deployments are preferred (per User Story 2); a workflow run is only surfaced when no deployment record exists in the window.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST allow an organization to configure a GitHub connection (credential + any required identifying detail) as a change source, using the existing per-organization integration configuration mechanism.
- **FR-002**: The system MUST declare the `change` capability for the GitHub connection, so it is surfaced wherever change-capable sources are listed (per #285's capability vocabulary).
- **FR-003**: Verifying a GitHub connection MUST make a real call to GitHub that proves the credential authenticates, and MUST NOT require or imply any particular repository access to succeed.
- **FR-004**: The system MUST report a GitHub connection as connected only on a successful, real authentication check, and MUST report GitHub's own rejection reason on failure.
- **FR-005**: The system MUST require an explicit, administrator-provided mapping from an incident's entity to a specific GitHub repository before ever reading that repository's deployments or workflow runs — no mapping MUST ever be inferred or guessed from an entity's name, kind, or any other heuristic.
- **FR-006**: When an incident's entity has no explicit GitHub repository mapping, the system MUST report the same "not connected for this entity" outcome defined by the seam story, distinct from "no changes found."
- **FR-007**: For a mapped repository and a given incident window, the system MUST prefer GitHub's deployment record over its workflow-run record when both exist.
- **FR-008**: When no deployment record exists in the window but a workflow run does, the system MUST fall back to the workflow run, and the returned result MUST explicitly record which of the two (deployment or workflow run) answered the question.
- **FR-009**: Returned deployment/workflow-run data MUST preserve GitHub's own environment and timestamp fields verbatim, with no cross-provider normalization.
- **FR-010**: The GitHub connection's credential MUST be resolved through the same per-tenant credential resolution, caching, and fail-closed ambiguity handling every other provider in the product already uses — no GitHub-specific resolution path.
- **FR-011**: A GitHub read that fails due to rate-limiting, an outage, or any other transient failure MUST surface as the degraded ("cannot see changes") outcome defined by the seam story, and MUST NOT append a change-detected timeline event.
- **FR-012**: The GitHub adapter MUST contain no code path that creates, modifies, or deletes any resource in GitHub — the adapter is read-only by construction, not merely by convention.
- **FR-013**: No GitHub credential MUST ever be stored in a plaintext database column — credential storage MUST go through the same secret-storage mechanism every other provider's credentials already use.

### Key Entities

- **GitHub connection**: A per-organization configured credential (personal access token or GitHub App installation token) that authenticates to GitHub, resolved and cached exactly like every other tenant-scoped integration connection.
- **Entity→repository mapping**: An explicit, administrator-authored association between one of the organization's known incident entities and a specific GitHub repository (owner + name). No mapping exists by default; an entity without one has no GitHub change source, regardless of how many repositories the connection could otherwise read.
- **Deploy-window answer**: The result of a change-correlation read for a mapped repository and time window — either a deployment record, a workflow-run record (with which kind explicitly labeled), or no record — always distinguishable from a degraded/not-connected outcome.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization can connect GitHub as a change source and get a truthful connected/failed status within the same verification flow every other integration already uses — no separate GitHub-specific configuration surface.
- **SC-002**: For a mapped entity with a real deployment in the incident window, the room's answer names the correct environment and timestamp, sourced from GitHub's own record, in 100% of cases exercised by the test suite.
- **SC-003**: An unmapped entity never returns a correlation result — it returns the same not-connected outcome 100% of the time, with zero instances of a guessed repository being read.
- **SC-004**: A rate-limited or unreachable GitHub read is never reported as "no deploy found" — the two outcomes remain distinguishable in every test scenario that exercises both.
- **SC-005**: A structural check confirms zero write-capable GitHub API calls exist anywhere in the adapter's source.

## Assumptions

- "GitHub connection" covers both a classic/fine-grained personal access token and a GitHub App installation token as credential shapes; the exact field set is a configuration detail, not a scope decision for this spec.
- The entity→repository mapping is authored by an administrator through whatever configuration surface the organization already uses to manage integration connections (no new UI concept is implied beyond "more configuration for this connection").
- This story ships exactly one GitHub-backed change source; it does not add a second GitHub capability (e.g., paging or chat) and does not touch any existing GitHub-adjacent code outside the change-source path.
- Consistent with the seam story (#285), no new timeline event type and no database migration are introduced — this story is additive configuration + one new read-only adapter.
- Rate-limit handling means treating a rate-limited response as a degraded read for that request; this spec does not require a retry/backoff policy beyond what the existing per-tenant resolver and signal-read infrastructure already provide.
