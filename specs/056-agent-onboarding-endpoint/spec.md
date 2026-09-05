> # ⏳ FULLY PLANNED, NEVER IMPLEMENTED — no code has ever landed for this
>
> **This is not a record of shipped work.** Unlike almost every other directory
> under `specs/`, feature 056 stopped after planning. All 61 tasks in its
> `tasks.md` are unchecked, and that is accurate rather than stale bookkeeping.
>
> **Verified 2026-09-05.** Both pull requests on branch
> `claude/agent-onboarding-endpoint-7e9992` merged **spec artifacts only**:
>
> - **#626** — `spec.md`, `checklists/requirements.md`, `.specify/feature.json`.
> - **#714** — `plan.md`, `tasks.md`, `research.md`, `data-model.md`,
>   `quickstart.md`, `contracts/`.
>
> Neither touched a single file under `apps/` or `libs/`. The concrete artifacts
> its own T001–T003 call for do not exist: there is no `libs/onboarding-kit/`, no
> `@landfall/onboarding-kit` path alias in `tsconfig.base.json`, and no
> `ONBOARDING_KIT_ENABLED` in `libs/config/src/config.schema.ts`.
>
> **Do not mistake the neighbours for evidence.** `apps/core-api/src/onboarding/`
> exists and is real, but it predates this feature and belongs to the base
> platform and org-first sign-in work. It is not 056.
>
> **The plan itself is intact and reviewed**, so this is a ready-to-implement
> feature rather than a dead one. If it is picked up, start at T001 and tick as
> you go. If it is abandoned, say so here.

---

# Feature Specification: Agent-Led Onboarding Endpoint

**Feature Branch**: `claude/agent-onboarding-endpoint-7e9992`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Agent-led onboarding endpoint. A public, unauthenticated URL that a person hands to their own coding agent — 'take this URL and onboard me to Landfall' — and the agent walks them from nothing to a working setup: detects whether the CLI is installed, installs it, signs them in via the existing browser handoff, gets them into an organization, and registers their coding agents' MCP config."

## Why this feature exists

Landfall already ships the hard parts. `landfall install` detects and registers six coding
harnesses. `landfall login` is a passwordless browser handoff. The CLI repo publishes a plugin
installable straight from GitHub. None of it has an **entry point**: neither the marketing site
nor the landing site mentions the CLI at all, so the only path in is a GitHub README a person
has to already know exists.

The guided demo makes the gap concrete — it hands the user a block of text to paste into an
"MCP-capable coding agent", which only works if that agent is *already wired to Landfall*. The
wizard assumes the outcome of the step that has no entry point.

This feature adds that entry point, and makes the user's own coding agent the thing that walks
them through it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - From a bare URL to a working setup (Priority: P1)

Someone who has never installed anything Landfall-related tells their coding agent: *"Take this
URL and onboard me to Landfall — <url>"*. The agent fetches the URL, discovers the machine has no
Landfall CLI, installs it with the machine's package manager, and then works a checklist the CLI
itself provides: sign in (browser opens; the person authenticates there), create an organization
(browser again), register this machine's coding agents. The agent reports what it did. At no
point is the person asked for a password by the agent.

**Why this priority**: This is the entire feature. Every other story is a refinement of it, and
without it the product has no self-service front door.

**Independent Test**: Point a real coding agent at the URL on a clean machine with no `landfall`
binary. Fully tested when the machine ends up with the CLI installed, a cached session, an
organization, and at least one harness registered — with the operator having touched only the
browser.

**Acceptance Scenarios**:

1. **Given** a machine with no Landfall CLI and the platform package manager available, **When** an
   agent is given the onboarding URL and the instruction to onboard the user, **Then** the CLI is
   installed through that package manager and its version is verified before any further step runs.
2. **Given** a machine without the platform package manager but with a supported runtime, **When**
   the agent reaches the install step, **Then** it installs from the tagged package instead, and
   the outcome is equivalent.
3. **Given** the CLI is installed but nobody is signed in, **When** the agent asks the CLI what to
   do next, **Then** it is told to sign in, it starts the browser handoff, and it waits rather
   than attempting to authenticate on the person's behalf.
4. **Given** a signed-in person who belongs to no organization, **When** the agent asks what is
   next, **Then** it opens the existing organization-creation screen in the browser and waits for
   the person to finish there.
5. **Given** a signed-in person who belongs to an organization, **When** the agent asks what is
   next, **Then** it is told to register this machine's coding agents, and the existing harness
   registration runs.
6. **Given** every step is complete, **When** the agent asks what is next, **Then** it is told
   there is nothing left, and it reports a concrete summary of what was set up.
7. **Given** any point in the flow, **When** the agent's transcript is inspected, **Then** it
   contains no password, API key, or session token.

---

### User Story 2 - Resuming or repairing a partial setup (Priority: P2)

Someone already has some of this — the CLI from months ago, a stale session, one harness
configured and two not. They (or a teammate helping them) run the same onboarding again. Nothing
already correct is touched or duplicated; only the gaps are filled, and the agent says plainly
what was already in place.

**Why this priority**: The first run is the demo; the second run is the one that happens in
practice, on a machine with history. An onboarding flow that only works on a pristine machine
generates support load instead of removing it.

**Independent Test**: Run the flow to completion, then run it again unchanged. Fully tested when
the second run makes no modifications, reports every step as already satisfied, and exits
successfully.

**Acceptance Scenarios**:

1. **Given** a fully onboarded machine, **When** the flow is run again, **Then** no file is
   modified, no command with an external effect is run, and every item reports as already done.
2. **Given** an installed CLI older than the minimum the onboarding kit declares, **When** the
   agent checks the version, **Then** it upgrades before continuing rather than proceeding on a
   version that cannot serve the rest of the flow.
3. **Given** a cached session that has expired, **When** the agent asks what is next, **Then** it
   is told to sign in again, with no silent or automatic re-authentication.
4. **Given** a harness that already has a *differently configured* Landfall entry, **When**
   registration runs, **Then** the existing entry is reported as a conflict and left untouched.
5. **Given** two of three detected harnesses are already registered, **When** registration runs,
   **Then** only the third is changed.

---

### User Story 3 - The agent gets a native artifact instead of pasted text (Priority: P3)

Rather than fetching instructions as text every time, a person installs Landfall's onboarding
guidance into their harness in its own native format — an installed skill for Claude Code, the
conventional instructions file for Codex, a rules file for Cursor. Their agent then recognizes
onboarding intent without being handed a URL at all.

**Why this priority**: A real improvement in feel, but the flow works completely without it. It
also has the longest tail (three formats to keep in step), so it should follow a proven core.

**Independent Test**: Install the Claude Code artifact on a machine with no Landfall CLI, then ask
the agent to set up Landfall without providing any URL. Fully tested when the flow runs to
completion from intent alone.

**Acceptance Scenarios**:

1. **Given** a machine with no Landfall CLI at all, **When** the person installs the Claude Code
   artifact from the published plugin source, **Then** it installs successfully — the artifact
   does not depend on the CLI it is responsible for installing.
2. **Given** the artifact is installed, **When** the person expresses onboarding intent without a
   URL, **Then** the agent begins the same flow as User Story 1.
3. **Given** any supported harness, **When** its artifact is retrieved, **Then** the steps and the
   secret-handling prohibitions are equivalent across all formats — no format is more permissive
   than another.

---

### Edge Cases

- **Neither package manager available.** The flow stops with a specific message naming what to
  install. It never leaves a half-installed state or invents an alternative installation route.
- **The person abandons the browser.** The sign-in handoff times out. The agent reports that
  sign-in did not complete and stops; it does not retry indefinitely or look for another way in.
- **The session expires mid-flow.** The next checklist read reports sign-in as required again.
  Because sessions are short-lived and deliberately non-renewable, this is normal, not an error.
- **The agent is asked for a credential anyway.** If the person offers a password or API key
  directly, the agent must refuse it and redirect them to the browser. This is the one behaviour
  the instructions must state as an absolute.
- **The machine is offline or the endpoint is unreachable.** The agent reports it cannot reach
  Landfall and stops. No cached or guessed instructions are substituted.
- **The person already belongs to several organizations.** The checklist names them and the flow
  does not pick one on the person's behalf.
- **The person is not an administrator.** Integration setup requires administrator rights;
  surfacing it as a required step would send a non-administrator into a refusal. It is reported as
  available-but-not-blocking instead.
- **The URL is opened in a browser rather than fetched by an agent.** A human-readable rendering
  is served, not a raw dump intended for a machine.
- **A harness is installed but not detected.** Registration reports it as not detected rather than
  claiming success. A silent false success is worse than a visible gap.
- **Two onboarding runs at once on one machine.** The second must not corrupt what the first
  wrote.

## Requirements *(mandatory)*

### Functional Requirements

**The bootstrap surface**

- **FR-001**: The system MUST serve onboarding instructions at a single stable, public,
  unauthenticated address that requires no account to read.
- **FR-002**: The instructions MUST be a self-contained, ordered decision procedure written for an
  agent to execute — including how to detect an existing installation, how to choose an
  installation method, and when to stop.
- **FR-003**: The system MUST also serve a machine-readable companion describing the supported
  harnesses, the minimum acceptable CLI version, and where each harness's artifact lives.
- **FR-004**: The instruction content MUST be byte-identical for every caller. It MUST NOT be
  templated from, or vary by, any organization, user, or request attribute.
- **FR-005**: The instruction content MUST come only from reviewed, checked-in source. No portion
  may originate from user-supplied or tenant-supplied data.
- **FR-006**: The instructions MUST stay minimal and delegate all version-dependent logic to the
  CLI, so that changing the flow does not require changing bytes already distributed into agent
  contexts.
- **FR-007**: The surface MUST be rate-limited and cacheable, and MUST NOT read tenant data to
  answer a request.
- **FR-008**: A caller requesting the address in a browser MUST receive a human-readable
  rendering; an agent MUST receive the machine-oriented form.

**Bootstrap behaviour**

- **FR-009**: The instructions MUST direct the agent to check for an existing CLI and its version
  before installing anything.
- **FR-010**: The instructions MUST prefer the platform package manager, with the tagged-package
  route as a documented fallback.
- **FR-011**: The instructions MUST NOT direct the agent to pipe a remote script into a shell.
- **FR-012**: When no supported installation route exists, the instructions MUST direct the agent
  to stop with a specific, actionable message.
- **FR-013**: The agent MUST verify the installed version before proceeding past installation.

**The checklist**

- **FR-014**: The CLI MUST expose a command reporting current onboarding state in a
  machine-readable form: whether a valid session exists, which organizations the person belongs
  to, which harnesses are detected and which are registered, which integrations are configured,
  and a single named next action.
- **FR-015**: The next action MUST be computed by the CLI. The agent MUST act only on what it is
  given and MUST NOT infer a next step of its own.
- **FR-016**: The command MUST be safe to run repeatedly and MUST have no side effects.
- **FR-017**: The command MUST report no remaining action once a valid session, an organization,
  and at least one registered harness are present.
- **FR-018**: Integration setup MUST be reported as available rather than required, and MUST NOT
  block completion. The report MUST include **where** each integration is configured, so that
  "available" is actionable rather than merely informational.
- **FR-019**: Every action the checklist names MUST map to an existing capability. The feature MUST
  NOT introduce a second way to do something the CLI already does.
- **FR-020**: When the person belongs to more than one organization, the checklist MUST list them
  and MUST NOT select one.

**Credential handling — absolute**

- **FR-021**: The instructions MUST state, as a rule overriding all others, that the agent may
  never read, request, echo, paste, or persist a password, API key, or token.
- **FR-022**: Sign-in MUST use the existing browser handoff. No credential may reach the agent or
  the CLI's input.
- **FR-023**: Integration setup, **whenever it happens, MUST happen in the person's browser**. The
  checklist MUST carry the address of the existing browser configuration surface for each
  integration it can see, and opening that address MUST be the agent's only permitted action
  towards configuring one. The agent MUST NOT collect, relay, or store an integration credential
  under any circumstance, and MUST NOT treat integration setup as something it can complete
  itself.
  > This is a constraint on **how** integration setup happens, not a requirement that it happens
  > during onboarding — FR-018 keeps it non-blocking, because the configuration surface is
  > admin-gated and a non-admin cannot reach it. An earlier wording ("setup MUST be performed by
  > deep-linking…") read as a mandate to perform it, which contradicted FR-018 and left the
  > mechanism with nowhere to live in the design.
- **FR-024**: If a person volunteers a credential to the agent, the agent MUST decline it and
  redirect to the browser.
- **FR-025**: No secret may be written to the agent's transcript, the terminal, shell history, or
  any file this feature creates.

> **What FR-021 through FR-025 actually are, stated plainly.** FR-021 and FR-024 are **instructions
> the agent is asked to follow**, not controls this system enforces. Nothing here can stop a
> sufficiently determined or poorly-behaved agent from asking a person for a credential, and the
> feature must not be described — internally or to customers — as though it can.
>
> What *is* structurally enforced is narrower and worth separating out: there is **no code path in
> which a credential reaches the agent or the CLI**. Sign-in happens in the browser and returns a
> short-lived session, never a password (FR-022). Integration credentials are entered in the
> browser configuration surface and are never accepted by any interface this feature adds
> (FR-023). So the failure mode a misbehaving agent can produce is "a person was asked for
> something they should not have been asked for" — bad, and worth designing against — not "a
> credential was captured by, or persisted through, Landfall."
>
> Planning must keep that line visible rather than collapsing the two into one claim.

**Isolation and scope**

- **FR-026**: The public surface MUST be organization-agnostic. It MUST NOT accept or reflect an
  organization identifier, because an unauthenticated per-organization address would reveal which
  organizations exist.
- **FR-027**: Anything organization-specific MUST require the session the CLI already holds.
- **FR-028**: Organization entry MUST use the existing organization-creation screen. An
  administrator-minted per-organization invitation link is out of scope.
- **FR-029**: Harness detection MUST remain the CLI's sole responsibility. The system MUST NOT
  implement a second detector.

**Harness artifacts**

- **FR-030**: The system MUST serve an artifact in each supported harness's native format.
- **FR-031**: All artifacts MUST be generated from one source so that their steps and prohibitions
  cannot diverge.
- **FR-032**: The Claude Code artifact MUST be installable on a machine with no CLI present.
- **FR-033**: Artifacts MUST coexist with the existing investigation capability rather than
  replacing it — one sets the machine up, the other investigates incidents.

**Release safety**

- **FR-034**: The surface MUST ship disabled by default, consistent with how other externally
  reachable surfaces in this platform ship, and MUST be enabled deliberately.
- **FR-035**: The published package MUST satisfy the declared minimum version before the surface is
  enabled in any environment.

### Key Entities

- **Onboarding kit**: the reviewed, checked-in source from which every public artifact is
  produced. Contains the bootstrap procedure, the harness matrix, and the minimum version. The
  single place onboarding content is authored.
- **Harness matrix entry**: one supported coding agent — its identity, its artifact's address, and
  its registration mechanism. Mirrors what the CLI already knows rather than restating it.
- **Onboarding checklist**: the point-in-time answer to "what is set up and what is next" for the
  person on this machine. Derived, never stored.
- **Onboarding artifact**: one harness-native rendering of the bootstrap procedure.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person on a clean machine goes from "I have a URL" to a signed-in account, an
  organization, and at least one registered coding agent in **under 5 minutes**.
- **SC-002**: The person issues **one instruction** and performs **at most two browser
  interactions**. They copy and paste **zero commands**.
- **SC-003**: A completed session transcript contains **zero** credentials, verified by scanning it
  for credential patterns.
- **SC-004**: Re-running onboarding on a fully configured machine produces **zero** modifications
  and reports every step as already satisfied.
- **SC-005**: The bootstrap instructions are **under 100 lines**, and responses to different
  callers are **byte-identical**.
- **SC-006**: A machine with no supported installation route receives an actionable stop message
  naming what to install, and is left in a **completely unmodified** state.
- **SC-007**: Every action the checklist can name is satisfied by an **already-existing**
  capability — no duplicate implementation is introduced, verified structurally.
- **SC-008**: All harness artifacts express the **same** steps and the **same** prohibitions,
  verified by comparing each against the shared source.
- **SC-009**: The public surface answers **without reading tenant data**, verified by observing
  that no tenant-scoped query occurs while serving it.
- **SC-010**: A person who is not an administrator completes onboarding **without encountering a
  refusal**.

## Assumptions

- **The CLI is the authority on machine state.** Detection, registration, and next-action logic
  live there and are not duplicated server-side. The public surface only bootstraps to it.
- **Completion means: session, organization, one registered harness.** Integrations are surfaced
  but never block, because configuring them requires administrator rights that a person being
  onboarded may not have.
- **Sessions are short-lived and non-renewable.** Being asked to sign in again is expected
  behaviour, not a defect.
- **Organization entry is create-your-own.** Confirmed with the operator: the typical person
  arriving here has no organization yet. Joining an existing organization is served by the
  existing invitation flow and is not re-implemented here.
- **The bootstrap text is a supply-chain surface.** Its bytes land directly in customers' agent
  instruction contexts, so it is treated with the same care as any other publicly reachable,
  externally consumed surface: reviewed, checked in, never dynamic.
- **The surface ships disabled by default**, matching how comparable externally reachable surfaces
  in this platform ship, and giving a single-switch emergency stop.
- **A friendly public address requires an edge routing change** so the address people say out loud
  is not the raw API host.
- **Existing capabilities are reused unchanged**: harness registration, the browser sign-in
  handoff, the organization-creation screen, and the integrations configuration surface. This
  feature adds an entry point and a checklist, not new mechanisms.

## Dependencies

- **Hard prerequisite before enabling anywhere**: the published package lags the source version, so
  the package manager currently installs a build missing capabilities this flow depends on. The
  current version must be tagged and the package definition updated **before** this surface is
  enabled in any environment. Implementation may proceed in parallel; **enablement may not**.
- The existing harness registration, sign-in handoff, organization-creation screen, and
  integrations surface must remain behaviourally unchanged. This feature is additive to all four.

## Out of Scope

- An administrator-minted, per-organization invitation link.
- Any server-side harness detection.
- Agent-collected integration credentials, in any form.
- A shell-piped installation script as the primary route.
- Changes to how incidents, war rooms, or investigations work. This feature ends the moment the
  machine is set up.
