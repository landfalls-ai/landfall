# Feature Specification: Real-Account Investigation Fidelity (Canonical Keys + Coralogix Query Example)

**Feature Branch**: `20260830-170527-real-account-canonical-keys`
**Created**: 2026-08-30
**Status**: Draft
**Input**: User description: "Fix real-account investigation degradation from issue #1208 (landfalls-ai/landfall): (1) canonical resource keys in LIVE_RESOURCES/live-resource-catalog.ts are sandbox-shaped (point at the 022 demo scenario's /landfall/cloudfront/E123ABC handles) and honestly fail on a real customer AWS account instead of falling through to discovery, so weak models retry a dead key instead of calling discover_log_groups; (2) the Coralogix plugin's `query` OperationDescriptor has no working DataPrime example, so models draw real HTTP 400s instead of a working query. Gate the canonical demo-scenario resource keys behind detection of the LocalStack starter-sandbox AWS connection (the connection's `endpoint` field, already validated and non-secret) so a real AWS connection never sees them, and add a known-good minimal DataPrime example (e.g. `source logs | limit 10`) to the Coralogix `query` descriptor so it renders into the investigation agent's opening prompt. Source issue: https://github.com/landfalls-ai/landfall/issues/1208"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Investigator on a real AWS account isn't misled by dead demo-scenario shortcuts (Priority: P1)

An incident responder at an organization connected to their own real AWS account (not the seeded
LocalStack starter sandbox) declares an incident. The investigating agent tries to read a metric or
log resource. Today, on some code paths the agent (or a claim-verification step, or the dashboard
widget data proxy) can still be handed one of a small set of hardcoded demo-scenario resource
handles that only exist in the LocalStack sandbox (e.g. a specific CloudFront distribution ID and
log-group path used by the built-in demo scenario). Against a real account these always fail with an
honest "does not exist" error, and a less capable model tends to retry the same dead handle instead
of discovering what actually exists in the connected account — wasting tool calls and stalling the
investigation.

**Why this priority**: This is the core defect from issue #1208, observed live against the
organization's real AWS account, and it directly degrades every real-account investigation that
touches AWS metrics or CloudWatch logs — the platform's primary supported telemetry source.

**Independent Test**: Connect an org to a real (non-sandbox) AWS account, run an investigation that
would previously have been offered one of the demo scenario's canonical resource handles, and confirm
the agent is never handed those dead handles — it either goes straight to discovery/scoped resources,
or (if it does encounter a not-found response from a real read) it recovers by discovering the actual
resource instead of repeating the same failed read.

**Acceptance Scenarios**:

1. **Given** an org whose AWS connection is a real customer account (not the seeded LocalStack
   starter sandbox), **When** the diagnosis agent's opening scope is built, **Then** none of the demo
   scenario's canonical resource handles are included in what the agent is told it can read.
2. **Given** an org whose AWS connection is a real customer account, **When** a claim-verification
   read or the dashboard `add_widget` data proxy resolves a resource key that happens to match one of
   the demo scenario's canonical handles, **Then** the lookup does not silently succeed against
   sandbox-shaped defaults it has no business using — it is treated as any other real, unrecognized
   resource key.
3. **Given** an org whose AWS connection *is* the seeded LocalStack starter sandbox, **When** the
   diagnosis agent investigates the CloudFront-5xx demo scenario, **Then** behavior is unchanged from
   today — the canonical resource handles still resolve and the demo scenario still works end to end.
4. **Given** a real-account investigation where a log-group read comes back not-found, **When** the
   agent continues investigating, **Then** the system prompt already directs it to try discovering the
   actual log group rather than repeating the same read.

---

### User Story 2 - Investigator gets real Coralogix log data instead of query syntax errors (Priority: P1)

An incident responder at an organization connected to Coralogix declares an incident. The
investigating agent decides to query Coralogix logs and constructs a DataPrime query from scratch,
guided only by the field-level parameter hints in its capability list. Today those hints describe
what each parameter means but never show a complete, valid query string, so the agent's attempts
routinely draw an HTTP 400 (query syntax rejected) instead of returning data — even though
authentication and connectivity are fine.

**Why this priority**: Equally direct real-account impact as Story 1, affecting every investigation
against a connected Coralogix source, observed live in the same verification session.

**Independent Test**: Connect an org to Coralogix, run an investigation that queries Coralogix logs,
and confirm the agent's opening capability list includes a complete, known-good example query string
it can copy/adapt — and that a first-attempt query using that example returns data rather than a 400.

**Acceptance Scenarios**:

1. **Given** an org with a connected Coralogix source, **When** the diagnosis agent's opening prompt
   is rendered, **Then** the Coralogix `query` capability's description includes a complete, minimal,
   known-valid DataPrime query string (not just per-field hints).
2. **Given** that example query is sent to a real Coralogix account as-is, **When** the query runs,
   **Then** it returns a successful (2xx) response with log data, not a 400.

---

### Edge Cases

- An org's AWS connection endpoint is empty/unset in a context where the sandbox-detection signal
  isn't available at all (e.g. a not-yet-migrated code path) — must fail safe by *not* exposing the
  canonical demo handles, never by guessing they're safe to expose.
- An org genuinely owns AWS resources that coincidentally share a canonical demo key's exact
  logical name — out of scope; the gating is based on which *connection* is in use (real vs. seeded
  sandbox), not on resource-name collision avoidance.
- A real Coralogix account's log data doesn't happen to match the example query's implicit
  assumptions (e.g. an empty `logs` source) — the example must still be syntactically valid and return
  a 2xx (even an empty result set), which is what unblocks the agent; it is not expected to always
  return non-empty data.
- An org holds *both* the seeded LocalStack sandbox connection and a real AWS connection at the same
  time (the platform does not prevent this) — the determination is made per-connection (which one a
  given read actually targets), never per-organization, so the real connection is never treated as
  sandbox-safe just because a sandbox connection also exists.
- Every place identified as reaching sandbox-shaped canonical keys — diagnosis-agent opening scope,
  claim verification, the dashboard widget data proxy, the incident canvas's live-metrics polling
  endpoint, and the incident timeline watcher's deploy-change correlation — must all be covered;
  fixing only a subset would leave the rest silently exposing sandbox data (or issuing calls doomed
  to fail) against real accounts. The diagnosis agent's own tool-call path and its chat-reaction
  re-verification path are already protected by an existing, unrelated scope guard and need no change
  here — verified, not assumed, during planning.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST be able to determine, from an AWS connection's own already-validated,
  non-secret configuration, whether that connection is the platform-seeded LocalStack starter sandbox
  or a real customer AWS account.
- **FR-002**: The diagnosis agent's opening investigation scope MUST NOT include any of the demo
  scenario's canonical resource handles when the org's AWS connection is a real customer account.
- **FR-003**: When the org's AWS connection is the seeded LocalStack starter sandbox, the demo
  scenario's canonical resource handles MUST continue to resolve exactly as they do today — this
  feature MUST NOT change sandbox/demo-scenario behavior.
- **FR-004**: The claim-verification read path MUST NOT resolve a model-supplied resource key against
  the demo scenario's canonical handles when the org's AWS connection is a real customer account.
- **FR-005**: The dashboard `add_widget` live-data proxy MUST NOT resolve a resource key against the
  demo scenario's canonical handles when the org's AWS connection is a real customer account.
- **FR-005a**: The incident canvas's live-metrics polling endpoint MUST NOT issue reads against the
  demo scenario's canonical handles when the org's AWS connection is a real customer account — it
  MUST return an empty/not-available result instead of a doomed provider call repeated on every poll.
- **FR-005b**: The incident timeline watcher's deploy-change correlation MUST NOT scan the demo
  scenario's canonical log group when the org's AWS connection is a real customer account — its
  metric-threshold monitoring (already parameterized by the incident's own real entity) is unaffected.
- **FR-006**: The system prompt / tool guidance available to the diagnosis agent MUST direct it to
  attempt log-group (or equivalent) discovery after a read against a named resource comes back
  not-found, rather than repeating the identical read.
- **FR-007**: The Coralogix plugin's `query` capability description, as rendered into the diagnosis
  agent's opening prompt, MUST include a complete, minimal, known-valid DataPrime query example
  string in addition to the existing per-parameter hints.
- **FR-008**: The example query added under FR-007 MUST be verified against a real Coralogix account
  to return a successful response (not a 400), not merely plausible-looking.
- **FR-009**: None of the above changes MUST alter behavior for the seeded LocalStack starter sandbox
  connection or the built-in demo scenario (022) — every existing sandbox/demo path continues to work
  unchanged.
- **FR-010**: The sandbox/real-account determination MUST NOT be based on, or require reading, any
  secret credential value — it relies solely on already-non-secret connection configuration.

### Key Entities

- **AWS Connection**: An org's configured AWS credential/connection, already carrying a
  non-secret `endpoint` field that is empty/absent for a real AWS account and set to the LocalStack
  sandbox address for the platform-seeded starter connection. This feature reads that existing signal;
  it does not add new connection state.
- **Canonical Resource Handle**: One of a small, fixed set of resource keys (e.g. a specific
  CloudFront distribution's error-rate metric or log group) that only resolve meaningfully against the
  built-in demo scenario's seeded LocalStack data.
- **Coralogix Query Capability**: The descriptor the diagnosis agent reads to learn how to query
  Coralogix logs, rendered verbatim into its opening prompt.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a live investigation against a real (non-sandbox) AWS-connected org, zero tool calls
  target one of the demo scenario's canonical resource handles.
- **SC-002**: In a live investigation against a real (non-sandbox) AWS-connected org where a named
  resource read comes back not-found, the agent's next relevant action is a discovery call rather than
  an identical repeat of the failed read.
- **SC-003**: In a live investigation against a real Coralogix-connected org, the agent's first
  Coralogix query attempt returns a successful response rather than an HTTP 400.
- **SC-004**: The built-in demo scenario (022), run against the seeded LocalStack starter sandbox,
  completes with identical behavior before and after this change (zero regression).
- **SC-005**: A real (non-sandbox) AWS-connected org viewing an incident's canvas produces zero
  CloudWatch calls against the demo scenario's canonical handles over the life of the view (covers
  the live-metrics polling endpoint and the timeline watcher, not just the diagnosis agent itself).

## Assumptions

- The AWS connection's existing `endpoint` field (empty/absent = real AWS; set = LocalStack sandbox)
  is a sufficient and reliable signal for this feature's purposes — the alternative, unconsumed
  `provenance: 'starter-sandbox'` marker on the connection record was considered but the issue itself
  points at "its provenance marker *or* endpoint" as either being usable, and `endpoint` is already
  read by validated connection configuration on every call site that would need it, whereas
  `provenance` would need new plumbing into paths (claim verification, dashboard proxy) that don't
  currently see it.
- "Real customer AWS account" and "seeded LocalStack starter sandbox" are the only two cases this
  feature needs to distinguish; a customer manually running their own LocalStack for testing is out of
  scope and is treated as a real account (no `endpoint` override → no sandbox behavior), consistent
  with how the platform already treats `endpoint` elsewhere.
- The consumers identified in the source issue's investigation plus those found during planning
  (diagnosis-agent opening scope — already protected by an existing guard, verified not assumed;
  claim verification; the dashboard widget data proxy; the incident canvas's live-metrics polling
  endpoint; the incident timeline watcher's deploy-change correlation) are the complete set of places
  that reach the sandbox-shaped canonical handles; if another is found during implementation, it is
  in scope too.
- Adding one example query string to the Coralogix `query` OperationDescriptor is sufficient to fix
  the reported 400s; broader Coralogix DataPrime documentation/tutorial work is out of scope.
- No new user-facing UI, settings, or configuration is introduced — this is an internal investigation-
  quality fix; there's nothing for an end user to opt into or configure.
