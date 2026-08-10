# Feature Specification: One-Command AWS Onboarding from the landfall CLI

**Feature Branch**: `081-cli-connect-aws`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "One-command AWS onboarding from the landfall CLI (GitHub issue #1168, operator-directed). A developer connects their AWS account to Landfall by running `landfall connect aws` — no repo visit, no hand-assembled commands, no copy-pasting values between surfaces. Cross-repo: the command lives in the public landfall-cli repo; the monorepo contributes one small read-only endpoint and the docs update."

## Why

Feature 079 made AWS onboarding *possible* (role-based, no long-lived keys, multi-account) and the docs guide made it *followable* (inline copy-paste commands). But the operator's review of that guide named the remaining gap plainly: a developer still shuttles values by hand between three surfaces — the Landfall side (platform principal), their terminal (role creation), and the Landfall integrations page (registration). Each hop is a place to mistype an ARN, reuse a weak external id, or stop. The `landfall` CLI already holds an authenticated session, already runs on the developer's machine next to their own `aws` CLI, and already has the near-zero-dependency command discipline (features 024/049/050) — it is the natural place to collapse the whole flow into one command.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The platform tells the CLI its principal (Priority: P1)

A Landfall deployment can answer, for an organization administrator, the one question a customer cannot answer themselves: "what identity will Landfall assume my role from?" The answer requires no new configuration on cloud deployments — the platform derives it from its own runtime identity — and a deployment with no cloud identity says so honestly instead of guessing.

**Why this priority**: Every other story consumes this value. It is also independently useful today: the docs guide currently says "ask your Landfall contact" for the principal ARN — this endpoint replaces that with a self-serve answer, even before the CLI command exists.

**Independent Test**: On a deployment with a cloud identity, an org admin requests the onboarding info and receives the platform principal (and the platform's region as a suggested default); a non-admin member is refused; on a deployment without a cloud identity the response is an honest "not available" with guidance, not an error page or a fabricated value.

**Acceptance Scenarios**:

1. **Given** an organization admin on a cloud-hosted deployment, **When** they request AWS onboarding info, **Then** they receive the platform principal identifier and a suggested region, and no secret value of any kind.
2. **Given** a non-admin member, **When** they request the same, **Then** they are refused with the same shape as other admin-gated integration surfaces.
3. **Given** a deployment running without a cloud identity (local dev), **When** the info is requested, **Then** the response says the capability is not available on this deployment and what to do instead — never a made-up principal.
4. **Given** repeated requests, **When** the platform derives its identity, **Then** the derivation is cached — the answer does not cost an identity lookup per request.

---

### User Story 2 - `landfall connect aws` end to end (Priority: P1) 🎯 MVP

A developer with an authenticated CLI session and their own AWS credentials runs `landfall connect aws`. The command resolves their organization (automatically when they belong to exactly one; by flag or prompt otherwise), fetches the platform principal, generates a strong external id locally, creates the read-only role in THEIR account using THEIR own AWS tooling from the pinned published template, registers the resulting role as a named connection, health-checks it, and reports which AWS account is now connected. One command, zero copy-paste, and at no point does Landfall see or store an AWS credential.

**Why this priority**: This is the issue's headline and the operator's explicit ask ("a more automated process… a command to help this onboarding"). It is the MVP.

**Independent Test**: Against a live deployment and a real (or sandbox) AWS account: a signed-in developer runs the single command and ends with a healthy, named, role-based AWS connection visible on the integrations page — having typed nothing but the command (plus an org choice if they belong to several).

**Acceptance Scenarios**:

1. **Given** a signed-in developer in exactly one organization, **When** they run `landfall connect aws`, **Then** the command completes through role creation, registration, and health check without asking for any value that either side already knows, and prints WHICH AWS account connected.
2. **Given** a developer in several organizations, **When** they run the command without `--org`, **Then** they are prompted to pick one; with `--org <slug>`, no prompt.
3. **Given** no cached CLI session, **When** they run the command, **Then** it stops immediately with the exact sign-in instruction (`landfall login`), before touching AWS or the network beyond the session check.
4. **Given** a missing or unconfigured customer `aws` CLI, **When** the command reaches role creation, **Then** it stops with a clear, actionable message naming what is missing and how to get it — never a stack trace — and nothing has been registered.
5. **Given** the published template cannot be fetched or does not match its pinned checksum, **When** the command reaches role creation, **Then** it refuses to proceed with an explanation, and runs nothing.
6. **Given** the role was created but registration or the health check fails, **When** the command ends, **Then** it says exactly what succeeded (the stack exists in the customer's account), what failed, and the one command to resume — the developer is never left guessing what state they are in.
7. **Given** a re-run after a successful earlier run with the same connection name, **When** the command reaches registration, **Then** it refuses, naming the existing connection — never silently overwriting it; a re-run that failed before registration proceeds cleanly (role creation is naturally idempotent).
8. **Given** the deployment reports the principal as not available (US1 scenario 3), **When** the command starts, **Then** it explains that this deployment cannot use automated role onboarding and points at the manual keys-mode path in the docs.
9. **Given** the whole flow, **Then** the external id is generated locally, never displayed as something to copy elsewhere, never logged, and travels only inside the role's trust condition and the connection registration.

---

### User Story 3 - The Terraform-shop variant (Priority: P2)

A developer whose organization mandates Terraform runs `landfall connect aws --terraform`. Instead of creating the role itself, the command prints the pinned module snippet pre-filled with the platform principal and a locally generated external id, waits for the developer to apply it and paste the resulting role identifier, then continues with the same registration + health check as Story 2.

**Why this priority**: Many AWS shops forbid ad-hoc stack creation outside their IaC. The variant preserves the zero-copy-paste property for everything except the one value only Terraform can produce (the role ARN).

**Independent Test**: Run with `--terraform`; the printed snippet applies cleanly in a scratch account; pasting the output ARN completes registration and the health check.

**Acceptance Scenarios**:

1. **Given** `--terraform`, **When** the command runs, **Then** no AWS command is executed by the CLI; the snippet is printed with principal and external id already filled in, pinned to the tagged module release.
2. **Given** the pasted role identifier is malformed, **When** the command validates it, **Then** it re-prompts with the expected shape rather than sending a doomed registration.

---

### User Story 4 - Multi-account declaration (Priority: P2)

A developer connecting a management account runs `landfall connect aws --management --member <accountId>[,...]`. The command creates/registers the management connection exactly as in Story 2, declares the listed member accounts on it (feature 079's declared-members shape), and prints the exact per-member instruction — the same pinned template, trust pointed at the management role — for the roles the customer must create in each member account.

**Why this priority**: Multi-account is the shape real customers arrive with (the operator's own directive on feature 079), but it builds directly on Story 2 and can ship after it.

**Independent Test**: Run with `--management --member 111122223333`; the connection registers with the member declared; the printed member-role instruction, followed in a scratch account, makes the member target healthy.

**Acceptance Scenarios**:

1. **Given** `--management` with one or more `--member` account ids, **When** registration completes, **Then** the connection carries the declared members and the member-role name (default or `--member-role-name`), and the integrations listing shows each member as its own target.
2. **Given** a malformed member account id, **When** the command validates flags, **Then** it refuses before any AWS or Landfall call, naming the offending value.
3. **Given** declared members whose member-account roles do not exist yet, **When** the health check runs, **Then** the management connection's own health is reported honestly and the pending per-member step is printed — an undone member is a stated next step, not a silent failure.

---

### User Story 5 - The docs guide leads with the command (Priority: P3)

The public docs-site AWS guide's happy path becomes: install the CLI, sign in, run `landfall connect aws`. The current inline CloudFormation/Terraform commands demote to a clearly labeled manual alternative, and the constitution v1.1.0 integration-docs requirement is satisfied for this feature by the same edit.

**Why this priority**: Documentation of the outcome; cannot precede the command's release. Blocks nothing.

**Independent Test**: A reader following only the updated guide's happy path — three commands total — reaches a healthy connection.

**Acceptance Scenarios**:

1. **Given** the updated guide, **When** a visitor reads the AWS page, **Then** the first path shown is install + login + connect, and the manual CloudFormation/Terraform path remains available below it.
2. **Given** the guide references the CLI, **When** the referenced release does not yet exist on the published tap, **Then** the guide is not yet published (docs ship after the CLI release in the rollout order).

---

### Edge Cases

- **The customer's AWS identity lacks IAM permissions**: the role-creation step surfaces the customer's own tool error verbatim plus one line naming the needed capability ("your AWS credentials must be allowed to create an IAM role"), and stops before registration.
- **The stack exists from a previous partial run**: role creation is an update-in-place, not a failure; the flow resumes.
- **Two developers onboard the same org concurrently with default names**: the second registration refuses on the name collision (existing platform behavior), and the error names the existing connection.
- **The CLI session's member is not an org admin**: the principal fetch is refused (US1); the command reports that connecting integrations needs an administrator, before any AWS action.
- **Network loss mid-flow**: every step either completed or didn't; the resume message (Story 2 scenario 6) covers each boundary.
- **The pinned template tag is unreachable (GitHub outage)**: refuse with the manual-path pointer; never fall back to an unpinned branch.
- **The developer's `aws` CLI is v1 or misconfigured region**: region resolves in order: `--region` flag → the platform's suggested region → the customer's own AWS CLI default; whichever wins is printed before creation.

## Requirements *(mandatory)*

### Functional Requirements

**The onboarding-info surface (Story 1 — monorepo)**

- **FR-001**: The platform MUST expose, to organization administrators only, the platform principal identifier that customer role trust policies must name, plus a suggested region; the response MUST contain no secret value.
- **FR-002**: The principal MUST be derived from the platform's own runtime identity with zero new deployment configuration on cloud deployments, and the derivation MUST be cached rather than performed per request.
- **FR-003**: A deployment without a cloud identity MUST answer "not available on this deployment" with guidance — never a fabricated or empty-but-200 value — and the refusal MUST be distinguishable from an authorization failure.
- **FR-004**: The surface MUST be read-only and add zero migrations.

**The command (Stories 2–4 — landfall-cli repo)**

- **FR-005**: `landfall connect aws` MUST require an existing cached CLI session and stop with the exact sign-in instruction when absent.
- **FR-006**: Organization resolution: the command uses the CLI session's own pinned organization (a session belongs to exactly one — feature 043) and echoes it before anything is created; `--org <slug>` acts only as a guard — a mismatch with the session's pin stops the command with a re-login instruction, never a silent re-target. *(Refined during planning — research R1: the original several-orgs prompt modeled the web sign-in, not this CLI's session model.)*
- **FR-007**: The external id MUST be generated locally with cryptographic randomness (≥ 16 bytes entropy), never prompted for, never logged, and never displayed for manual copying in the default flow.
- **FR-008**: Role creation MUST run under the customer's own AWS tooling and credentials; the CLI MUST NOT read, store, or transmit any AWS credential, and MUST NOT embed cloud SDKs for this purpose (no new dependencies — the CLI's near-zero footprint is a named constraint).
- **FR-009**: The role template MUST be fetched only from the published module repository at a pinned tag and verified against a checksum recorded in the CLI release; on mismatch or fetch failure the command MUST refuse (the bytes reach a shell that creates IAM resources — the feature-056 externally-consumed-surface discipline).
- **FR-010**: After creation, the command MUST register the connection through the existing integrations surface (role mode, named connection) and run the existing health check, reporting the connected AWS account identifier.
- **FR-011**: Failure at any step MUST report what completed, what did not, and the exact resume action; a name collision on registration MUST refuse and name the existing connection, never overwrite.
- **FR-012**: `--terraform` MUST print the pinned module snippet pre-filled with principal and external id, execute no AWS command, validate the pasted role identifier's shape, then continue with registration + health check.
- **FR-013**: `--management --member <id>[,...] [--member-role-name <name>]` MUST validate member account ids before any call, register the declared members on the connection, and print the exact member-role instruction for accounts whose roles do not exist yet.
- **FR-014**: Every failure message in the command MUST be actionable prose (what happened, what to do), never an unhandled stack trace; the customer's own AWS tool errors are surfaced verbatim beneath the CLI's one-line interpretation.

**Rollout (Story 5 + sequencing)**

- **FR-015**: Monorepo changes (endpoint + its tests) MUST be mergeable independently of and before the CLI change; the CLI change MUST degrade cleanly against an older platform (a 404 on the info endpoint reads as "this deployment does not support automated onboarding yet").
- **FR-016**: The docs-site AWS guide MUST lead with install + login + connect and keep the manual path as the labeled alternative; the guide edit ships only after the CLI release that contains the command (constitution v1.1.0's integration-docs requirement, sequenced honestly).
- **FR-017**: The CLI release itself (version bump, tag, tap update per the CLI repo's release runbook) is an operator step, tracked as such.

### Key Entities

- **Onboarding info**: the platform principal identifier + suggested region an admin may read — derived, cached, never secret.
- **External id**: a locally generated shared secret binding the customer's role trust to this one connection; stored only where connection secrets already live.
- **Pinned template**: the published, tagged role template plus its checksum recorded in the CLI release — the only bytes the command will hand to the customer's AWS tooling.
- **Connection**: the existing named integration connection (079 shape), unchanged; this feature only automates its creation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A signed-in developer with working AWS credentials reaches a healthy AWS connection with **one command** and at most **one interactive choice** (org selection), typing zero ARNs, zero external ids, and zero region values in the default flow.
- **SC-002**: End-to-end time from command to healthy connection is bounded by AWS's own stack-creation time plus seconds — no step waits on a human hand-off in the default flow.
- **SC-003**: The CLI ships the feature with **zero new runtime dependencies**, verified by its dependency manifest.
- **SC-004**: A tampered or unfetchable template results in **zero** AWS commands executed, in 100% of cases — verified by test.
- **SC-005**: On a deployment without a cloud identity, the command exits with the documented guidance in 100% of cases; nothing is created anywhere.
- **SC-006**: The monorepo endpoint answers admin requests from cache after the first derivation (at most one identity lookup per process lifetime under steady state) and refuses non-admins identically to existing admin-gated integration surfaces.
- **SC-007**: Every distinct failure mode named in the acceptance scenarios (no session, no aws CLI, checksum mismatch, permission denied, partial completion, name collision, not-available deployment) has a test asserting its exact user-facing behavior.
- **SC-008**: The updated docs guide's happy path is three commands (install, login, connect), and the manual path remains reachable from the same page.

## Assumptions

- **The external id is generated client-side**, refining issue #1168's original "server-minted" sketch: it is a shared secret needed server-side only at read time, where it already arrives via connection registration — client generation removes a storage question without weakening anything (it ends up in the same two places either way).
- **The platform principal is the platform's runtime role identity** (one per deployment, shared across organizations). A per-organization assuming principal would require per-org cloud identities the platform does not have; tenant isolation continues to rest on the external id + per-connection trust, as shipped in 079.
- **`connect` is a new command family** (`landfall connect aws`), leaving room for `connect datadog` etc.; it does not fold into `landfall onboard` (feature 056), which is not yet implemented in the CLI — a follow-up hook, noted in #1168.
- **The template checksum is recorded in the CLI at release time** and updated only by a reviewed CLI release, mirroring how the pinned tag itself changes.
- **Scratch-account end-to-end verification is an operator step** (real AWS account + real deployment), like 079's; everything below it is automatically tested with the customer-tooling boundary faked.
- **The CLI repo's existing test style** (`node --test`, no framework) covers the new command; the monorepo's Testcontainers suite covers the endpoint.

## Out of Scope

- Hosting the template on S3 for AWS-console quick-create links (would need new public infrastructure; the CLI path supersedes the need).
- `landfall onboard --status` checklist integration (feature 056 is unimplemented in the CLI; noted as a follow-up hook).
- Auto-creating member-account roles across an AWS Organization (declared members only, per 079's recorded decision).
- Any change to connection resolution, credential handling, or the capability catalog shipped in 079.
- Automating the CLI release/tap pipeline (the release stays the CLI repo's manual runbook, per spec 050's recorded scope boundary).
- `connect` for providers other than AWS (the command family is named to allow them later; nothing else is built now).
