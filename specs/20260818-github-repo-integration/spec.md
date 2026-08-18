# Feature Specification: GitHub Source Control Integration

**Feature Branch**: `20260818-github-repo-integration`
**Created**: 2026-08-18
**Status**: Draft
**Input**: User description: "GitHub source control integration for the investigator agent: connect a GitHub org/repo to a Landfall tenant so that during an incident, the investigator agent can search, browse, and read code, commits, pull requests, and blame/history across the linked repositories — not just infrastructure/observability data. Goal: when an alert (e.g. from Datadog) correlates to a recent code change, the investigator agent can trace from the alerting signal (service name, error stack trace, deploy marker) to the specific commit/PR/file/line in GitHub that likely caused it, and surface that as a finding/widget in the war room, so remediation can include a proposed code fix location — not only infra-level actions."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect a GitHub org to the tenant (Priority: P1)

An org admin connects their organization's GitHub account to their Landfall tenant and chooses which repositories investigator agents are allowed to see, so that source code becomes available as investigation context.

**Why this priority**: Every other story in this feature depends on a connection existing. It is a one-time setup step that, once done, unlocks all downstream investigative value — and it is independently verifiable without needing a live incident.

**Independent Test**: An admin completes the connection flow and selects one or more repositories; the connection dashboard shows a "connected" status and the exact list of repos now visible to agents, with no incident required to verify it.

**Acceptance Scenarios**:

1. **Given** an org admin whose tenant has no GitHub connection, **When** they start the connection flow, **Then** they are guided through authorizing Landfall against their GitHub organization and, on success, see the list of repositories available for that org.
2. **Given** a connected GitHub org, **When** the admin selects specific repositories to expose to investigator agents (rather than every repo in the org), **Then** only the selected repositories become accessible to agents.
3. **Given** a connected org with repositories exposed to agents, **When** the admin disconnects the integration, **Then** agent access to every previously connected repository is revoked immediately, while prior findings that already reference GitHub artifacts remain readable in the incident history.

---

### User Story 2 - Agent searches and reads code during an incident (Priority: P1)

An investigator agent working an active incident searches code, reads file contents, and reviews recent commits and pull requests on the repositories linked to the alerting service, so it can consider whether a code change — not just infrastructure — is the cause.

**Why this priority**: This is the core capability requested: give the investigator agent the same kind of code-reading access a human engineer would use, so it stops being limited to infrastructure and observability signals.

**Independent Test**: With a repository connected and mapped to a service, an operator opens a war room on an incident referencing that service and asks the agent to look at the code; the agent's response includes real file, commit, or PR content from that repository.

**Acceptance Scenarios**:

1. **Given** a war room open on an incident whose service has a connected, mapped repository, **When** the agent searches for a symbol, function name, or error string taken from the alert, **Then** it returns matching files and line locations from that repository.
2. **Given** a specific file path in a connected repository, **When** the agent requests that file's contents, **Then** it receives the file contents (current or at a specified commit/ref).
3. **Given** a service mapped to a repository, **When** the agent lists recent commits or pull requests for that repository, **Then** it receives a time-ordered list with author, message, and timestamp for each.

---

### User Story 3 - Agent traces a deploy/alert to the causing commit (Priority: P2)

When an alert appears shortly after a deploy, the investigator agent identifies which commits and pull requests were included in that deploy, so it can point to the specific code change most likely responsible.

**Why this priority**: This delivers the exact scenario in the request — going from a Datadog alert to a specific commit/PR — but builds on Story 2's browsing capability and depends on a deploy marker being available, making it a natural second increment rather than the first.

**Independent Test**: Given a known deploy marker (a commit SHA or a timestamp window) for a service, an operator asks the agent what changed in that deploy; the agent returns the specific commits/PRs and, for any one of them, a file-level diff.

**Acceptance Scenarios**:

1. **Given** a deploy marker (commit SHA and/or timestamp) associated with the affected service, **When** the agent requests the commits correlated to that deploy, **Then** it returns the commits/PRs merged between the previous and current deploy.
2. **Given** a specific commit or PR, **When** the agent requests a diff, **Then** it receives the changed files and line-level changes for that commit/PR.
3. **Given** a file and line implicated by an error stack trace, **When** the agent requests blame for that file/line, **Then** it receives the commit, author, and PR that last changed that line.

---

### User Story 4 - Findings link directly to GitHub artifacts (Priority: P2)

When the agent surfaces a code-related finding, war room participants can see and follow a direct link to the exact commit, pull request, file, or line on GitHub, so they can verify it and act on it without hunting for it themselves.

**Why this priority**: Raw search results are not yet an actionable incident record. This story turns Story 2/3's output into something a human can trust and click through to, and is what makes "proposed code fix location" concrete.

**Independent Test**: After the agent posts a code-related finding to an incident, an operator can view it in the war room timeline, see it labeled distinctly from infrastructure findings, and follow a working link to the specific GitHub commit/PR/file/line.

**Acceptance Scenarios**:

1. **Given** the agent has identified a likely-causing commit, **When** it posts a finding, **Then** the finding includes a link to that exact commit/PR/file/line on GitHub and is visibly labeled as a source-control finding.
2. **Given** the agent proposes a code fix, **When** the proposal is recorded, **Then** it names the specific file/line it targets and is marked as a proposal awaiting human action — the agent never modifies the repository itself.
3. **Given** multiple source-control findings and infrastructure findings on the same incident, **When** viewed in the war room, **Then** both appear together on the shared timeline/dashboard, distinguishable by type.

---

### User Story 5 - Admin governs and audits GitHub access (Priority: P3)

An org admin or security owner reviews which repositories are connected, what permission level was granted, and an audit trail of what investigator agents actually accessed, so they can maintain least-privilege access and answer compliance questions.

**Why this priority**: Necessary for ongoing trust and security sign-off, but the platform already delivers investigative value through Stories 1-4 before this governance layer is in place.

**Independent Test**: An admin opens the connection's settings page outside of any specific incident and sees the exact repo scope, the read-only permission level, and a log of recent code-access events attributed to specific agents and incidents.

**Acceptance Scenarios**:

1. **Given** a connected org, **When** the admin opens connection settings, **Then** they see exactly which repositories are in scope and confirmation that access is read-only.
2. **Given** agent activity against a connected repository, **When** the admin views the audit log, **Then** each access (search, read, diff, blame) is attributed to the acting agent, the incident it occurred in, and a timestamp.
3. **Given** a GitHub-side credential is revoked or expires, **When** this happens, **Then** the admin is notified and agent code access is disabled cleanly rather than failing unpredictably elsewhere in the investigation.

---

### Edge Cases

- What happens when the incident's alerting service has no repository mapped to it? The agent has no code-search entry point and must say so plainly; infrastructure/observability investigation continues unaffected.
- What happens when GitHub API rate limits are hit mid-investigation? The agent degrades gracefully, tells the room what it could not retrieve, and does not block other investigation tools.
- What happens when a connected repository is very large? Code search and history retrieval must be scoped/paginated rather than requiring the whole repository to be pulled at once.
- What happens when a commit or PR referenced in a finding is later deleted, rebased, or force-pushed on GitHub? The GitHub link may stop resolving, but the finding itself remains readable in Landfall's own incident history with the SHA it captured at the time.
- What happens when a repository is disconnected or the GitHub app is uninstalled mid-incident? Further access fails cleanly and visibly rather than silently returning stale data.
- What happens when two different incidents are open concurrently against the same connected org? Repository access is scoped to the tenant, not to a single incident, and must behave correctly for both at once.
- What happens if an agent (or a prompt found in incident data) attempts to make the agent write, comment, or push to a connected repository? This must be impossible — access is read-only at the credential level, not just by agent convention.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow a tenant admin to connect a GitHub organization to their Landfall tenant through an authorization flow scoped to that organization.
- **FR-002**: System MUST let the admin choose which specific repositories within a connected org are made available to investigator agents, rather than implicitly exposing every repo in the org.
- **FR-003**: System MUST give investigator agents read-only access to connected repositories: code search, file content retrieval, commit history, pull request listing/detail, diffs, and line-level blame.
- **FR-004**: System MUST NOT allow an agent, under any circumstance, to write, comment, push, merge, or otherwise modify a connected repository.
- **FR-005**: System MUST let an admin map an alerting service/component to the repository(ies) most likely to contain its code, so agents can go directly to the relevant repository instead of searching the whole org.
- **FR-006**: System MUST let an investigator agent correlate a deploy marker (a commit SHA and/or timestamp tied to a release/deploy) to the commits and pull requests included in that deploy.
- **FR-007**: System MUST let an investigator agent retrieve blame for a specific file/line, attributing a line implicated by an error or stack trace to its originating commit, author, and pull request.
- **FR-008**: System MUST let an investigator agent post a finding to the incident timeline that includes a link to the specific GitHub commit, pull request, file, or line it is based on.
- **FR-009**: System MUST record any agent-suggested code fix as a proposal naming a specific file/line, subject to the same human-in-the-loop approval already required for other remediation actions, and MUST NOT execute any change against the repository on the agent's behalf.
- **FR-010**: System MUST isolate GitHub connections and repository access per tenant, such that one tenant's connection, credentials, and repository access are never usable by or visible to another tenant.
- **FR-011**: System MUST let an admin disconnect the GitHub integration at any time, immediately revoking agent access to all previously connected repositories.
- **FR-012**: System MUST maintain an audit trail of agent access to connected repositories, recording what was accessed, by which agent, in which incident, and when.
- **FR-013**: System MUST degrade gracefully when GitHub is unreachable, rate-limited, or access has been revoked upstream — informing the war room rather than failing the wider investigation.
- **FR-014**: System MUST leave infrastructure/observability-only investigation fully functional for tenants that have not connected GitHub, and for incidents whose alerting service has no repository mapping.
- **FR-015**: System MUST present source-control findings as a distinct, visibly-labeled category alongside existing infrastructure findings on the shared incident timeline/dashboard.
- **FR-016**: System MUST publish a customer-facing setup guide for connecting a GitHub organization (required permissions, how to select repositories, how to map services to repos) on the public docs site, consistent with every other externally-facing integration.

### Key Entities *(include if feature involves data)*

- **GitHub Connection**: A tenant-scoped record of an authorized link to one GitHub organization — connection status, the credential reference (never the raw credential itself), and when it was established or revoked.
- **Connected Repository**: A specific repository within a connected org that has been made visible to investigator agents, including which service(s) it is mapped to.
- **Service-to-Repo Mapping**: The association between an alerting service/component name and the repository(ies) most likely to contain its code.
- **Source-Control Finding**: An incident-timeline entry produced by an agent that references a specific GitHub artifact (commit, PR, file, or line) via a link, distinguished from infrastructure findings.
- **Code Access Audit Entry**: A record of one agent access to a connected repository — action type, repository, incident, acting agent, and timestamp.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A tenant admin can connect a GitHub organization and select which repositories to expose to agents in under 5 minutes, without engineering assistance.
- **SC-002**: During an incident whose service has a connected, mapped repository, the investigator agent surfaces at least one specific commit/PR/file reference without any human needing to manually look it up in GitHub themselves.
- **SC-003**: 100% of agent-authored source-control findings include a working link to a specific GitHub commit, PR, file, or line — never a vague reference to "the code."
- **SC-004**: Zero unattended writes to any connected repository occur across all incidents, verified via the audit trail.
- **SC-005**: When a deploy marker is available for the affected service, the agent identifies the commits included in that deploy within 2 minutes of starting the lookup.
- **SC-006**: Disconnecting the GitHub integration revokes all agent access within 1 minute, with no further code access possible afterward.

## Assumptions

- GitHub.com (cloud) is the supported provider for this feature; self-hosted GitHub Enterprise Server is out of scope unless requested later.
- The org admin performing the connection has sufficient GitHub-side permissions to authorize Landfall's access to their organization.
- Service-to-repository mapping starts as an admin-curated manual mapping; automatically inferring the mapping (e.g. from CI/deploy tooling) is a possible future enhancement, not required here.
- Deploy markers (a commit SHA and/or timestamp per deploy) are assumed to already exist or be derivable from existing alerting/CI signals; this spec does not define how deploy markers themselves are produced.
- This feature reuses Landfall's existing per-tenant integration/connector pattern and its existing human-approval model for remediation — it introduces a new read-only data source, not a new trust or approval model.
- Code content and diffs pulled from GitHub are treated as incident-scoped investigation context, subject to the same data-handling and retention expectations as other incident evidence (logs, metrics) already pulled into a war room.
- Creating or writing to GitHub Issues, comments, or any other GitHub write surface is explicitly out of scope; this feature is read-only end to end.
