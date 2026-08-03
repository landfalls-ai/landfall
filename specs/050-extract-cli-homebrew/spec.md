# Feature Specification: Extract Landfall CLI to a Public Repo + Homebrew Tap

**Feature Branch**: `050-extract-cli-homebrew`
**Created**: 2026-08-03
**Status**: Draft
**Input**: User description: "Extract the landfall Edge Bridge CLI (currently libs/edge-bridge in this monorepo) into its own standalone, public GitHub repository named landfall-cli under the landfalls-ai GitHub organization, so it can be distributed independently via Homebrew (a separate homebrew-landfall tap repo, also under landfalls-ai, holding just the Formula) rather than requiring a full clone of the private landfall monorepo. This is a deliberate, explicit, justified deviation from Constitution Principle VI. Feature 049 (specs/049-cli-mcp-harness-installer) is a hard prerequisite — its install/uninstall harness-registration logic moves as-is, not re-implemented."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Install the CLI without the private monorepo (Priority: P1)

Someone who does not have access to Landfall's private monorepo — a customer, a new teammate before onboarding, or a war-room guest — installs the `landfall` CLI on their own machine using a public package manager and uses it to join a war room, exactly as it works today from inside the monorepo.

**Why this priority**: This is the entire point of the extraction. Without a public, standalone artifact, nobody outside the company can use the CLI at all — it currently only runs as a relative path inside a private checkout.

**Independent Test**: On a machine with no checkout of the private monorepo, run `brew tap landfalls-ai/landfall && brew install landfall`, then use a war room's share link to join as an investigator.

**Acceptance Scenarios**:

1. **Given** a machine with no checkout of the private monorepo, **When** the user runs `brew install landfalls-ai/landfall/landfall`, **Then** a working `landfall` binary becomes available on their PATH.
2. **Given** the installed CLI, **When** the user runs `landfall install` (feature 049's harness installer), **Then** it detects and configures their coding agents exactly as it does when run from inside the monorepo today.
3. **Given** a share link from a war room, **When** the user runs `landfall serve --link <url>`, **Then** their agent joins the incident exactly as before extraction.

---

### User Story 2 - Publish a new CLI version (Priority: P2)

A Landfall maintainer changes the CLI's source in `landfall-cli` and needs a documented, repeatable way to get that change to everyone who already installed it via Homebrew.

**Why this priority**: Without a release process, the public repo is a one-time snapshot that goes stale immediately — this is what keeps it a living distribution channel instead of a dead end. Depends on User Story 1 existing first.

**Independent Test**: Tag a new version in `landfall-cli`, follow the documented runbook to update the `homebrew-landfall` formula, and confirm `brew upgrade landfall` on a machine with an older version picks up the new one.

**Acceptance Scenarios**:

1. **Given** a merged change in `landfall-cli`, **When** a maintainer tags a new release following the runbook, **Then** a corresponding release artifact exists that the Homebrew formula can reference.
2. **Given** a new release exists, **When** the maintainer updates the `homebrew-landfall` formula's version and checksum per the runbook, **Then** `brew install`/`brew upgrade` resolves to the new version.

---

### User Story 3 - Monorepo teammates aren't stranded (Priority: P3)

A teammate who works inside the private monorepo today (running the CLI via a relative path or feature 049's now-superseded flow) gets clear guidance on switching to the public artifact instead of hitting a silently broken path.

**Why this priority**: The extraction shouldn't quietly break what feature 049 just finished making easy inside the monorepo. Lower priority than Stories 1-2 because it's migration UX for people who already have another way to reach the team, not the new capability itself.

**Independent Test**: Check out the monorepo after this feature ships, find wherever the CLI used to live, and follow the instructions there to install the extracted CLI instead.

**Acceptance Scenarios**:

1. **Given** the monorepo after extraction, **When** a teammate looks at the CLI's former location, **Then** they find clear instructions pointing at `landfall-cli`/Homebrew instead of a now-broken relative path.
2. **Given** those instructions, **When** followed, **Then** the teammate ends up with a working `landfall` CLI equivalent to what feature 049 provided.

---

### Edge Cases

- What if the extracted repo's tests implicitly assumed the monorepo's test-runner conventions (e.g. an Nx target)? The new repo gets its own minimal, self-contained test/CI setup, not a copy of Nx wiring.
- What about monorepo docs (`EDGE_AGENT_INTEGRATION.md`, READMEs) that reference the CLI by its old relative path? They must be updated to point at the public artifact.
- What if extraction surfaces a hidden coupling to the monorepo (an internal-only default URL, an assumption about a sibling package) that only breaks once the code runs outside it? This must be treated as a defect to fix as part of this feature, not silently deferred — "zero dependency on the monorepo" is asserted and verified, not assumed.
- What if preserving git history during extraction proves impractical? A clean copy without history is an acceptable, explicitly documented fallback.
- Does this feature change what the CLI *does*? No — feature 049's install/uninstall behavior and every existing command move as-is; this is a relocation and distribution change only.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A new public repository named `landfall-cli` MUST exist under the `landfalls-ai` GitHub organization, containing the CLI's full source, tests, and its own documentation, independent of the private monorepo.
- **FR-002**: A new public repository named `homebrew-landfall` MUST exist under the `landfalls-ai` GitHub organization, containing only a Homebrew Formula and the documentation needed to use it — no CLI source.
- **FR-003**: The CLI, once installed from `landfall-cli`, MUST behave identically to how it behaves today inside the monorepo: share-link join, authenticated login, and feature 049's install/uninstall harness registration.
- **FR-004**: The extracted CLI MUST have zero build-time or runtime dependency on any other part of the monorepo — verified explicitly as part of this feature (running its test suite in total isolation from the monorepo), not merely assumed because it looked dependency-free before.
- **FR-005**: `brew tap landfalls-ai/landfall && brew install landfall` MUST successfully install a working `landfall` binary on a machine with no access to the private monorepo.
- **FR-006**: A documented, repeatable process MUST exist for cutting a new `landfall-cli` release and updating the `homebrew-landfall` formula to match. Manual execution is acceptable; the steps MUST be written down.
- **FR-007**: The monorepo's own references to the CLI (documentation, `EDGE_AGENT_INTEGRATION.md`, READMEs) MUST be updated to direct people to the extracted, public artifact rather than an internal relative path.
- **FR-008**: The disposition of `libs/edge-bridge` in the monorepo after extraction MUST be an explicit, documented decision (see Assumptions), not an accidental leftover.
- **FR-009**: This feature's plan MUST record its deviation from Constitution Principle VI (Monorepo & Framework Discipline) with explicit justification, per the constitution's own governance process for deviations.
- **FR-010**: Feature 049's install/uninstall harness-registration commands MUST be fully present and working in `landfall-cli` — moved, not re-implemented or reduced.
- **FR-011**: The extraction MUST NOT change what the CLI does from a war-room member's perspective — only where its source lives and how it's obtained.

### Key Entities

- **`landfall-cli` (repository)**: the CLI's canonical, public source of truth going forward — source, tests, README, its own minimal CI.
- **`homebrew-landfall` (repository)**: the Homebrew tap; contains only a Formula referencing `landfall-cli` releases, no CLI source.
- **Release**: a tagged `landfall-cli` version paired with a corresponding Homebrew formula update (version + checksum).
- **Monorepo pointer**: whatever remains in the private monorepo describing how to obtain the CLI post-extraction (see FR-008/Assumptions).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Someone with no access to the private monorepo can go from "nothing installed" to "joined a war room as an investigator" using only publicly documented steps, in under 5 minutes.
- **SC-002**: The extracted CLI's full test suite passes running entirely inside its own new repository, with no reference to any path outside that repository.
- **SC-003**: A maintainer can publish a new CLI version and have it reach an existing Homebrew installation via one documented, repeatable procedure with no undocumented manual steps.
- **SC-004**: Zero remaining monorepo documentation references the CLI's old internal relative path; all such references point at the extracted repo or Homebrew instead.
- **SC-005**: No monorepo-internal secret, endpoint default, or dependency is discovered post-extraction that only worked because the code used to live inside the monorepo — verified by running the extracted repo's test suite in complete isolation.

## Assumptions

- Git history extraction is attempted on a best-effort basis; a clean copy without history is an acceptable fallback if it proves impractical, and the plan records which approach was actually used.
- **Recommended disposition of `libs/edge-bridge`**: delete it entirely from the monorepo once `landfall-cli` is live and verified working, replacing it with a short top-level pointer (not a stub package) — the monorepo should not carry two copies of the same tool. This is a recommendation the plan confirms rather than a foregone conclusion, per FR-008.
- "Public" means genuinely public on GitHub (not merely org-wide-visible/internal) — Homebrew's default `brew tap`/`brew install` flow requires unauthenticated read access to the formula and release artifacts.
- CI for `landfall-cli` is minimal (run its test suite on push/PR); it does not replicate the monorepo's Nx-based build system, since the CLI has no build step.
- Creating the `landfalls-ai` GitHub organization (if it doesn't already exist) and the two repositories under it, plus cutting the first real Homebrew release, are real actions against GitHub that the plan details step-by-step — performed as a deliberate, confirmed action during implementation, not assumed to have already happened.
- No change to the CLI's behavior or feature set is in scope — this is a relocation and distribution change layered on top of feature 049 exactly as delivered.
