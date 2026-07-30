# Feature Specification: Secured AWS Infrastructure (Terraform)

**Feature Branch**: `035-secured-aws-infra`
**Created**: 2026-07-29
**Status**: Draft
**Input**: User description: "I want to plan a secured AWS infra ( only using terraform ) that will serve all the app, it should have a dev env and a prod env. the dev should be accessible externaly, prod should be available throuogh the landing page. we should plan this by using free aws tier cause i have only 200$ free credit. current application will not have to be scaled later on i will move to k8s."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Stakeholder reviews a live dev build (Priority: P1)

A teammate or stakeholder who is not on the engineering team wants to try the current build of Landfall before it ships to production. They're given a URL, open it from any network (home, office, mobile), and reach a fully working copy of the application — no VPN, no localhost, no special setup.

**Why this priority**: Without an externally reachable dev environment, every review cycle depends on someone's laptop or a screen-share. This is the fastest path to "anyone can see the real thing," which the team needs continuously, not just at release time.

**Independent Test**: Open the dev URL from a network that has never touched the project's infrastructure (e.g., a phone on cellular data) and complete a normal sign-in/org-creation flow, with no prior access grant beyond the URL itself.

**Acceptance Scenarios**:

1. **Given** the dev environment is deployed, **When** a person visits its public URL from any external network, **Then** they reach a working copy of the application (not a placeholder, error page, or access-denied screen).
2. **Given** the dev environment is deployed, **When** infrastructure changes are applied via Terraform, **Then** the dev URL keeps working throughout with no manual console intervention required.

---

### User Story 2 - A visitor reaches production through the landing page (Priority: P1)

A prospective user hears about Landfall, visits the public landing page, and clicks through to sign in and create their organization. The landing page is the front door; the product application is what they land in.

**Why this priority**: This is the actual acquisition path for real users and mirrors the flow already built between the marketing site and the product app — production infrastructure has to carry that same relationship, or the two pieces of work don't connect.

**Independent Test**: Starting only from the production landing page's public URL, click through to the sign-in flow and confirm it resolves to a live, working production instance of the product application.

**Acceptance Scenarios**:

1. **Given** the production environment is deployed, **When** a visitor opens the landing page and selects "Create your organization" or "Sign in," **Then** they arrive at a working production instance of the product application.
2. **Given** the production environment is deployed, **When** the underlying application instance is inspected, **Then** it is a distinct, isolated deployment from the dev environment (separate data, separate compute).

---

### User Story 3 - Operator stays inside the $200 budget (Priority: P1)

The person paying the AWS bill needs both environments running without accidentally spending past their available credit. They want to know, before it happens, if spend is trending toward the ceiling.

**Why this priority**: Exceeding the credit turns a side project into an unexpected bill. This isn't a nice-to-have — it's the constraint that shapes every other infrastructure decision in this spec.

**Independent Test**: Review the cost-monitoring configuration and confirm an alert fires at a defined spend threshold before the $200 ceiling is reached, without waiting for an actual overspend to occur.

**Acceptance Scenarios**:

1. **Given** both environments are running, **When** combined AWS spend crosses a defined warning threshold, **Then** the operator is notified before the $200 ceiling is reached.
2. **Given** the infrastructure is provisioned, **When** its resource choices are reviewed, **Then** each one is either AWS Free Tier-eligible or has been deliberately chosen despite a cost, with that cost accounted for in the budget.

---

### User Story 4 - Infrastructure meets a baseline security bar (Priority: P2)

Even though the application isn't at scale yet, it still handles real user accounts and incident data. The operator wants the infrastructure to follow standard cloud security hygiene from day one, not as a retrofit later.

**Why this priority**: Security is cheaper to build in than to bolt on, and the project's own engineering principles treat it as first-class, not a later hardening pass. This is P2 rather than P1 only because it's a quality bar applied across User Stories 1–3, not a standalone user journey.

**Independent Test**: From outside the network, attempt to reach the database or cache directly (by IP or discovered endpoint) and confirm it is unreachable; confirm all public endpoints only serve traffic over TLS.

**Acceptance Scenarios**:

1. **Given** the infrastructure is provisioned, **When** an external actor scans for open resources, **Then** only the intended web/application entry points are reachable — data stores and internal services are not.
2. **Given** the infrastructure holds application secrets (database credentials, signing keys, API keys), **When** those secrets are inspected, **Then** they live in a managed secrets store, never in plaintext in Terraform source or state files committed to version control.
3. **Given** an infrastructure component needs to act (e.g., an application reading a secret, a deploy pipeline updating a service), **When** its permissions are reviewed, **Then** it holds only the specific permissions it needs, not broad or administrative access.

---

### Edge Cases

- What happens when combined spend crosses the warning threshold but before the hard ceiling — does the system only notify, or does it also restrict further provisioning?
- What happens if the dev environment is left running unattended for an extended period — is idle cost acceptable, or does it need to be bounded?
- How does the system behave if a Terraform apply to one environment fails partway through — must the other environment be unaffected?
- What happens when someone tries to reach the production application's URL directly, without having come from the landing page first? Resolved: this works normally — the landing page is the advertised entry point, not an access gate (matches the existing `apps/marketing` → `apps/web` link pattern); the prod application keeps its own directly-reachable URL so magic-link emails and returning users are unaffected.
- How does the system handle a visitor to the dev URL who isn't a known teammate — is any content or functionality restricted for them beyond the application's normal sign-in gate?

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The infrastructure MUST be defined entirely as Terraform code — no resource may depend on manual, console-only setup to exist or to be reproduced.
- **FR-002**: The system MUST provide two isolated environments, "dev" and "prod," with separate compute and data resources — no environment shares a database, cache, or application instance with the other.
- **FR-003**: The dev environment MUST be reachable from the public internet at a stable URL, independent of any VPN, allowlist, or private network requirement.
- **FR-004**: The production environment MUST be reachable by end users starting from the public landing page, which links through to the product application's sign-in and organization-creation flow. The landing page is the advertised entry point, not an access gate — the prod application also has its own directly-reachable public URL (matching the existing `apps/marketing` → `apps/web` link pattern), so direct navigation, bookmarks, and magic-link emails keep working without restriction.
- **FR-005**: The system MUST deploy the product application, its backend services, and the public landing page to both the dev and prod environments.
- **FR-006**: The system MUST keep combined AWS spend across both environments within the operator's available $200 credit, preferring AWS Free Tier-eligible resources wherever the workload allows. The $200 credit is a one-time ceiling for a bounded evaluation/testing window — the infrastructure does not need to be designed to run indefinitely on free-tier cost alone; environments may be paused or torn down once the evaluation window ends.
- **FR-007**: The system MUST notify the operator when combined spend crosses defined warning thresholds, before the budget ceiling is reached.
- **FR-008**: The infrastructure MUST place any resource that does not need direct public exposure (databases, caches, internal services) in a private network segment, reachable only from the application's own public entry points.
- **FR-009**: The system MUST store application secrets (database credentials, signing keys, third-party API keys) in a managed secrets store, never embedded in Terraform source or state committed to version control.
- **FR-010**: The system MUST serve every public endpoint over encrypted transport (TLS) and encrypt data at rest for storage and database resources.
- **FR-011**: The system MUST grant each infrastructure and application component only the AWS permissions it needs to function, not broad or administrative access.
- **FR-012**: The system MUST NOT provision for horizontal scaling, multi-instance redundancy, or high availability beyond a single instance per service — the current application does not need to scale, and scaling is planned separately via a future Kubernetes migration that is out of scope here.
- **FR-013**: The Terraform codebase MUST keep dev and prod configuration separated (e.g., distinct state and variable sets per environment) so a change intended for one environment cannot unintentionally alter the other.
- **FR-014**: The system MUST route production and dev traffic to their respective environments over the operator's `landfalls.ai` domain, delegated to AWS for DNS management, with subdomains distinguishing dev from prod (and the landing page from the product application).
- **FR-015**: When combined spend reaches the budget ceiling, the system MUST automatically stop billable compute, not only notify the operator — a notification alone does not satisfy this requirement, since it depends on someone seeing and acting on it in time.
- **FR-016**: The system MUST mitigate repeated/automated (bot) request traffic driving up cost, at minimum via per-IP rate limiting at the application entry point and the AWS-provided baseline DDoS protection that applies automatically to every public resource — this is a baseline requirement; stronger (WAF-grade) protection against distributed abuse is a documented, costed option the operator can opt into, not required by default.
- **FR-017**: The system MUST NOT open network access for administrative/maintenance purposes (e.g., shell access) on any public-facing security group — administrative access MUST use an AWS-native session mechanism that requires no inbound port.

### Key Entities

- **Environment**: A named, isolated deployment target (`dev` or `prod`) — has its own compute, data, network boundary, and public URL; changes to one must not affect the other.
- **Budget Guardrail**: The $200 spend ceiling and its warning thresholds — tracked across both environments combined, not per-environment.
- **Network Boundary**: The division between publicly reachable resources (web/application entry points) and privately reachable resources (data stores, internal services) within each environment.
- **Managed Secret**: Any credential or key the application needs at runtime (database credentials, signing keys, third-party API keys) — stored outside of source/state, injected at runtime.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person with no prior access to the project can open the dev environment's URL from an external network and reach a fully working copy of the application within 5 seconds of DNS resolution.
- **SC-002**: A first-time visitor can go from the production landing page to a successfully created organization without leaving the intended path (landing page → sign-in → verify → create organization), on the first attempt.
- **SC-003**: Combined AWS spend for both environments stays at or under $200 for the operator's evaluation period, with a notification delivered at 50%, 80%, and 100% of that ceiling.
- **SC-004**: Either environment can be stood up or fully torn down via Terraform alone, with zero manual console steps, in under 20 minutes.
- **SC-005**: An external scan of each environment's public IP/domain surface finds no reachable database, cache, or internal service — only the intended web/application entry points respond.
- **SC-006**: Recovering from an accidental Terraform change to one environment (via `terraform plan`/state review) never requires touching the other environment's resources or state.
- **SC-007**: The budget's automatic spend-cap action is verifiably armed and correctly targets both environments' billable compute, confirmed by configuration review — without needing to actually reach $200 to prove it works.
- **SC-008**: A deliberate burst of repeated requests from a single source against either environment's API is measurably throttled rather than being served without limit or degrading the instance for other users.

## Assumptions

- "All the app" means the product application, its backend API/services, and the public landing page, as they exist in the project today — this spec does not introduce new application features, only where and how the existing ones run.
- "Free AWS tier" refers to AWS's standard Free Tier program (always-free and 12-month-free resources) combined with the operator's $200 promotional credit; resources outside Free Tier are acceptable only when a Free Tier option can't reasonably meet a requirement, and their cost must be accounted for in the budget guardrail.
- This AWS/Terraform environment is additional infrastructure alongside whatever the project already documents (e.g., an existing Vercel/Fly.io path); this spec does not decommission any other deploy path unless stated otherwise later.
- "Externally accessible" for the dev environment means reachable over the public internet at a stable URL; the application's own sign-in flow still governs who can actually use it once they arrive — dev is not intended to be anonymous or open-write beyond that.
- "Secured" in this spec means baseline cloud security hygiene — network isolation, least-privilege access, encryption in transit and at rest, and managed secret storage — not a formal compliance certification (SOC 2, HIPAA, PCI), which is out of scope.
- Because the application is expected to move to Kubernetes once it needs to scale, this Terraform codebase is scoped to reliably run dev and prod as they exist today — it is not expected to be a long-lived, highly reusable platform for future scaled workloads.
- **This architecture is deliberately, explicitly an interim, cost-minimized evaluation environment — not the final production target.** Every "leave this out" decision in this spec and its plan (Keycloak dropped from dev specifically, no WAF-grade bot protection by default, a single instance with no HA) is a direct trade against the $200 budget, not a judgment that those things don't matter — prod already keeps Keycloak so enterprise SSO/SCIM/CLI-OAuth work in the one environment real users reach. When the product moves to real production scale beyond this budget-capped setup, the expectation is: stronger bot/DDoS protection (WAF + CloudFront in front of the API, research.md Decision 12 Tier B) is added, and the deployment likely moves to the already-documented Kubernetes/Helm path (`deploy/helm/landfall`) rather than scaling this Terraform codebase in place. This environment proves the product works and lets people reach it cheaply in the meantime — it is not where the team should try to bolt on production-grade features under budget pressure.
- The operator owns `landfalls.ai` and will delegate it to AWS (Route 53) for this infrastructure. This differs from `landfall.app`, which existing application code references in a few places (e.g., outbound email sender address, an SCIM documentation link) — reconciling those references is out of scope for this infrastructure spec and is noted here as a follow-up, not something this work resolves.
- The $200 credit funds a bounded evaluation window, not indefinite operation — the infrastructure is not required to include auto-shutdown/scheduling automation, but should not make teardown (via Terraform) harder than a normal `terraform destroy`.
- **In dev**, "the product application" means its existing native, passwordless magic-link sign-in only — not enterprise SSO, not SCIM provisioning, and not the `landfall` CLI/MCP edge-bridge's OAuth login. Those three all depend on Keycloak, which dev does not deploy (verified in code: the magic-link flow is already self-contained and independent of it). This is a deliberate scope choice for dev specifically, not a gap — it keeps dev's instance size (and cost) down, and nothing in User Story 1 needs those enterprise features. **Prod deploys Keycloak** and all three are functional there.
- **Known gap, flagged and explicitly NOT resolved by this spec**: the diagnosis (investigator) agent's production model provider — Claude via AWS Bedrock, per `specs/004-diagnosis-agent/research.md` — is decided but not implemented in code (`libs/diagnosis-agent/src/model.mjs` only wires the Ollama branch, which was only ever meant for a developer's own workstation, not a deployed environment). This infrastructure grants the IAM permissions and network path Bedrock needs (research.md Decision 13) so nothing blocks that work when it happens, but the diagnosis agent will not functionally run a real investigation in either deployed environment until that application-side gap is closed. That is separate application work, not part of this Terraform-only feature.
