# Feature Specification: Guided AWS Cross-Account IAM Role Onboarding

**Feature Branch**: `604-aws-iam-onboarding`
**Created**: 2026-09-10
**Status**: Draft
**Input**: User description: "AWS integration: guided cross-account IAM role onboarding (least-privilege, no long-lived keys) — GitHub epic #604, sub-issues #605-#609"

**Note on numbering**: this feature's directory and branch are named for the GitHub epic it closes
(`#604`, sub-issues `#605`-`#609`), not the next sequential `NNN` spec number — matching the
issue numbering the epic and its five stories already use for traceability.

## Clarifications

### Session 2026-09-10 (non-interactive — resolved against real code and public AWS docs, per
operator direction; no product judgment call was needed for either question, so nothing here was
escalated as `needs-human`)

- **Q: What is the exact, current least-privilege IAM action list the default and add-on
  permission-policy statements must contain?** → **A**: Read directly from
  `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` (never transcribed from the epic issue
  text, which is incomplete) —
  - **Default policy** (matches the issue text exactly): `cloudwatch:ListMetrics`,
    `cloudwatch:GetMetricData`, `cloudwatch:GetMetricStatistics`, `logs:DescribeLogGroups`,
    `logs:DescribeLogStreams`, `logs:FilterLogEvents`.
  - **Additional-capabilities add-on** (the issue names only three of these; the real plugin code
    calls **seven** distinct actions under its own "Pro-gated" operations, added incrementally by
    features 002 and 20260825-architecture-auto-mapping): `elasticloadbalancing:DescribeTargetHealth`,
    `elasticloadbalancing:DescribeLoadBalancers`, `elasticloadbalancing:DescribeTargetGroups`,
    `ecs:DescribeServices`, `ecs:ListClusters`, `ecs:ListServices`, `cloudtrail:LookupEvents`. The
    corrected count and list are load-bearing for FR-010/FR-014/FR-015 below — a generator built
    from the issue text's three-action list would under-grant the add-on and fail FR-015's own
    drift check against the real plugin.
  - Epic `#627` (GuardDuty, Security Hub, WAF signal plugins) was planned but **not yet
    implemented** as of this spec's original clarification session — no plugin file, no SDK calls
    existed for any of the three. **Correction (2026-09-10, discovered when this feature's branch
    was rebased onto `dev` immediately before merge): epic #627 landed in `dev` while this feature
    was in flight**, adding three new `SourcePlugin`s (`guardduty`, `securityhub`, `wafv2`) that
    share the existing `'aws'` `integrationId` alongside `cloudwatch`. This feature's own FR-015
    drift test (`apps/core-api/src/integrations/aws-permission-policy-drift.spec.ts`) caught the
    change immediately, exactly as designed — its guard assertion is updated to the new, real set
    of four AWS-`integrationId` source factories. This feature still does not build those three
    services' policy add-on blocks (FR-016's extensibility point exists precisely so a follow-up
    can add them without restructuring `buildPermissionPolicy`) — an organization connecting AWS
    via this wizard's generated least-privilege policy today gets CloudWatch access only; reaching
    GuardDuty/Security Hub/WAF findings through the same role requires that follow-up work,
    tracked as new scope rather than silently assumed to already be covered.
- **Q: Does the wizard's guided role-creation step reuse the CLI's already-published
  CloudFormation/Terraform module (`specs/079-integration-aware-aws/module-src/`,
  `landfalls-ai/landfall-aws-onboarding`), or does it need a web-native equivalent?** → **A**:
  Web-native, generated JSON — the wizard's trust-policy and permission-policy documents (Stories
  2-3) are generated fresh by this feature's own endpoints, not by invoking or forking the CLI's
  published module. Reusing that module would mean reusing exactly the thing this epic exists to
  replace: both its CloudFormation and Terraform variants attach the broad AWS-managed
  `ReadOnlyAccess` policy (`specs/079-integration-aware-aws/module-src/cloudformation/landfall-readonly-role.yaml:39`,
  `.../terraform/main.tf:51`) by deliberate prior design choice ("nothing custom to audit"), which
  is the opposite of Story 3's least-privilege goal. The wizard's command-line instructional step
  (FR-021) therefore shows plain `aws` CLI commands operating on the generated JSON directly —
  `aws iam create-role --assume-role-policy-document file://trust-policy.json`, then
  `aws iam create-policy --policy-document file://permission-policy.json` followed by
  `aws iam attach-role-policy` — **not** `aws iam put-role-policy` (AWS's own guidance prefers a
  reusable, versioned customer-managed policy over an inline one for a role a third party assumes)
  and **not** a CloudFormation quick-create console link (explicitly out of scope per the epic, and
  precluded regardless by resolving "web-native, generated JSON" above — there is no template to
  point a quick-create link at). Verified against `docs.aws.amazon.com/cli/latest/reference/iam/`
  for `create-role`, `create-policy`, and `attach-role-policy` as of this spec's date.

## Why

The AWS integration adapter (`libs/integrations/src/aws-adapter.ts`, feature 046) already
implements cross-account IAM role assumption end-to-end in code: a dual `authMode: 'keys' | 'role'`
config, a real `AssumeRoleCommand` flow, and an `externalId` field. Feature 081 separately shipped
`AwsOnboardingInfoService`, which already answers "what AWS identity will assume my role?" from the
platform's own runtime credentials. What is still missing is the entire onboarding *experience*
around these two pieces: today an administrator choosing "role" in the web integrations UI gets two
bare, generic text inputs (Role ARN, External id) and has to independently reverse-engineer what
trust policy to write, what IAM permissions are actually needed, and whether they got it right. A
CLI-only flow (`landfall connect aws`, feature 081) automates this end to end for developers
comfortable with a terminal, but it (a) is not reachable from the web UI at all, and (b) attaches
the broad AWS-managed `ReadOnlyAccess` policy rather than a least-privilege one.

This feature closes that gap for the web onboarding path: Landfall hands an administrator its own
account/role identity, a ready-to-paste trust policy, and a ready-to-paste least-privilege
permission policy scoped to exactly what Landfall's CloudWatch signal plugin actually calls; the
administrator creates the role in their own AWS console or CLI, pastes back the resulting ARN, and
Landfall confirms not just that the role authenticates but which specific capabilities (metrics,
logs) it can actually reach.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A generated external id, not an invented one (Priority: P1)

An organization administrator connecting AWS via an IAM role no longer invents the external id
that protects against the confused-deputy problem. Landfall generates a high-entropy value for
that one connection, before the administrator has created anything in AWS, and holds onto it long
enough to embed in the trust policy the administrator will paste into their own account.

**Why this priority**: Every other story in this feature (the trust policy, the wizard) needs this
value to exist first, and it closes a real security gap on its own — a customer-invented external
id is often short, guessable, or reused across vendors, undermining the one protection it exists
to provide.

**Independent Test**: Starting a new role-mode AWS connection produces a high-entropy,
connection-unique external id with no text entry from the administrator; the value is retrievable
for that connection until the connection is either completed or abandoned; an existing connection
that already has an administrator-supplied external id is unaffected and keeps authenticating.

**Acceptance Scenarios**:

1. **Given** an administrator starting a new role-mode AWS connection, **When** they reach the
   external id step, **Then** Landfall has already generated the value and displays it — the
   administrator never types or chooses it.
2. **Given** two separate role-mode connections (same or different organizations), **When** their
   external ids are compared, **Then** they are different, high-entropy values.
3. **Given** a connection created before this feature shipped with an administrator-supplied
   external id, **When** its health check or a real read runs, **Then** it authenticates exactly as
   it did before — nothing about its stored value changes.
4. **Given** a role is later assumed for a connection whose external id Landfall generated,
   **When** the `AssumeRole` call is inspected, **Then** the external id it sends is provably the
   same value that was ever displayed to the administrator — never a different, silently rotated
   one.

---

### User Story 2 - Landfall's own identity and a ready trust policy (Priority: P1)

An administrator setting up the IAM role needs to know exactly which AWS principal to trust and
gets the finished trust-policy document to paste, rather than being told an account id and left to
write the JSON themselves.

**Why this priority**: Independently useful today even before the wizard exists (it replaces "ask
your Landfall contact" with a self-serve, always-current answer), and every later story that
displays a trust policy depends on it.

**Independent Test**: Requesting the trust policy for a specific in-progress connection returns a
complete, syntactically valid trust-policy document naming Landfall's actual current-environment
principal and that connection's external id; requesting it again later (including from a
differently-deployed environment) reflects that environment's own real identity with no
configuration change.

**Acceptance Scenarios**:

1. **Given** an environment with a real cloud identity, **When** an administrator requests the
   trust policy for their in-progress connection, **Then** it names the specific role Landfall
   actually runs as in that environment (not merely the bare account id) and the external id
   generated for that connection.
2. **Given** two differently-deployed environments (e.g. today's environment and a future second
   one), **When** each requests its own trust policy, **Then** each names its own environment's real
   identity, with no code change required to tell them apart.
3. **Given** a deployment with no cloud identity to derive a principal from, **When** the trust
   policy is requested, **Then** the response says so honestly rather than fabricating a value.
4. **Given** repeated requests, **When** the platform identity is resolved, **Then** it is not
   re-derived from scratch on every request.

---

### User Story 3 - A least-privilege permission policy, not "read everything" (Priority: P1)

An administrator creating the role gets a ready-to-paste permission-policy document scoped to
exactly the AWS actions Landfall's telemetry reads actually use — not the broad AWS-managed
"read everything in this account" policy the CLI path uses today.

**Why this priority**: This is the epic's core security improvement and the one piece none of the
prior AWS onboarding work (features 046/079/081) ever addressed — those shipped auditability
("nothing custom to write") at the cost of scope, and this story is what actually narrows it.

**Independent Test**: Requesting the permission policy returns a document containing exactly the
actions Landfall's CloudWatch reads currently issue, with an honest, separately-labeled
optional add-on for the small set of extra capabilities Landfall's telemetry can also use, and an
explanation, not a footnote, of the one AWS-imposed limitation the policy cannot avoid.

**Acceptance Scenarios**:

1. **Given** the default request (no log groups named, no add-on requested), **When** the policy is
   generated, **Then** it grants exactly the metrics and logs actions Landfall's CloudWatch reads
   currently use, with the logs actions scoped to `Resource: "*"` and copy explaining that this is
   the fallback for "no log groups named yet," not a shortcut.
2. **Given** the administrator supplies one or more specific log group names/ARNs, **When** the
   policy is regenerated, **Then** the logs actions are scoped to exactly those ARNs.
3. **Given** any request, **When** the policy is generated, **Then** the accompanying copy states
   plainly that the metrics actions are necessarily account-wide (`Resource: "*"`) because AWS
   itself does not support scoping them to a resource — not glossed over as if it were avoidable.
4. **Given** the administrator opts into either the recommended architecture-map add-on or the
   genuinely-optional capabilities add-on, **When** the policy is generated, **Then** each opted-in
   add-on's actions appear as their own clearly separate, distinctly-labeled statement, never merged
   invisibly into the default grant or into each other.
5. **Given** a future signal plugin adds a new AWS read operation Landfall did not previously use,
   **When** the policy generator's own check runs, **Then** it fails until the generator is updated
   to match — a mismatch is caught by an automated check, not discovered by a customer's access
   error.

---

### User Story 4 - One guided flow, start to finish (Priority: P1) 🎯 MVP

An administrator choosing "AWS" and "IAM role" in the integrations settings gets one continuous,
step-by-step flow — generate the external id, copy the trust policy, copy the permission policy,
go create the role in AWS, paste back the ARN — instead of two unlabeled text boxes and no
guidance. Connecting AWS by role becomes at least as easy as connecting it with static keys.

**Why this priority**: This is what actually makes Stories 1-3 reachable by anyone who is not
comfortable reverse-engineering an API from three separate JSON blobs; it is the feature's
customer-visible deliverable and depends on all three preceding stories existing.

**Independent Test**: An administrator with no prior knowledge of this feature's internals can go
from "select AWS, select IAM role" to a healthy, verified connection using nothing but what the
wizard shows and copy/paste — no source code, no separate documentation required mid-flow.

**Acceptance Scenarios**:

1. **Given** an administrator selects AWS and chooses "IAM role" as the authentication mode,
   **When** they proceed, **Then** they see, in order: the generated external id, the trust-policy
   JSON with a one-click copy, the permission-policy JSON (with a place to name specific log groups
   and an explicit checkbox for the additional-capabilities add-on) with a one-click copy, plain
   instructions for creating the role in AWS (both a console click-path and an equivalent
   command-line path), and finally a field to paste the resulting role ARN.
2. **Given** the administrator pastes a role ARN and submits, **When** the connection is checked,
   **Then** it goes through the exact same verification every AWS connection already goes through
   today — this story changes nothing about what "connected" means.
3. **Given** an administrator abandons the flow after the external id was generated but before a
   role ever gets created, **When** they return later (or never return), **Then** the abandoned
   attempt has a defined, bounded fate — it does not accumulate indefinitely, and starting the
   wizard again does not collide with or get blocked by the earlier attempt.
4. **Given** the existing static-keys connection path, **When** this feature ships, **Then** it is
   completely unchanged — same fields, same behavior, same tests passing unmodified.

---

### User Story 5 - Knowing what the role can actually reach (Priority: P2)

Once a role-mode connection is saved and authenticates, an administrator can find out — on demand,
not only automatically at connect time — specifically whether it can read CloudWatch metrics and
specifically whether it can read logs, so a too-narrow policy is caught during setup instead of
mid-incident.

**Why this priority**: Valuable and independently shippable, but it is a diagnostic layered on top
of a connection that Stories 1-4 already make possible to create; nothing else in this feature
depends on it.

**Independent Test**: Against a role-mode connection whose policy grants only one of the two
capabilities, running the check reports that capability as reachable and the other as blocked, with
AWS's own denial message attached to the blocked one; running it again later re-checks live rather
than replaying a stale result.

**Acceptance Scenarios**:

1. **Given** a successfully connected role-mode AWS connection, **When** an administrator asks
   Landfall to check resource access, **Then** they see, separately, whether metrics reads succeed
   and whether logs reads succeed.
2. **Given** a connection whose policy grants only metrics access, **When** the check runs,
   **Then** logs is reported as blocked, showing AWS's real denial message rather than a generic
   failure — and the reverse also holds for a logs-only policy.
3. **Given** this check fails for one capability, **When** the administrator looks at the
   connection's existing authentication status, **Then** that status is unaffected — this is an
   additional, informational signal, never a reason a connection stops being usable.
4. **Given** an administrator wants a fresh read, **When** they re-run the check, **Then** it
   re-verifies live rather than only ever running once at connect time.

---

### Edge Cases

- An administrator directly calling the connection-save API without ever visiting the wizard (or a
  future non-web caller) still supplies a customer-chosen external id if they choose to — the
  server-generated path augments the existing free-text field, it does not remove the ability to
  set one directly, matching the backward-compatibility requirement of Story 1.
- A deployment with no cloud identity at all (local development, a CI run) cannot show a trust
  policy naming a real principal — the wizard says automated role setup is unavailable on this
  deployment and points at the static-keys path, the same honesty contract `AwsOnboardingInfoService`
  already applies.
- An administrator names a log group that does not exist yet (they intend to create it later, or
  mistype it) — the permission policy is generated from what they typed; Landfall does not validate
  that the log group exists before generating the policy, since doing so would need credentials it
  does not have until the connection completes.
- Two administrators in the same organization start the wizard for the same provider at
  overlapping times — the second one to reach the external-id step does not silently corrupt or
  reuse the first's in-progress attempt.
- The resource-access diagnostic is asked to run against a connection that fails ordinary
  authentication (a revoked role, a deleted role) — it reports the diagnostic as unable to run for
  an unauthenticated connection rather than reporting both capabilities as "blocked," which would
  misrepresent an authentication failure as a permissions problem.
- The permission-policy generator's base action list must track the real, current set of AWS API
  calls Landfall's CloudWatch reads issue, including calls added incrementally over time — not only
  the three most prominent ones a casual read of the feature's originating request names.

## Requirements *(mandatory)*

### Functional Requirements

**External id (Story 1 / issue #605)**

- **FR-001**: For a new role-mode AWS connection, the system MUST generate a high-entropy external
  id server-side (no less entropy than a modern session/API-token secret already generated
  elsewhere in the platform) rather than accepting free text from the administrator as the only
  option.
- **FR-002**: The generated external id MUST be unique per connection and MUST be retrievable for
  that specific in-progress connection until it is either completed (a role ARN is saved against
  it) or abandoned.
- **FR-003**: The generated external id MUST be stored the same way every other adapter secret
  value is stored today (the dedicated secrets store, never a plain database column).
- **FR-004**: The exact external id value used in the real `AssumeRole` call for a connection MUST
  be provably the same value that was ever displayed to the administrator for that connection — no
  path may regenerate or substitute a different value silently.
- **FR-005**: An existing connection created with an administrator-supplied external id MUST
  continue to authenticate unchanged; this feature MUST NOT require re-entering or migrating any
  existing connection's external id.

**Platform identity & trust policy (Story 2 / issue #606)**

- **FR-006**: The system MUST expose, to organization administrators, a complete trust-policy
  document for a given in-progress connection, naming Landfall's actual current-environment
  IAM principal (the specific role, not merely the containing account id) and that connection's
  external id.
- **FR-007**: The named principal MUST be derived from the platform's own live runtime identity,
  MUST require no per-environment hardcoded configuration, and MUST differ correctly across
  distinct deployed environments without a code change.
- **FR-008**: Resolving the platform's own identity MUST be cached rather than re-derived on every
  request.
- **FR-009**: On a deployment with no resolvable cloud identity, the trust-policy request MUST
  answer honestly that automated role setup is unavailable, never a fabricated or empty-but-success
  answer.

**Least-privilege permission policy (Story 3 / issue #607)**

- **FR-010**: The system MUST generate a default permission-policy document containing exactly the
  AWS actions Landfall's CloudWatch telemetry reads currently issue — derived from (or checked
  against) the real, current set of AWS SDK calls that code path makes, not a fixed list
  transcribed once and left to drift. As resolved in Clarifications above, this is currently the
  six actions `cloudwatch:ListMetrics`, `cloudwatch:GetMetricData`, `cloudwatch:GetMetricStatistics`,
  `logs:DescribeLogGroups`, `logs:DescribeLogStreams`, `logs:FilterLogEvents`.
- **FR-011**: Where the administrator supplies specific log group names or ARNs, the generated
  policy's logs-related actions MUST be scoped to exactly those resources.
- **FR-012**: Where no log groups are supplied, the generated policy's logs-related actions MUST
  fall back to an account-wide resource scope, and the accompanying explanatory copy MUST state
  that this is a fallback for an unspecified scope, not a limitation of the policy generator itself.
- **FR-013**: The accompanying copy MUST state, plainly and not only in a footnote, that the
  metrics-related actions are necessarily account-wide because AWS does not support scoping them to
  a specific resource.
- **FR-014**: The system MUST offer the additional, non-default AWS read capabilities Landfall's
  telemetry can also use as separate, explicitly opt-in policy statements, labeled by the real
  Landfall capability each one enables — never folded silently into the default policy, and never
  merged into one generic "additional capabilities" checkbox that obscures which declined
  capability breaks which feature (revised 2026-09-10, senior design review S1 — see below). As
  resolved in Clarifications above, the complete real set (not the three the originating issue text
  named) is seven actions, split into two tiers by actual product meaning rather than by a
  LocalStack-support label:
  - **`architecture-map`** (recommended, pre-checked by default in the wizard):
    `elasticloadbalancing:DescribeTargetHealth`, `elasticloadbalancing:DescribeLoadBalancers`,
    `elasticloadbalancing:DescribeTargetGroups`, `ecs:ListClusters`, `ecs:ListServices`. These five
    are already called **unconditionally** by the shipped, default-on daily architecture-mapping
    background pass (`apps/core-api/src/architecture/aws-inference.service.ts`) — an administrator
    who declines this tier gets a silently broken ECS/ELB architecture map with no warning, so the
    wizard must not present it as an easy-to-decline generic extra.
  - **`optional-capabilities`** (genuinely optional, unchecked by default): `ecs:DescribeServices`,
    `cloudtrail:LookupEvents`. Neither is called by any unconditional code path today; both are
    used opportunistically by the investigator agent when available.
- **FR-015**: The system MUST provide a way to verify that the default policy's action list has not
  drifted from the real AWS SDK calls the CloudWatch read path issues, so a newly added call without
  a matching policy update is caught before a customer ever hits a permissions error because of it.
- **FR-016**: The permission-policy generator's design MUST accommodate additional opt-in
  capability blocks being added later (beyond the ones named in this feature) without restructuring
  how existing blocks are expressed, since further AWS-native read capabilities for this same
  connection are already planned as separate, later work.

**Guided wizard (Story 4 / issue #608)**

- **FR-017**: For the "IAM role" authentication mode, the system MUST present a single guided flow,
  reached from the same place an administrator already goes to connect AWS, that in order: confirms
  the auth mode, shows the generated external id, shows the trust-policy document with a one-action
  copy, shows the permission-policy document (with a way to name log groups and to opt into each of
  the two labeled add-on tiers — the architecture-map tier pre-checked by default, per FR-014) with
  a one-action copy, gives plain role-creation instructions covering both an AWS console click-path
  and an equivalent command-line path, and finally accepts the resulting role ARN.
- **FR-018**: Submitting the completed wizard MUST go through the exact same validation and
  verification a role-mode connection already goes through today — this feature MUST NOT introduce
  a second, different notion of "connected."
- **FR-019**: An in-progress wizard attempt that is abandoned before a role ARN is ever submitted
  MUST have a defined, bounded fate (it must not be possible for abandoned attempts to accumulate
  without limit for an organization), and that fate MUST be exercised by a test.
- **FR-020**: The existing static-keys authentication path (its fields, its behavior, its passing
  tests) MUST be entirely unchanged by this feature.
- **FR-021**: The command-line role-creation instructions shown in the wizard MUST reflect AWS's
  currently documented CLI syntax for creating a role and attaching a permission policy to it. As
  resolved in Clarifications above, this is `aws iam create-role` (trust policy) followed by
  `aws iam create-policy` + `aws iam attach-role-policy` (a reusable, versioned customer-managed
  permission policy) — never the inline `aws iam put-role-policy` form and never a CloudFormation
  quick-create console link.

**Resource-access diagnostic (Story 5 / issue #609)**

- **FR-022**: For a role-mode AWS connection that has already authenticated, the system MUST offer
  a way to check, separately, whether CloudWatch metrics reads and whether CloudWatch logs reads
  actually succeed against that connection's real policy.
- **FR-023**: The diagnostic MUST attempt one low-cost, genuinely read-only call per capability and
  report each capability as reachable or blocked; a blocked capability's report MUST include AWS's
  own denial message.
- **FR-024**: The diagnostic MUST be re-runnable on demand and MUST NOT be limited to running only
  once at the moment a connection is first saved.
- **FR-025**: The diagnostic's outcome MUST NOT change whether the connection is considered
  authenticated or usable — it is additional, informational surface only, and MUST NOT alter the
  existing authentication-only verification's pass/fail behavior or gate whether a connection saves.
- **FR-026**: The diagnostic MUST be presented as part of the connection's ordinary status/health
  view, not as a blocking step the administrator must clear before anything else works.

### Key Entities

- **Draft role-setup attempt**: an in-progress, not-yet-usable role-mode AWS connection that exists
  only to hold a generated external id until an administrator either finishes it (submits a role
  ARN) or abandons it. Never appears in any connection listing an administrator or the diagnosis
  agent would otherwise see as "configured."
- **External id**: a high-entropy, connection-scoped shared secret that binds one customer role's
  trust to one Landfall connection, generated once and never changed for that connection's lifetime.
- **Trust-policy document**: the JSON an administrator pastes into their own AWS role's trust
  relationship, naming Landfall's real platform principal and one connection's external id.
- **Permission-policy document**: the JSON an administrator pastes as their role's permissions —
  a default block scoped to Landfall's actual CloudWatch read usage, plus an explicitly separate,
  opt-in block for additional capabilities.
- **Resource-access diagnostic result**: a per-capability (metrics, logs) reachable/blocked
  judgment for an already-authenticated role-mode connection, re-checkable on demand, carrying
  AWS's own message on a blocked capability.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator can go from choosing "AWS" + "IAM role" to a working, verified
  connection using only what the guided flow shows them — typing no ARN by hand except pasting back
  the one their own AWS tool produced, and typing no external id at all.
- **SC-002**: 100% of newly created role-mode connections use a server-generated external id with
  materially more entropy than a short, human-invented string, and no two connections ever share
  one.
- **SC-003**: The trust policy shown always names the specific, real identity of the environment
  answering the request, demonstrated across at least two independently deployed environments with
  zero code change between them.
- **SC-004**: The default permission policy's action list has zero undetected drift from the real
  AWS calls Landfall's CloudWatch reads issue — verified by an automated check, not by a customer
  reporting a permissions error.
- **SC-005**: After connecting, an administrator can learn within a single on-demand check whether
  metrics reads and whether logs reads each actually succeed, without needing an incident to find
  out.
- **SC-006**: The number of abandoned, never-completed role-setup attempts an organization can
  accumulate stays bounded regardless of how many times an administrator restarts the wizard without
  finishing it.
- **SC-007**: Every AWS connection that existed before this feature shipped — keys mode, and
  role mode with an administrator-supplied external id — continues to authenticate and pass its
  existing health check with no administrator action required.

## Assumptions

- The wizard is additive UI for the existing "AWS" provider entry in the integrations settings; it
  does not become a separate, second AWS entry point, matching how the rest of the integrations
  surface avoids two entrances to the same configuration.
- "Least privilege" is measured against Landfall's own actual, current read usage (its CloudWatch
  signal plugin's real AWS SDK calls), not against a hypothetical minimal set someone could derive
  from AWS documentation alone — the two can drift, and this feature is scoped to the former.
- A one-click "launch this in the AWS console" style shortcut (e.g. a pre-filled CloudFormation
  quick-create link) is a reasonable future enhancement but is out of scope here; this feature's
  guided flow relies on copy-paste JSON plus documented AWS CLI/console steps, the baseline every
  comparable integration supports.
- The two AWS-native read capabilities named in this feature (CloudWatch metrics, CloudWatch logs)
  are the base scope; further AWS-native security-signal capabilities (e.g. from other, separately
  tracked work) are expected to extend the same add-on mechanism this feature establishes rather
  than requiring their own separate onboarding flow.
- Changing the existing `authMode: 'keys'` (static access key) path is explicitly out of scope.
- Weakening or replacing the existing authenticate-only connection verification (which deliberately
  does not probe authorization) is explicitly out of scope; the resource-access diagnostic in this
  feature is additive, never a replacement for it.
- **Recorded as a known limitation, not resolved by this feature (added 2026-09-10, senior design
  review S10)**: after this feature ships, three different things all describe themselves as "the
  AWS role Landfall uses," with nothing keeping them in sync — (1) the published CloudFormation/
  Terraform module in `landfalls-ai/landfall-aws-onboarding`, which attaches the broad AWS-managed
  `ReadOnlyAccess` policy; (2) Landfall's own dogfood telemetry role for this platform's own AWS
  account; (3) this feature's wizard-generated least-privilege JSON policy. Drift is
  one-directional and safe from (1) to (3): `ReadOnlyAccess` is a strict superset, so a CLI-created
  role never breaks when a plugin adds a new operation. Drift is NOT safe the other direction: (3)
  could start failing when a plugin adds an operation the generated policy does not yet grant —
  which is exactly why FR-015's drift check is a hard requirement, not a nice-to-have. Reconciling
  all three into one definition is out of scope for this feature.

## Out of Scope

- Any change to the `authMode: 'keys'` static-credential connection path.
- Any change to what makes a connection pass its existing authentication check, or to that check's
  deliberate choice not to probe authorization.
- A one-click AWS-console "quick-create stack" launch link.
- Building the AWS-native security-signal read capabilities themselves (GuardDuty, Security Hub,
  WAF) — tracked as separate work; this feature only ensures its permission-policy mechanism can
  accommodate their add-on blocks later.
