# Feature Specification: Integration-Aware Investigation over Real Multi-Account AWS

**Feature Branch**: `079-integration-aware-aws`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Integration-aware dynamic investigation over real multi-account AWS — (1) onboard Landfall's real AWS account to the landfall org replacing the LocalStack starter sandbox, via a scoped read-only role with separate roles per environment and no long-lived keys; (2) support multiple AWS accounts per organization, including a management/root account reaching member accounts, and fix the capability listing that currently loses a source entirely when two connections exist; (3) when a trigger opens an incident, the first system agent derives its opening context dynamically from ALL of the organization's connected integrations — per source and per connection, with each capability's own usage documentation — and investigates across them (closes #1156); (4) a customer-facing docs-site guide for onboarding an AWS integration plus an internal runbook recording how the landfall org's own account was onboarded; (5) with real telemetry connected, self-monitoring alerts produce incidents the agent investigates for real."

## The Incident That Motivates This

Incident `019fe856-f29e-78d2-ac17-0dfa7fa3494e` (org `landfall`, 2026-08-09, filed as issue #1156): an operator asked the investigation agent to look at Coralogix error logs. Coralogix was genuinely connected and its capability was correctly listed — yet every Coralogix read was refused by the agent's own scope guard, because the run's permitted vocabulary is a flat, source-agnostic union that neither tells the agent which operation belongs to which source nor lets the guard check the pairing. The agent burned its whole run guessing wrong in both directions (provider-rejected calls that the guard wrongly allowed; guard-refused calls that the provider would have accepted) and concluded, circularly, that "the root cause is likely related to the Coralogix integration itself." Meanwhile the same org's AWS connection points at a demo sandbox, not the real account Landfall runs in — so even the reads that worked were reads of a toy.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The investigation understands every connected integration (Priority: P1)

When an incident opens (from a trigger or manually) and the system's investigation agent starts, its working context is derived dynamically from everything the organization has actually connected — **every integration type uniformly, not just AWS**: cloud telemetry, log platforms, and whatever source is added next, with each source's own capabilities described well enough that the agent can use them correctly on the first attempt. A source's capabilities are never presented detached from that source, the agent is never shown a capability the organization does not have, and a permitted-looking-but-invalid combination (one source's operation aimed at another source) is refused before any provider is contacted rather than failing inside it. The derivation is provider-agnostic by construction: connecting a new kind of integration makes it part of the next investigation's context with no change to how the context is built.

**Why this priority**: This is the direct fix for the motivating incident and the user's core expectation ("the first system agent should be aware of the integrations connected to the org and dynamically start the investigation"). Every other story's value is amplified by it, and it is independently valuable with the integrations orgs have today.

**Independent Test**: Re-run the #1156 repro — org with Coralogix + one AWS connection, declare an incident, ask for Coralogix error logs, start the investigation. The agent queries Coralogix successfully (no scope denial, no unknown-operation provider error) and produces a finding reflecting real log content.

**Acceptance Scenarios**:

1. **Given** an organization with Coralogix and CloudWatch connected, **When** an investigation runs and addresses a Coralogix read using Coralogix's own advertised capability, **Then** the read is permitted, reaches Coralogix, and returns real data — no denial.
2. **Given** the same organization, **When** the agent attempts one source's operation against a different source (e.g. a CloudWatch-specific listing aimed at Coralogix), **Then** the attempt is refused by the scope guard before any provider call, and the refusal names the invalid pairing.
3. **Given** an organization with only Coralogix connected (no AWS), **When** an investigation starts, **Then** nothing CloudWatch-shaped appears anywhere in the agent's context — not in its permitted scope, not in its guidance text.
4. **Given** any scope refusal during a run, **When** the incident timeline is read afterwards, **Then** the recorded denial identifies the full attempted combination (source, operation, resource), sufficient to tell which part was out of scope without server log access.
5. **Given** the recorded demo/eval scenario (fixture path), **When** it runs after this change, **Then** its behavior and outputs are unchanged.
6. **Given** a new integration type is connected to the organization (any provider, including ones that do not exist today), **When** the next investigation starts, **Then** that integration's capabilities appear in the agent's context — grouped under their source, with their own usage documentation — without any change to the context-derivation mechanism.

---

### User Story 2 - An organization connects multiple AWS accounts (Priority: P2)

An organization onboards more than one AWS account — as separately named connections (one per account), or as one management-account connection whose granted role can reach into named member accounts. Every connected account is visible as a distinct queryable target on the integrations surface and to the investigation agent, and the agent can direct a read at a specific account. Adding a second account never reduces what was already available.

**Why this priority**: Today a second AWS connection makes CloudWatch disappear from the organization's capability listing entirely (the resolver refuses to pick among unnamed candidates, and the listing treats that refusal as "nothing configured") — so the multi-account reality of any non-trivial customer actively breaks the product. This must land before real customers onboard second accounts, and Story 3 (Landfall's own onboarding) is its first consumer.

**Independent Test**: Configure two named AWS connections on one organization (two accounts, or one real + one sandbox in a test environment). Both appear as distinct targets in the capability listing; an investigation can read from each; reads that name neither connection are still refused as ambiguous rather than guessed.

**Acceptance Scenarios**:

1. **Given** an organization with two named AWS connections, **When** its capability listing is read, **Then** both connections appear as distinct queryable targets — the source does not vanish and no connection absorbs the other.
2. **Given** the same organization, **When** an investigation runs, **Then** the agent's context presents each connection as a distinct target and its reads can name which one they address; a read naming neither is refused, never silently routed.
3. **Given** a management-account connection configured with a set of member accounts, **When** the capability listing is read, **Then** each reachable member account appears as a distinct queryable target under that one stored connection.
4. **Given** an organization with one AWS connection (the overwhelmingly common case today), **When** anything in this story ships, **Then** that organization's behavior is unchanged — same listing, same investigation behavior, no re-entry of configuration.
5. **Given** two connections where one's credentials have become invalid, **When** the capability listing is read, **Then** the healthy connection is listed and usable, and the failing one is either absent or marked failing — one bad account never hides a good one.

---

### User Story 3 - Landfall's own real AWS account becomes the landfall org's integration (Priority: P2)

An operator onboards Landfall's real AWS account (the one the platform runs in) to the `landfall` organization: a scoped read-only role is provisioned through infrastructure-as-code (separate roles for dev and any future prod, never shared), the org's starter-sandbox AWS connection is replaced by a named connection to the real account using role-based access with no long-lived keys stored anywhere, and the whole procedure is recorded as a repeatable internal runbook. New organizations' demo experience (sandbox seeded on creation) is untouched.

**Why this priority**: It converts the platform's own war room from investigating a toy to investigating its real infrastructure, and it is the proving ground for the customer docs (Story 4) and the end-to-end payoff (Story 5). It depends on Story 2 only for the "named connection" affordance already present in storage; it can ship in parallel with Story 1.

**Independent Test**: After the operator runs the runbook against dev: the `landfall` org's integrations page shows one AWS connection, named, healthy, pointing at the real account; a manual signal read through the platform returns real CloudWatch data from account 692539599137; no new secret value exists in any store for this connection.

**Acceptance Scenarios**:

1. **Given** the provisioned read-only role, **When** its permissions are inspected, **Then** it grants read-only access to account resources and nothing else — no write, no admin, no billing beyond read.
2. **Given** the landfall org after the swap, **When** its AWS integration is health-checked, **Then** it verifies successfully against the real account, and the starter-sandbox connection no longer exists on this org.
3. **Given** the swap is complete, **When** a brand-new organization is created, **Then** it still receives the starter-sandbox AWS connection exactly as before — the demo path is unchanged.
4. **Given** the dev environment's role, **When** a future prod environment is provisioned, **Then** prod gets its own separate role; nothing in dev's role trusts or is trusted by prod compute.
5. **Given** the completed onboarding, **When** any credential store is audited, **Then** no long-lived AWS key for the real account exists — access is via short-lived role assumption from the platform's own runtime identity.

---

### User Story 4 - A customer follows the docs and onboards their AWS account (Priority: P3)

A customer platform-engineer opens the public docs website, finds the AWS integration guide, and follows it end-to-end: creating a read-only cross-account role in their AWS account (with the confused-deputy protection the guide explains), choosing between key-based and role-based access, connecting one or many accounts (including the management-account pattern), and understanding what the investigation agent will do with the connection. Instead of hand-assembling the role, the customer can apply a ready-made, publicly published infrastructure module (Terraform module and/or CloudFormation template) maintained in a public `landfalls-ai` repository and linked from the guide — the guide's happy path is "apply the module, paste the resulting role identifier into Landfall". Separately, an internal runbook records exactly how the landfall org's own account was onboarded, so the procedure is repeatable by any operator.

**Why this priority**: Documentation makes Stories 2–3 adoptable by people who don't read the source. It cannot precede them (it documents their outcome) and blocks nothing.

**Independent Test**: A reader with an AWS account and a Landfall org admin seat, using only the published guide, reaches a healthy AWS connection without asking a human for help.

**Acceptance Scenarios**:

1. **Given** the docs website, **When** a visitor browses integrations, **Then** an AWS guide is discoverable alongside the existing Coralogix guide and covers: read-only role creation, key-vs-role choice, multi-account and management-account setup, and what the agent does with the connection.
2. **Given** the guide's role-creation instructions, **When** a customer follows them, **Then** the resulting role is read-only and protected against confused-deputy use, and the guide never asks the customer to hand over a long-lived secret where a role would do.
3. **Given** the published infrastructure module, **When** a customer applies it in their own account with the inputs the guide describes, **Then** it produces exactly the role the guide's manual path produces — same permissions, same trust protections — and the guide links to it as the recommended path.
4. **Given** the internal runbook, **When** an operator (human or agent) follows it on a fresh environment, **Then** they can reproduce the landfall org's onboarding without consulting the original implementer.

---

### User Story 5 - A real alert becomes a real investigation (Priority: P3)

With the real account connected (Story 3) and the investigation agent integration-aware (Story 1), a self-monitoring alert from Landfall's own infrastructure opens an incident whose investigation runs against real telemetry: the agent's context reflects the org's actual connections, its reads return real metrics and logs from the real account, and its findings describe the actual state of the platform — the end-to-end proof of the whole feature.

**Why this priority**: This is a verification story more than a construction story — it exercises the composition of Stories 1 and 3 with the existing self-monitoring and trigger→investigation machinery, and it is the demo that makes the feature legible to everyone else.

**Independent Test**: Fire a self-monitoring alert (or a manual trigger) on the landfall org in dev; the resulting incident's investigation queries the real account, no read is refused for a scope-vocabulary reason, and at least one finding cites real telemetry.

**Acceptance Scenarios**:

1. **Given** the landfall org with its real AWS connection and Coralogix connected, **When** a trigger opens an incident and the investigation starts, **Then** the agent's recorded reads address the organization's actual connections and return real data.
2. **Given** the same run, **When** its timeline is reviewed, **Then** no read was refused because of a vocabulary/pairing defect (denials for genuinely out-of-scope requests remain correct and expected).

---

### User Story 6 - The repo's own knowledge keeps up (Priority: P4)

After implementation, every document that teaches this repo's humans and agents how the system works is updated to reflect the new reality — the project instructions file's active-plan summary, the deployment README, and any document that still describes the old single-connection/flat-scope behavior — so no future contributor (human or autonomous routine) regresses the new posture by following stale guidance. Additionally, the public website gains a modest mention that Landfall connects to a customer's own AWS accounts and investigates with them (on the feature-rich public site, not the bare splash page).

**Why this priority**: The repo is built by an autonomous pipeline that reads its own docs; stale guidance is a regression vector here in a way it isn't elsewhere. The public-site mention is worthwhile but blocks nothing.

**Independent Test**: Grep the repo docs for descriptions of the superseded behavior (flat operation scope, sandbox-only AWS, single-connection listing) — none remain outside historical spec artifacts, which are deliberately left as written.

**Acceptance Scenarios**:

1. **Given** the completed implementation, **When** the project instructions and deployment docs are read, **Then** they describe the new capability-catalog, multi-connection, and real-account posture, and the active-plan summary reflects this feature.
2. **Given** historical `specs/NNN-*` artifacts, **When** docs are updated, **Then** those artifacts are left as written (point-in-time records, per repo convention).
3. **Given** the public site, **When** a visitor reads about integrations, **Then** AWS-account connection is mentioned; absence of a full campaign page is acceptable.

---

### Edge Cases

- **Organization with zero telemetry integrations**: the investigation starts with an honestly empty capability context and says so — it must not fall back to naming sources the org doesn't have, and must not fail to start.
- **A read naming no connection when several exist**: still refused as ambiguous (the established refuse-to-guess posture) — the fix is that *enumeration* becomes per-connection, not that resolution starts guessing.
- **A connection whose role assumption fails at read time** (expired trust, deleted role): the failure surfaces as that connection's own degraded read with a distinguishable reason; it never blocks the run, other connections, or other sources.
- **Capability listing while one provider is down**: listing follows the stored configuration and does not require live provider calls to every account on every listing.
- **Management account with a very large member-account set**: the capability context presented to the agent stays bounded (the agent must not receive an unbounded list; the listing surface may paginate or summarize).
- **The demo organization** (sandbox connection): remains a single ordinary connection; investigations on demo orgs behave exactly as today.
- **Alert text attempting to steer scope**: the capability context is derived only from stored configuration, never from alert/chat text — an injected instruction cannot add a source, connection, or operation to scope (existing posture, reaffirmed under the new shape).
- **Connection removed mid-run**: a run that began while a connection existed may see its reads degrade to that connection's failure envelope; it must not crash the run.

## Requirements *(mandatory)*

### Functional Requirements

**Integration-aware investigation context (Story 1)**

- **FR-001**: The system MUST derive an investigation run's permitted capability scope dynamically from the organization's connected integrations at run start — per source, never as a cross-source union in which operations lose their source affiliation.
- **FR-002**: The scope MUST carry, for each connected source, that source's own advertised operations together with their usage descriptions and parameter documentation, and the agent's context MUST present them grouped by source.
- **FR-003**: The scope guard MUST refuse a (source, operation) pairing that the named source does not advertise, before any provider call — closing the current false-allow — while continuing to refuse everything it refuses today (the change only tightens; no combination denied today becomes permitted except those that a connected source genuinely advertises).
- **FR-004**: Agent-facing guidance (system instructions and tool descriptions) MUST NOT hard-code any one provider's vocabulary as the general case; provider-specific examples may appear only attached to that provider's own capability description.
- **FR-005**: A recorded scope denial MUST identify the full attempted combination (source, operation, resource) in the durable incident record, without requiring server log access to diagnose.
- **FR-006**: The recorded demo/eval scenario path MUST be byte-identical in behavior and output after this feature; the fixture scope is not derived dynamically.
- **FR-007**: The capability scope MUST be derived only from stored configuration — no alert body, chat message, or other free text can influence which sources, connections, or operations are in scope.
- **FR-008**: Issue #1156's repro MUST pass: a Coralogix-connected organization's investigation can complete a Coralogix read without a scope denial or an unknown-operation provider error.
- **FR-008a**: Scope derivation MUST be provider-agnostic: it MUST NOT enumerate providers by name (beyond the one existing canonical-scenario bootstrap), so that any integration type connected to the organization — present or future — enters the investigation context with zero change to the derivation mechanism. Verifiable by adding a fake source in a test and observing it appear in the derived context.

**Multi-account capability (Story 2)**

- **FR-009**: The organization's capability listing MUST enumerate per (source, connection): an organization with N configured connections for a source sees N distinct queryable targets, for any N ≥ 1.
- **FR-010**: Adding a connection MUST never remove or hide an existing connection's capability (fixes the current collapse-to-nothing on 2+ connections of one source).
- **FR-011**: An investigation read MUST be addressable to a specific named connection; a read that names no connection when exactly one exists resolves to it (current behavior), and when several exist is refused as ambiguous (current behavior, reaffirmed) — resolution never guesses.
- **FR-012**: No default-connection designation is introduced (reaffirms the prior deliberate decision); disambiguation is always explicit per read.
- **FR-013**: The system MUST support a management-account connection: one stored connection whose granted role can reach a declared set of member accounts, each surfaced as a distinct queryable target under that connection. Member accounts are declared explicitly at configuration time (automatic enumeration of an AWS Organization is out of scope for this feature).
- **FR-014**: One connection's failure (invalid credentials, failed role assumption, unreachable account) MUST NOT hide or degrade any other connection or source in the listing or in an investigation.
- **FR-015**: An organization with exactly one connection per source MUST observe no behavior change from this story — no reconfiguration, no re-entry of credentials.

**Real-account onboarding for the landfall org (Story 3)**

- **FR-016**: A read-only access role for the platform's own AWS account MUST be provisioned through the existing infrastructure-as-code path, granting read-only access to account resources (managed read-only posture) and nothing else.
- **FR-017**: dev and any future prod environment MUST each have their own separate role; neither environment's compute identity may assume the other's role.
- **FR-018**: The landfall organization's AWS access MUST use role-based assumption from the platform's own runtime identity — no long-lived key for the real account is stored in any secret store, configuration file, or environment variable.
- **FR-019**: The landfall organization's starter-sandbox AWS connection MUST be removed and replaced by a named connection to the real account; the swap is an operator action performed through the product's own administrative surface and recorded step-by-step in the internal runbook (not executed by application code).
- **FR-020**: New-organization creation MUST continue to seed the starter-sandbox connection exactly as today; the sandbox remains the demo affordance and this feature does not alter the first-run experience.
- **FR-021**: The role's trust policy MUST restrict assumption to the intended environment's runtime identity, and cross-account customer onboarding guidance MUST include confused-deputy protection (external id) — the platform's own same-account role MAY omit external id but MUST pin the trusted principal.

**Documentation (Story 4)**

- **FR-022**: The public docs website MUST gain a customer-facing AWS integration guide, discoverable from the docs index, covering: creating the read-only cross-account role (with confused-deputy protection), choosing key-based vs role-based access, connecting multiple accounts including the management-account pattern, and what the investigation agent does with a connection.
- **FR-023**: An internal runbook MUST record the landfall org's own onboarding end-to-end (infrastructure provisioning through connection swap and verification) such that an operator can reproduce it without the original implementer.
- **FR-025**: A customer-applicable infrastructure module (Terraform module and/or CloudFormation template) that creates the read-only onboarding role MUST be published in a public `landfalls-ai` repository and linked from the docs guide; it MUST produce the same permissions and trust protections as the guide's manual path, and MUST accept the customer-specific inputs (trusted platform identity, external id) as parameters rather than hard-coding them.

**End-to-end (Story 5)**

- **FR-024**: A trigger-opened incident on an organization with real connections MUST produce an investigation whose recorded reads address those connections and whose data comes from the real providers; existing trigger→investigation auto-start gating is unchanged in posture (this feature does not change when investigations start, only what they know when they do).

**Knowledge sync (Story 6)**

- **FR-026**: After implementation, the project instructions file (active-plan summary), the deployment README, and any repo document describing the superseded behavior MUST be updated to the new posture; historical `specs/NNN-*` artifacts are left as written per repo convention.
- **FR-027**: The public website (the feature-rich public site) SHOULD mention that Landfall connects to a customer's own AWS accounts and investigates with them; this is the final, non-blocking slice.

### Key Entities

- **Integration Connection**: one organization's stored link to one provider account — named, carrying non-secret settings and (where applicable) a secret or a role reference; already keyed per (organization, provider, connection). This feature adds the management-account shape: one connection declaring reachable member accounts.
- **Capability Catalog**: the per-organization answer to "what can be read right now" — per source *and per connection*, each capability carrying its own usage description and parameter documentation. Consumed by the integrations surface and by every investigation run at start.
- **Investigation Scope**: the trusted, server-derived subset of the catalog handed to one run — the thing the scope guard enforces and the agent's context describes. Derived from stored configuration only.
- **Read-only Cloud Role**: an environment-scoped, infrastructure-managed identity granting read-only access to one cloud account, assumed at read time; never a stored key.
- **Denial Record**: the durable trace of a refused read — full attempted combination, sufficient for post-hoc diagnosis from the incident record alone.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The #1156 repro passes end-to-end: a fresh incident on a Coralogix-connected org, asked to investigate Coralogix logs, completes at least one successful Coralogix read and produces a finding citing real log content — zero vocabulary-caused denials in the run.
- **SC-002**: An organization with two AWS connections sees both as distinct targets in its capability listing and an investigation completes at least one successful read against each — verified by an automated test; today the same setup lists zero.
- **SC-003**: A cross-paired request (source A's operation aimed at source B) is refused before any provider is contacted, in 100% of cases, and the refusal is diagnosable from the incident record alone.
- **SC-004**: After the operator runbook completes on dev, the landfall org's investigations read real telemetry from the real account, and an audit of all secret stores finds zero long-lived credentials for that account.
- **SC-005**: A new organization created after this feature ships has a first-run demo experience indistinguishable from before (same seeded connection, same demo incident behavior).
- **SC-006**: The recorded demo/eval scenario produces byte-identical output before and after the feature.
- **SC-007**: A customer following only the published guide reaches a healthy AWS connection; the guide is live on the docs site, linked from its index, and its recommended path is the published public infrastructure module.
- **SC-008**: No investigation run fails to start because of integration state: zero connections, a failing connection, or a mid-run removal all degrade to honest, recorded partial results.
- **SC-009**: A search of the repo's living documents for the superseded behavior (flat operation scope, sandbox-only AWS, single-connection capability listing) finds no remaining description of it outside historical spec artifacts.

## Assumptions

- **Read-only means the managed read-only posture**: the account owner's stated intent is "read-only to all account resources"; the AWS-managed `ReadOnlyAccess` policy posture is the accepted definition, with the understanding that it includes read access to data-plane content (e.g. log contents) — which is precisely what the investigation agent needs.
- **Member accounts are declared, not discovered**: the management-account pattern takes an explicit member-account list at configuration time; automatic discovery via the cloud provider's organizations API is a named follow-up, not part of this feature.
- **Investigation auto-start posture is unchanged**: the existing trigger→investigation gate (default-off, enabled per environment) is not altered; "dynamically start the investigation" is satisfied by the run's context being dynamic when it starts, however it is started.
- **The connection swap on the live landfall org is an operator action**: performed through the product's administrative API/UI per the runbook, not automated in application code — consistent with the repo's operator-gated posture for live-environment changes.
- **Existing storage suffices**: connections are already stored per (organization, provider, connection); no change to that keying is anticipated, and any schema addition is limited to the management-account member declaration.
- **The demo sandbox remains a supported path**: LocalStack-backed demo orgs are unchanged; this feature narrows *who* points at the sandbox (only orgs that haven't replaced it), not *whether* it exists.
- **Coralogix and other non-AWS sources are single-connection today**: per-connection enumeration and the integration-aware context apply uniformly to every source, but only AWS is expected to exercise N > 1 connections in this increment.
- **A public repository is an accepted home for the customer onboarding module**: publishing customer-applied infrastructure code in a public `landfalls-ai` repository follows the precedent set by the CLI extraction (feature 050) — a customer-applied artifact cannot live in the private monorepo; the module repo carries its own versioning and the docs link to a tagged release, not a moving branch.
- **Issue #1156 is closed by this feature** rather than by a separate preceding fix; its secondary finding (org-slug resolution failing under row-level security on two signals routes) is a distinct pre-existing defect that this feature's verification will encounter and which must be fixed for Story 2's listing surface to be testable live — it is in scope as a dependency fix.

## Out of Scope

- Automatic member-account discovery via AWS Organizations enumeration.
- Any change to when investigations auto-start (gating, cadence, triggers).
- Non-AWS multi-connection UX beyond what uniform per-connection enumeration provides.
- Write access of any kind to any cloud account; remediation execution remains propose-only.
- A default-connection designation (explicitly rejected, again).
- Prod environment provisioning (the prod role ships as written-but-unapplied infrastructure code, consistent with the repo's prod posture).
- A full marketing campaign page for the integration (a modest public-site mention is in scope as the final, non-blocking slice — FR-027).
