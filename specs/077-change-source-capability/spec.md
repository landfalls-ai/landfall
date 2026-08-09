# Feature Specification: A change-source port and a `change` capability

**Feature Branch**: `077-change-source-capability`
**Created**: 2026-08-09
**Status**: Draft
**Input**: GitHub issue landfalls-ai/landfall#285 (epic #284) — "A change-source port and a `change` capability — stop hardcoding one simulator log group"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An organization sees whether it has a change source connected (Priority: P1)

An administrator opens the integrations page for their organization. Today, nothing on that page can tell them whether Landfall can see their deploys, flag flips, or config changes — because there is no such thing as a "change" integration to connect in the first place. They need to be able to see, honestly, whether a change source is connected, and if not, be told so plainly rather than have the product stay silent about a capability that doesn't yet exist for them.

**Why this priority**: This is the seam every other story in the epic depends on. Without a `change` capability in the vocabulary, no adapter — the simulator included — can declare itself a change source, and the configuration surface has nothing to list. It is also independently valuable: it turns a class of silent wrong answers into an honest one, which is the whole point of the story even if no real-world adapter (GitHub, LaunchDarkly, …) ever gets built on top of it.

**Independent Test**: Query the integrations listing filtered to the `change` capability for an organization with nothing configured, and for an organization with the simulator (or a stub adapter) registered as a change source — the two responses must differ, and the "nothing configured" case must say so explicitly rather than return an empty list indistinguishable from "no changes happened."

**Acceptance Scenarios**:

1. **Given** an organization with no change source configured, **When** the integrations surface is queried for the `change` capability, **Then** it reports that no change source is connected — not an empty list that could also mean "connected, nothing to show."
2. **Given** an organization with a change source configured (including the simulator, once it is registered as an ordinary source rather than a special case), **When** the same surface is queried, **Then** the configured source appears.

---

### User Story 2 - A responder investigating an incident gets a truthful answer about correlated changes (Priority: P1)

A responder or the diagnosis agent asks whether a deploy (or other change) correlates with an incident's time window. Today the answer always routes through one hardcoded CloudWatch log group that only the simulator ever writes to, and only for one entity kind (`cloudfront_distribution`); for every other organization and every other entity, the honest answer ("we have never been able to see your deploys") is indistinguishable from "nothing changed." They need the answer to come from whatever change source their organization actually connected, and to be told plainly when no such source exists or the read failed, rather than be handed a confident-looking "no correlated change found" that really means neither.

**Why this priority**: This is the actual defect the epic exists to fix — a wrong answer that looks right is worse than a visible gap, and it is the direct cause of every downstream story (GitHub, LaunchDarkly, the generic webhook) being unreachable today, since none of them has anywhere to plug in.

**Independent Test**: Run the incident watcher's change evaluation against an entity kind other than `cloudfront_distribution` and against a configured source other than the hardcoded CloudWatch log group; confirm the result is driven by configuration, not by a literal at the call site, and that a degraded read is distinguishable from a clean window.

**Acceptance Scenarios**:

1. **Given** an incident on an entity kind other than `cloudfront_distribution` whose organization has a change source configured, **When** the watcher evaluates change correlation for that incident's window, **Then** it reads through the configured source rather than returning an empty result by construction of the entity-kind gate.
2. **Given** an organization with no change source connected, **When** the watcher (or the agent's discovery port) evaluates change correlation, **Then** the result is a distinct "no change source connected" outcome, and no `change.detected` timeline event is appended.
3. **Given** a configured change source whose read degrades (times out, errors, or is otherwise unavailable), **When** correlation is evaluated, **Then** the caller can distinguish this from "read succeeded, no change found," and no `change.detected` event is appended either way.
4. **Given** the canonical CloudFront 5xx demo/eval scenario, **When** it runs end to end with the simulator registered as an ordinary change source, **Then** it still passes unchanged — the correlation path is exercised for real, not merely the harness's own self-consistency.

---

### User Story 3 - The next change-source adapter has an interface to implement, not a log-group shape to reverse-engineer (Priority: P2)

A future contributor (human or agent) building the GitHub, LaunchDarkly, or generic-webhook change source (the epic's remaining stories) needs a stable, provider-agnostic port to implement against — "changes affecting this entity in this window" — rather than needing to shoehorn a fundamentally different provider (a GitHub deployment, a LaunchDarkly flag flip) into a CloudWatch-log-group-shaped interface that assumes substring matching over log lines.

**Why this priority**: This is what makes the seam actually reusable rather than a one-off unblock. It is P2 relative to Stories 1-2 because the port's *shape* is what those stories' correctness depends on, but its *value* is realized only once a second adapter is built on top of it — which is explicitly out of this story's scope.

**Independent Test**: Confirm the change-source port's contract does not name CloudWatch, log groups, or substring matching anywhere in its interface — only "raw provider payload for changes affecting this entity in this window" — and that the existing CloudWatch-log-group implementation satisfies that contract as one implementation among possible others, not as the interface itself.

**Acceptance Scenarios**:

1. **Given** the change-source port's contract, **When** a reviewer inspects it, **Then** it describes an entity + time window in, raw provider payload out, with no CloudWatch- or log-group-specific vocabulary in the interface itself.
2. **Given** the existing CloudWatch log-group scan, **When** it is reimplemented against the new port, **Then** its behavior for the canonical CloudFront scenario is unchanged.

---

### Edge Cases

- An organization has a change source configured, but the credential has since been revoked or the connection is otherwise broken at read time — this must present as "cannot see changes" (the degraded-read outcome from Story 2), never silently as "no change found."
- An organization has more than one configured integration that could serve as a change source with no way to disambiguate which one is authoritative for a given incident — this must fail closed (an explicit ambiguous/refusal outcome), mirroring how the existing per-tenant credential resolver already handles ambiguity for telemetry sources, never a silent pick of one.
- The simulator, once registered as an ordinary change source, must not receive any special-cased code path that a real adapter could not also satisfy — otherwise the canonical eval keeps testing the harness rather than the real correlation path.
- A change source is configured but the requested time window returns genuinely zero changes — this remains "no change found" (not "cannot see changes"), and must stay visibly distinct from the not-connected and degraded-read outcomes covered above.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST include `change` in its capability vocabulary for integration adapters, alongside the existing `paging` / `chat` / `telemetry` / `cloud` / `oncall-read` capabilities.
- **FR-002**: The system MUST allow an adapter to declare the `change` capability, and MUST surface any adapter that does so when the integrations listing is queried for that capability.
- **FR-003**: The system MUST expose a change-source read contract describing "changes affecting a given entity within a given time window," returning the provider's own raw payload — the contract itself MUST NOT be shaped around CloudWatch log groups or substring matching.
- **FR-004**: The system MUST NOT resolve a change source from a hardcoded string literal (log group name, provider id, or otherwise) anywhere in the incident watcher, the live dashboard resource resolver, or the diagnosis agent's live-data port.
- **FR-005**: The system MUST support change correlation for at least one entity kind other than `cloudfront_distribution`, with the set of supported entity kinds derived from configuration/registration rather than restated as a fixed literal at each call site.
- **FR-006**: The system MUST resolve which provider answers a change-correlation read from the organization's configured change source, not from a literal named at the call site.
- **FR-007**: When an organization has no change source connected, the system MUST report an explicit "not connected" state at both the integrations configuration surface and the diagnosis agent's discovery port — distinct in shape from an empty/no-changes-found result.
- **FR-008**: When a change-source read degrades (error, timeout, or other failure to complete), the system MUST make that outcome distinguishable by the caller from a clean read that found no changes, and MUST append no `change.detected` timeline event in either case.
- **FR-009**: The system MUST preserve the existing `changeType: 'deploy' | 'config' | 'infra'` vocabulary and the existing `change.detected` timeline event shape unchanged — this story introduces no new timeline event type and no migration.
- **FR-010**: The system MUST register the simulator's existing deploy log group as an ordinary, non-special-cased change source, such that the canonical CloudFront 5xx demo/eval scenario continues to pass end to end through the same correlation path a real adapter would use.
- **FR-011**: The system MUST NOT contain the literal string `/landfall/deployments/` anywhere outside the simulation library — every production code path that reads a change source must do so through the new port/configuration, not through that (or any other) hardcoded log-group literal.
- **FR-012**: Per-tenant credential resolution for a change source MUST reuse the existing per-tenant resolver's caching and fail-closed ambiguity handling (not-configured / ambiguous / named-connection-missing) rather than introducing a separate resolution mechanism.
- **FR-013**: The system MUST leave the "two vocabularies meet in exactly one map" property (the existing source→integration mapping used by telemetry resolution) true after this change — either by deliberately extending that single map to also cover change sources, or by introducing a second, equally singular map for change sources — and MUST NOT leave both a telemetry-source map and an unrelated change-source map that quietly duplicate the same information in two places.

### Key Entities

- **Change source**: A configured, per-organization provider capable of answering "what changed for this entity in this window" — declares the `change` capability, resolved the same way any other tenant-scoped integration is resolved (credentials, caching, fail-closed ambiguity).
- **Change-source read outcome**: One of three distinguishable states a caller (watcher, agent discovery port, configuration surface) can observe — *not connected* (no change source configured), *degraded* (a source is configured but the read failed/timed out), or *answered* (the source responded, with zero or more raw changes in the window). These three MUST remain distinguishable from one another everywhere this outcome is consumed.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: No code path anywhere in the product resolves a change source from a hardcoded string literal; a structural check confirms the deploy log-group literal appears nowhere outside the simulation library.
- **SC-002**: Change correlation is reachable for at least one entity kind other than `cloudfront_distribution`, and through at least one provider path other than the hardcoded CloudWatch call — both verified by a test that derives the supported set from configuration rather than restating it.
- **SC-003**: An organization with no change source connected receives an explicit, distinct "not connected" signal wherever change correlation is surfaced (configuration UI and agent discovery) — never a result that reads the same as "no changes happened."
- **SC-004**: The canonical CloudFront 5xx scenario and its associated evaluation pass unchanged, with the simulator participating as an ordinary registered change source rather than through special-cased code.
- **SC-005**: Zero new timeline event types and zero database migrations are introduced by this change.

## Assumptions

- "Adapter" and "integration" retain their existing meaning from the current integration framework (`IntegrationAdapter`, capability-tagged, config-schema-driven, `verify()`-checked) — this story extends that framework's vocabulary rather than introducing a parallel one.
- No real-world change-source adapter (GitHub, LaunchDarkly, the generic webhook) is built in this story; those are separate, already-identified follow-up stories in the same epic. This story's job is the seam (capability + port + de-hardcoding + the simulator's registration), not a second data source.
- "Raw provider payload" follows the existing raw-passthrough convention already used elsewhere in the integration framework — no cross-provider normalization is introduced here.
- The existing entity-kind gate that currently limits change evaluation to `cloudfront_distribution` is replaced by a configuration-/registration-driven mechanism, not simply widened to a second hardcoded literal.
- Where this spec says "the caller can distinguish" an outcome, it means the distinction is observable in the data the caller receives (a structured result, not merely a log line) — matching the existing "no false positives, but make unavailability legible" posture named in the issue.
