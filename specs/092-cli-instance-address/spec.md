# Feature Specification: One coherent Landfall address for the shipped CLI

**Feature Branch**: `092-cli-instance-address`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "The `landfall` CLI, distributed publicly via Homebrew, has no working notion of which Landfall instance it talks to, so the documented onboarding path (`brew install landfall` then `landfall login`) fails for every customer."

## Problem Evidence *(verified, not inferred)*

Reproduced live by the operator on a clean machine, and confirmed by reading the shipped
`v0.2.0` source and by DNS lookup:

| What the CLI wants to reach | Its shipped default | Reality |
|---|---|---|
| The web app, for the `landfall login` browser handoff | `http://localhost:5173` | A monorepo developer's local dev server. Nothing listens on a customer machine. |
| The API, for joining incidents and for hook commands | `http://localhost:3001` | A monorepo developer's local API. Nothing listens on a customer machine. |
| The API, for `landfall connect aws` | `https://api.landfalls.ai` | **Does not resolve.** No such host exists. |
| The documentation, linked from failure messages | `https://docs.landfalls.ai` | **Does not resolve.** The live docs host is a different name. |

The only hostnames that actually resolve today are the apex marketing site and the three
`*-dev` hosts serving the single live environment. `app.landfalls.ai`, `api.landfalls.ai`
and `docs.landfalls.ai` resolve nowhere.

The observable result is the reported failure: `landfall login` prints a `localhost:5173`
address, opens the browser, and the browser reports a connection error. The CLI itself
reports no problem at all, because from its point of view it did its job.

**Root cause**: the CLI was extracted from the monorepo into its own public repository with
its local-development defaults left intact. Those defaults optimise for the handful of
people who run the whole platform on their own laptop, at the cost of every customer who
installs the published artifact. For a publicly installable program that priority is
inverted. Each feature that later touched the CLI then invented its own separate default,
which is why there are now four of them and no single answer to "where is Landfall".

**Not a defect**: the Homebrew output the operator flagged as install errors is not an
error. Those lines are informational caveats emitted by the `node` dependency about how
Homebrew compiled it. The installation succeeded; the CLI ran. Only the sign-in failed.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A new customer signs in successfully (Priority: P1)

Someone who has never used Landfall follows the published instructions: install the CLI,
then run `landfall login`. Their browser opens on a real Landfall sign-in page, they
authenticate the way their organization normally does, and the terminal confirms they are
signed in. They never set an environment variable, never edit a config file, and never
consult a troubleshooting page.

**Why this priority**: this is the entire documented entry point to the product. Until it
works, nothing else in the CLI is reachable by a customer, and every downstream capability
(connecting agents, joining a war room, connecting a cloud account) is unreachable too.
This single story is the minimum viable fix.

**Independent Test**: on a machine with no Landfall environment variables set and no local
development stack running, install the published CLI and run the sign-in command. Success
is a completed sign-in. This is testable with no other part of the feature present.

**Acceptance Scenarios**:

1. **Given** a clean machine with no Landfall configuration of any kind, **When** the user runs the sign-in command, **Then** the browser opens on a reachable Landfall address and the sign-in completes.
2. **Given** a clean machine, **When** the sign-in command prints the address it is opening, **Then** that address is a publicly resolvable Landfall host, not a local one.
3. **Given** a completed sign-in, **When** the user runs any other command that needs an account, **Then** it succeeds without further configuration.

---

### User Story 2 - Every command agrees on where Landfall is (Priority: P2)

A signed-in user runs the other commands the CLI offers: joining an incident, wiring up
their coding agents, connecting a cloud account. Each one talks to the same Landfall
instance they signed in to. None of them silently targets a different address.

**Why this priority**: signing in successfully but then having a later command reach for a
different, non-existent address moves the failure later in the journey rather than
removing it. This is the difference between a fix and a partial fix, but it depends on
Story 1 having established what the address is.

**Independent Test**: after signing in, exercise each command that contacts Landfall and
confirm every one resolves to the instance the session belongs to. Verifiable by
inspecting where each command connects, with no user-visible configuration in play.

**Acceptance Scenarios**:

1. **Given** a user signed in to an instance, **When** they run any command that contacts Landfall, **Then** it contacts that same instance.
2. **Given** a user signed in to an instance, **When** a command fails and refers them to documentation, **Then** the documentation address it names is reachable.
3. **Given** the shipped program, **When** every address it can contact is enumerated, **Then** each one resolves publicly.

---

### User Story 3 - A developer or self-hoster points the CLI somewhere else (Priority: P3)

Someone running Landfall locally, or an organization running their own deployment, tells
the CLI which instance to use. Their choice is explicit, it persists across commands, and
it survives an upgrade of the CLI.

**Why this priority**: this is the capability today's defaults provide by accident. It must
survive the fix, or the fix trades one broken audience for another. It is lower priority
than the customer path only because the people who need it are far fewer and are already
capable of setting configuration.

**Independent Test**: point the CLI at a non-default instance, run the full sign-in and a
follow-up command, and confirm both used the nominated instance. Testable independently of
what the built-in default happens to be.

**Acceptance Scenarios**:

1. **Given** a user who nominates a specific instance, **When** they sign in, **Then** the CLI uses the nominated instance and not the built-in default.
2. **Given** a user who nominated an instance previously, **When** they run a later command in a new terminal session, **Then** their choice still applies without being restated.
3. **Given** a nominated instance, **When** the CLI is upgraded, **Then** the choice still applies.

---

### User Story 4 - A wrong or unreachable address explains itself (Priority: P3)

When the instance a user is pointed at cannot be reached, the CLI says so in the terminal:
which address it tried, and how to change it. The user is not handed a browser error page
to interpret.

**Why this priority**: this is what turned the reported bug into a dead end rather than a
speed bump. The operator saw a browser connection error with no indication of what the CLI
had done or how to correct it. It is separable from the other stories because it changes
only failure behaviour.

**Independent Test**: point the CLI at an address that cannot be reached and confirm the
terminal output names the address and the correction. Testable by pointing at any
unreachable host.

**Acceptance Scenarios**:

1. **Given** an instance address that cannot be reached, **When** the user runs the sign-in command, **Then** the terminal states which address failed and how to change it.
2. **Given** an instance address that cannot be reached, **When** the sign-in command runs, **Then** the user is not left waiting on a browser handoff that can never complete.
3. **Given** a local development address configured on a machine with nothing listening, **When** a command fails, **Then** the message distinguishes this from a genuine outage of the hosted service.

---

### User Story 5 - The published instructions match what ships (Priority: P4)

A reader following the public setup guide gets instructions that match the artifact they
actually receive, including how to point the CLI at a different instance if they need to.

**Why this priority**: documentation drift is real but discovered later than a hard
failure, and it cannot be finalised until the preceding stories settle what the
instructions should say.

**Independent Test**: follow the published guide verbatim on a clean machine and confirm
every command and version reference is accurate.

**Acceptance Scenarios**:

1. **Given** the published setup guide, **When** a reader follows it verbatim, **Then** every command succeeds as written.
2. **Given** the published setup guide, **When** it names a specific installable version, **Then** that version matches what the published installer actually delivers.
3. **Given** a reader who needs a non-default instance, **When** they consult the guide, **Then** the guide states how to nominate one.

---

### Edge Cases

- A user has an existing sign-in from before this change, cached against a local address that no longer applies. Their next command must resolve to a clear instruction rather than an unexplained failure.
- A user nominates an instance whose address is syntactically valid but is not a Landfall deployment. The failure must be attributable to the nominated address.
- A user nominates an instance over an unencrypted connection. The CLI must not silently treat this as normal for a remote host, while still permitting it for local development.
- A user is behind a proxy or offline. The message must distinguish "cannot reach anything" from "this specific address is wrong".
- The hosted instance is reachable but returns an unexpected response, for example an error page from an edge cache rather than the application. This must not present as a successful sign-in.
- A user sets a nominated instance and later wants to return to the default, and must be able to do so without uninstalling.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The CLI MUST have a single, coherent notion of which Landfall instance it is talking to, covering sign-in, every command that contacts the service, and every documentation address it prints.
- **FR-002**: With no configuration of any kind present, the CLI MUST target a publicly reachable hosted Landfall instance, not a local development address.
- **FR-003**: Every hostname the shipped CLI can contact or print MUST resolve publicly at the moment of release.
- **FR-004**: A user MUST be able to nominate a different instance explicitly, including a locally running one and a self-hosted one.
- **FR-005**: A nominated instance MUST persist across separate command invocations and across an upgrade of the CLI, without being restated each time.
- **FR-006**: A user MUST be able to return to the default instance after nominating another one.
- **FR-007**: When the resolved instance cannot be reached, the CLI MUST state, in the terminal, which address it attempted and how to change it.
- **FR-008**: When the resolved instance cannot be reached during sign-in, the CLI MUST NOT leave the user waiting on a browser handoff that cannot complete.
- **FR-009**: All commands MUST resolve to the same instance within a single session; no command may fall back to a different address than the one the session was established against.
- **FR-010**: The precedence between an explicit nomination and the built-in default MUST be unambiguous and documented, with the explicit nomination winning.
- **FR-011**: The published setup documentation MUST match the artifact the published installer delivers, including any version it names.
- **FR-012**: The published setup documentation MUST state how to nominate a non-default instance.
- **FR-013**: The change MUST reach customers through a published release of the installable artifact; an unreleased fix does not satisfy this specification.
- **FR-014**: Existing users whose stored sign-in refers to an address that no longer applies MUST receive an actionable instruction rather than an unexplained failure.
- **FR-015**: The hostnames the CLI defaults to MUST resolve and serve the live environment before the CLI release that depends on them is published, and the existing environment-specific hostnames MUST keep working afterwards. (Added by the Q1 resolution below.)
- **FR-016**: Before the CLI release ships, the budget circuit breaker MUST NOT be able to silently take the customer-facing hostnames offline. (Added by Q2 below. Mandatory: Q2 resolved as PROMOTE, so this environment is production and the breaker is an outage mechanism.)
- **FR-017**: The mismatch between customer-facing hostnames and unattended deploy-on-merge velocity MUST be an explicitly accepted and recorded risk rather than an undiscovered one. (Added by Q2 below. Mandatory under PROMOTE: unattended merges now deploy to production.)

### Key Entities

- **Landfall instance**: a single deployment of the product that a user can sign in to and work against. It presents the sign-in surface a browser is sent to, the service the CLI talks to, and the documentation the CLI refers people to. Today exactly one such instance is publicly reachable; the design must not assume that stays true.
- **Instance nomination**: a user's explicit statement of which instance to use, overriding the built-in default, persisting across invocations and upgrades, and reversible.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person with no prior Landfall setup can go from installing the CLI to being signed in without setting any environment variable, editing any file, or consulting a troubleshooting page.
- **SC-002**: That journey completes in under 3 minutes on a normal connection, excluding time spent typing credentials.
- **SC-003**: 100% of the addresses the shipped CLI can contact or print resolve publicly, measured by resolving every one of them at release time. The current figure is 50%.
- **SC-004**: The number of distinct, independently-defaulted answers to "where is Landfall" inside the shipped CLI is exactly 1. The current figure is 4.
- **SC-005**: When pointed at an unreachable instance, 100% of failures name the attempted address and the correction in the terminal, with none surfacing only as a browser error page.
- **SC-006**: A developer or self-hoster can direct the CLI at their own instance and complete the same journey, verified on an instance that is not the default.
- **SC-007**: Following the published setup guide verbatim on a clean machine produces no failed command and no version mismatch.

## Assumptions

- **The single live environment is the only hosting reality today.** There is no production deployment; one environment serves all live traffic. The operator resolved how to handle this (Q1, option A): prod-shaped hostnames are provisioned as aliases onto that one environment, so the shipped CLI never hardcodes an environment's name.
- **Endpoint shape may differ per instance.** A self-hosted deployment may not arrange its sign-in, service, and documentation addresses in the same pattern as the hosted one, so the design should allow a nomination to be either one instance address that implies the rest, or addresses given individually. The customer-facing default path must remain a single decision.
- **Existing per-endpoint configuration remains supported.** The environment variables that today let a monorepo developer point each endpoint somewhere are assumed to keep working, so that local development and existing automation are not broken by this change. They stop being the *default*, not the *mechanism*.
- **A sign-in belongs to the instance it was made against.** Credentials cached for one instance are not assumed valid for another; switching instances is assumed to require signing in again.
- **Releasing is operator-gated.** Cutting the release and updating the published installer follows the existing manual release runbook and needs a human. The specification requires that it happen (FR-013) without assuming it can be automated as part of this work.
- **Docs correctness is in scope, docs restructuring is not.** Correcting the stale version reference and documenting instance nomination is included; reorganising the setup guide is not.
- **The Homebrew caveats are out of scope.** They originate in the `node` dependency, are informational, and are not a Landfall defect.
- **No change to how a person proves who they are.** This feature changes *where* the CLI sends someone to sign in, not the authentication method itself.

## Resolved Decision

One decision materially changed the shape of this feature and belonged to the operator
rather than to implementation, because it commits public DNS and sets what a shipped,
already-distributed binary will hardcode.

### Q1 (RESOLVED 2026-08-10, operator chose A): Which hostname should a publicly shipped CLI default to, given no production environment exists?

**Context**: FR-002 requires the default to be a publicly reachable hosted instance. Today
the only reachable deployment is served by `*-dev` hostnames, and the prod-shaped names the
newest command already assumes (`api.landfalls.ai`, `docs.landfalls.ai`) resolve nowhere.
Whatever is chosen ships inside every customer's installed copy and can only be changed by
cutting a new release and having every user upgrade.

| Option | Answer | Implications |
|--------|--------|--------------|
| A | Provision the prod-shaped names now as aliases onto today's single environment, and default the CLI to those | The CLI never hardcodes an environment's name. A future production cutover is a DNS change with no CLI release and no user upgrade. Also repairs the two dead addresses the newest command and its error messages already assume. Costs a small, deliberate DNS and certificate change now. |
| B | Default to the existing `*-dev` hostnames | Fastest, and honest about what customers are actually reaching today. But it bakes the word "dev" into every customer installation, and moving to production later requires a new release plus every user upgrading before they follow it. |
| C | Ship no default; require every user to nominate an instance on first run | Never wrong, never silently points anywhere. But it puts a configuration step in front of the exact first-run experience this feature exists to repair, and weakens SC-001. |
| Custom | Provide your own answer | For example, defaulting to the apex domain and having it redirect, or gating the default behind a first-run prompt that offers the hosted instance as the preselected choice. |

**Decision: Option A.** The prod-shaped names are provisioned now as aliases onto today's
single environment, and the CLI defaults to those.

**What this settles for planning:**

- The feature includes a DNS and certificate change: `app.landfalls.ai`, `api.landfalls.ai`
  and `docs.landfalls.ai` must resolve and serve the existing environment before any CLI
  release depends on them. This is ordered *before* the CLI release, not alongside it.
- The shipped CLI hardcodes no environment name. The word "dev" appears in no default.
- The two addresses the newest command and its failure messages already assume
  (`api.landfalls.ai`, `docs.landfalls.ai`) stop being dead on arrival, which repairs
  `landfall connect aws` as a side effect rather than as separate work.
- A future production cutover becomes a DNS change. No CLI release, no user upgrade, and
  no customer left pointing at a decommissioned host.
- The existing `*-dev` hostnames keep working and are not withdrawn, so nothing currently
  pointing at them breaks.

**Consequent requirement**, folded into the requirements above as FR-015:

- **FR-015**: The prod-shaped hostnames the CLI defaults to MUST resolve and serve the live
  environment before the CLI release that depends on them is published, and the existing
  environment-specific hostnames MUST keep working afterwards.

---

### Q2 (RESOLVED 2026-08-10, operator chose PROMOTE): once these names are public, is today's environment **promoted** to production, or eventually **replaced** by one?

**Why this surfaced**: choosing option A commits a hostname into every customer's installed
copy. That is the intent. But it also means the day a separate production environment is
built, `api.landfalls.ai` has to point at one of them, and flipping it moves every existing
CLI user into a different deployment, with different data. Sessions, organizations and
incidents all live in the environment those users originally signed in to. This is a
consequence of Q1, not a separate feature, and it is cheapest to decide before the CLI
release ships rather than after customers exist.

**Verified context that makes this decidable now, rather than urgent later:**

- There is almost nobody to strand today. Measured from the product analytics on
  2026-08-10: 1 organization created, 3 sign-up starts, and most of the 20 recorded
  sign-ins attributable to the twice-daily automated onboarding audit rather than to
  people. The window to choose cheaply is open and will close as adoption grows.
- The live environment is a single instance with a containerized database and no managed
  database or redundancy (`use_managed_db = false`, `deploy/aws/envs/dev/main.tf`).
- It carries a budget circuit breaker that **stops the instance** at 100% of the shared
  budget (`module "budget_action"`, same file). A hostname customers depend on would go
  dark if that fires.
- Every merge to the `dev` branch redeploys it, including unattended merges from the
  autonomous pipeline. That is development change velocity behind an address customers
  would install into their tooling.

| Option | Answer | Implications |
|--------|--------|--------------|
| Promote *(recommended)* | Today's environment **is** production; the `*-dev` names become its legacy aliases | Removes the future cutover entirely: no data migration, no moment where customers change deployments, and the naming becomes honest. Requires a separate sandbox for development, or accepting that customer traffic and unattended deploys share one box. |
| Replace | Keep this as the development environment; build production later and repoint the names | Preserves a clean separation. Acceptable **only while there is nobody to strand**, which is true today and becomes less true every week. Needs an explicit plan for what happens to any real organization created in the meantime. |

**Decision: PROMOTE.** Today's live environment **is** the production environment. The
prod-shaped hostnames become its primary public address and the `*-dev` names are retained
as legacy aliases. There is no future cutover to plan, because there is no second
environment for customers to be moved to.

#### What promote does NOT mean

Stated explicitly, because the word invites a much larger and entirely unnecessary change.

- **No infrastructure is renamed.** The Terraform directory stays `deploy/aws/envs/dev`,
  and the resources keep their `landfall-dev-*` names: the S3 buckets, the ECR
  repositories, the EC2 instance, the CloudWatch log groups. Renaming them would be a
  destructive, multi-hour migration (buckets and repositories cannot simply be renamed in
  place) delivering **zero** user-visible benefit, since no customer ever sees a resource
  name. The promotion is a decision about what the environment *is for* and what address
  it answers on, not a rename.
- **No new environment is created.** `envs/prod` remains unapplied. It is now redundant in
  its current form; see the follow-up below rather than treating it as pending work.
- **No change to the CLI work.** The default hostnames were already environment-neutral by
  construction under Q1. This decision changes nothing in the shipped binary.

#### What promote does mean, and what it costs

- The two hardening requirements below stop being conditional and become **mandatory**.
  This environment is production, so a budget circuit breaker that stops it is a
  production outage mechanism, and unattended deploy-on-merge is production change
  velocity.
- The autonomous pipeline currently deploys to this environment on every merge to `dev`.
  Under promote that is deploying to production unattended. This is now an accepted,
  recorded risk (FR-017) rather than an ordinary development practice, and it is the
  strongest argument for eventually standing up a genuine non-production environment for
  the pipeline to target.

**Consequent hardening**, now mandatory rather than conditional, and gating the release:

- **FR-016**: Before the CLI release ships, the budget circuit breaker MUST NOT be able to
  silently take the customer-facing hostnames offline; either the ceiling is raised with
  headroom or the automatic stop is reconsidered for the instance serving them.
- **FR-017**: The mismatch between customer-facing hostnames and unattended
  deploy-on-merge velocity MUST be an explicitly accepted risk, recorded with whatever
  mitigation is chosen, rather than discovered during an incident.

#### Follow-up, deliberately not done here

Promoting this environment leaves two loose ends that are real but are **not** this
feature's work, and are recorded so they are not silently forgotten:

1. **`envs/prod` is now misleading.** It describes a production environment that will
   never be applied as written, because production is the environment that already exists.
   It should be repurposed as the definition of a future non-production environment, or
   deleted, rather than left as a decoy.
2. **The autonomous pipeline needs somewhere that is not production to deploy to.** Not
   urgent at today's traffic, and explicitly accepted under FR-017, but it is the
   structural fix for which FR-017 is the interim mitigation.
