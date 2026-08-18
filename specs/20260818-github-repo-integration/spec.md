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

1. **Given** a war room open on an incident whose service has a connected, mapped repository, **When** the agent searches for a symbol, function name, or error string taken from the alert, **Then** it returns matching files from that repository, and can retrieve the specific matching lines within a matched file as a follow-up step.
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

### User Story 6 - A critical GitHub signal opens an incident (Priority: P2)

A critical, tenant-configured GitHub event — a code-scanning, secret-scanning, or Dependabot
security alert, or a failed deploy-critical workflow run — opens a new Landfall incident on its
own, the same way a Datadog or PagerDuty alert does today, so a code-originated problem can be the
*first* signal into the room rather than something only discoverable once another source has
already opened one.

**Why this priority**: Every integration this platform connects MUST be able to raise an incident
from its own signal, not supply read-only context alone — this is now a Definition-of-Done
requirement for any integration (see the platform's binding integration-requirements policy).
Parallel in priority to Story 3, and independent of Stories 1-2 (an admin could in principle enable
incident-triggering without also enabling code-browsing, or vice versa).

**Independent Test**: Deliver a qualifying GitHub webhook event (e.g. a code-scanning alert) for a
connected repo, with no other integration involved; confirm a new incident is created, correctly
attributed to that repository/service, with the original GitHub event preserved as its opening
context.

**Acceptance Scenarios**:

1. **Given** a connected repo with incident-triggering enabled, **When** GitHub delivers a
   qualifying event (a critical code-scanning alert, a secret-scanning alert, or a Dependabot
   critical/high-severity alert), **Then** Landfall opens a new incident referencing the affected
   repository/service and includes the original alert as its opening context.
2. **Given** a connected repo's deploy-critical workflow run completes with a failing conclusion,
   **When** GitHub delivers that event, **Then** Landfall opens a new incident, or appends to an
   already-open matching incident for that service, rather than creating a duplicate.
3. **Given** a GitHub webhook delivery whose signature does not match the platform's configured
   webhook secret, **When** it is received, **Then** it is rejected and never creates or appends to
   any incident.
4. **Given** a GitHub event that does not match any of the tenant's configured trigger rules,
   **When** it is received, **Then** it is accepted and ignored — no incident is created and no
   error is surfaced back to GitHub.

---

### Edge Cases

- What happens when the incident's alerting service has no repository mapped to it? The agent has no code-search entry point and must say so plainly; infrastructure/observability investigation continues unaffected.
- What happens when GitHub API rate limits are hit mid-investigation? The agent degrades gracefully, tells the room what it could not retrieve, and does not block other investigation tools.
- What happens when a connected repository is very large? Code search and history retrieval must be scoped/paginated rather than requiring the whole repository to be pulled at once.
- What happens when a commit or PR referenced in a finding is later deleted, rebased, or force-pushed on GitHub? The GitHub link may stop resolving, but the finding itself remains readable in Landfall's own incident history with the SHA it captured at the time.
- What happens when a repository is disconnected or the GitHub app is uninstalled mid-incident? Further access fails cleanly and visibly rather than silently returning stale data.
- What happens when two different incidents are open concurrently against the same connected org? Repository access is scoped to the tenant, not to a single incident, and must behave correctly for both at once.
- What happens if an agent (or a prompt found in incident data) attempts to make the agent write, comment, or push to a connected repository? This must be impossible — access is read-only at the credential level, not just by agent convention.
- What happens when a burst of related GitHub events arrives for the same underlying issue (the same alert re-delivered, or many workflow runs failing at once)? Must not create a flood of duplicate incidents — same deduplication/similarity behavior already applied to other trigger sources.
- What happens when a tenant has GitHub connected for code-browsing but has not enabled incident-triggering (or vice versa)? Each capability is independently controllable; disabling one must not disable the other.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow a tenant admin to connect a GitHub organization to their Landfall tenant through an authorization flow scoped to that organization.
- **FR-002**: System MUST let the admin choose which specific repositories within a connected org are made available to investigator agents (via GitHub's own installation-scoping controls, which Landfall reflects and displays rather than re-implementing), rather than agents implicitly having access to repositories the admin never granted.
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
- **FR-016**: System MUST publish a customer-facing setup guide for connecting a GitHub organization (required permissions, how to select repositories, how to map services to repos) on the public docs site, **including an annotated screenshot walkthrough of the connection flow**, consistent with every other externally-facing integration.
- **FR-017**: System MUST let an admin configure which GitHub event types (at minimum: code-scanning alerts, secret-scanning alerts, Dependabot alerts, and failed critical workflow runs) are permitted to open an incident for a connected repository — independently of whether code-browsing access (FR-003) is enabled for that repository.
- **FR-018**: System MUST verify the authenticity of every inbound GitHub webhook delivery (signature verification against the platform's own GitHub App webhook secret — a GitHub App has one webhook and one secret, shared across every tenant's installations, not a secret per tenant) before treating it as a trigger, resolving which tenant a verified delivery belongs to from the delivery's own installation identifier, and MUST reject — without creating or modifying any incident — a delivery that fails signature verification or names an installation no tenant has connected, surfacing both failure kinds identically (not distinguishably) to the sender.
- **FR-019**: System MUST route a qualifying GitHub event through the same incident-creation, entity-resolution, severity-resolution, and deduplication pipeline used by the platform's other trigger sources — including that source's own explicit duplicate-delivery check (the mechanism every existing trigger source already uses, each with a source-specific identifier) — so a GitHub-originated incident behaves identically to one originated by any other connected source once created, and a redelivered or retried GitHub event never creates a second incident.
- **FR-020**: System MUST publish a dedicated "Triggering Integrations → GitHub" section on the public docs site describing exactly which GitHub event types can open an incident and how the platform-level webhook is set up, distinct from the connection setup guide (FR-016).
- **FR-021**: System MUST expose GitHub's read/query operations (FR-003, FR-006, FR-007) to the investigator agent through a generic, provider-agnostic discovery-and-invoke mechanism — reachable identically for GitHub and for every other connected source — such that connecting GitHub makes the agent capable of using it with no agent-side code change specific to GitHub. Where the platform does not yet have such a mechanism for a given access path (e.g. the investigator agent's own conversational tool-calling, as opposed to generated dashboard-widget code, which already has one), building the missing generic mechanism is in scope for this feature rather than a GitHub-specific workaround.
- **FR-022**: System MUST keep the docs site's single, shared "Integrations Architecture" page current to describe GitHub's connector, dynamic agent-access, and incident-triggering model, rather than publishing a separate, parallel architecture description for it.
- **FR-023**: System MUST redact a `secret_scanning_alert` event's payload before it is persisted to any incident timeline — retaining the secret type, repository, and alert URL, and dropping the matched-secret location and any token fragment — since an incident timeline is readable by every room participant, including guests.
- **FR-024**: System MUST let a tenant grant code-browsing access (FR-003) and incident-triggering access (FR-017) independently, including granting the underlying GitHub App read scopes for security-alert/Actions data only when incident-triggering is actually enabled for that connection.
- **FR-025**: System MUST surface a GitHub rate-limit or throttling response distinctly from a permissions or not-found failure in whatever it returns to the caller (agent or generated widget code), including when the limit will reset if GitHub reports one, so a caller can wait rather than retry immediately into the same limit.

### Key Entities *(include if feature involves data)*

- **GitHub Connection**: A tenant-scoped record of an authorized link to one GitHub organization — connection status, the credential reference (never the raw credential itself), and when it was established or revoked.
- **Connected Repository**: A specific repository within a connected org that has been made visible to investigator agents, including which service(s) it is mapped to.
- **Service-to-Repo Mapping**: The association between an alerting service/component name and the repository(ies) most likely to contain its code.
- **Source-Control Finding**: An incident-timeline entry produced by an agent that references a specific GitHub artifact (commit, PR, file, or line) via a link, distinguished from infrastructure findings.
- **Code Access Audit Entry**: A record of one agent access to a connected repository — action type, repository, incident, acting agent, and timestamp.
- **Incident-Trigger Rule**: Tenant-scoped configuration of which GitHub event types are permitted to open an incident for a given connected repository. (The webhook secret itself is a single, platform-level value shared across tenants, not part of this per-tenant record — see Assumptions.)

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A tenant admin can connect a GitHub organization and select which repositories to expose to agents in under 5 minutes, without engineering assistance.
- **SC-002**: During an incident whose service has a connected, mapped repository, the investigator agent surfaces at least one specific commit/PR/file reference without any human needing to manually look it up in GitHub themselves.
- **SC-003**: 100% of agent-authored source-control findings include a well-formed link to a specific GitHub commit, PR, file, or line, pinned to an immutable commit SHA — never a vague reference to "the code." (The link itself may later 404 if the referenced commit is force-pushed away on GitHub's side, which is outside this platform's control — see the corresponding edge case; the finding remains self-describing via its captured SHA and text regardless.)
- **SC-004**: Across a security review of the GitHub App's requested permissions, zero write scopes are present — confirming, structurally, that an unattended write is not merely unobserved but impossible.
- **SC-005**: When a deploy marker is available for the affected service, the agent identifies the commits included in that deploy within 2 minutes of starting the lookup.
- **SC-006**: Disconnecting the GitHub integration, or GitHub-side uninstallation being delivered as a webhook event, revokes all agent access within about a minute, with no further code access possible afterward.
- **SC-007**: A qualifying critical GitHub event (e.g. a code-scanning alert) results in a new, correctly-attributed incident within 1 minute of GitHub delivering the webhook, with zero required human action to create it.
- **SC-008**: Zero incidents are ever created from a GitHub webhook delivery that fails signature verification or names an unconnected installation, verified via the rejection audit trail.
- **SC-009**: A newly connected tenant's investigator agent can enumerate and use GitHub's read operations within about a minute of connection completing (bounded by the platform's existing credential-cache refresh interval), with no separate agent deployment, configuration, or code change.

## Assumptions

- GitHub.com (cloud) is the supported provider for this feature; self-hosted GitHub Enterprise Server is out of scope unless requested later.
- The org admin performing the connection has sufficient GitHub-side permissions to authorize Landfall's access to their organization.
- Service-to-repository mapping starts as an admin-curated manual mapping; automatically inferring the mapping (e.g. from CI/deploy tooling) is a possible future enhancement, not required here.
- Deploy markers (a commit SHA and/or timestamp per deploy) are assumed to already exist or be derivable from existing alerting/CI signals; this spec does not define how deploy markers themselves are produced.
- This feature reuses Landfall's existing per-tenant integration/connector pattern and its existing human-approval model for remediation — it introduces a new read-only data source, not a new trust or approval model.
- Code content and diffs pulled from GitHub are treated as incident-scoped investigation context, subject to the same data-handling and retention expectations as other incident evidence (logs, metrics) already pulled into a war room.
- Creating or writing to GitHub Issues, comments, or any other GitHub write surface is explicitly out of scope; this feature is read-only end to end — including the incident-triggering path, which only *reads* GitHub's webhook deliveries and never writes back to GitHub.
- Incident-triggering (User Story 6) is a going-forward Definition-of-Done requirement for every integration (this platform's binding integration-requirements policy), not evidence that every existing integration already has one — several do not yet, and bringing them into compliance is separate, already-tracked backlog work, not part of this feature.
- The GitHub App installation additionally requests the minimum read scopes needed for the trigger event types in FR-017 (e.g. read access to code-scanning/secret-scanning/Dependabot alerts, and to Actions/workflow runs), requested as an install-time-optional permission set so a tenant can decline them while still using code-browsing (FR-024) — still no write scope, consistent with the rest of this spec's read-only constraint.
- **Credential shape is platform-level, not per-tenant** (corrected during planning, research D2): a GitHub App is authenticated with a single App private key shared across every tenant that installs it, plus a per-tenant, non-secret installation identifier — not an independent secret per tenant the way every other integration in this platform works. This is a deliberate, load-bearing assumption the plan reasons about explicitly (see `plan.md`'s Constitution Check), not an oversight.
- Connecting the App pulls in a small family of GitHub client dependencies (the `@octokit/*` packages plus their JWT-signing dependency), not a single package — flagged for whoever adds them, since this repo has no automated dependency-update tooling (no Renovate/Dependabot config) to track a new family going forward.
- GitHub's own API limits (an installation-wide request cap, and a separate, much tighter cap specifically on code search) are real operational constraints this feature's "graceful degradation" (FR-013/FR-025) must surface distinctly, not paper over with a generic error.
