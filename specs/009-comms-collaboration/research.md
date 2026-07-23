# Research: Comms Collaboration (009)

## D1 — Reuse the 007 gate shape for egress
**Decision**: An outbound message is drafted, then requires a human approval bound to its version, then
sends at-most-once — the same state-machine/guard shape as 007's remediation gate. **Rationale**: one
proven pattern for "anything that leaves the system"; testable. **Rejected**: a bespoke comms gate.

## D2 — Dry-run/simulation adapter only
**Decision**: A `CommsAdapter` port with a `SimulationCommsAdapter` (labels `simulated:true`, no real
post) as the only registered adapter. Real Slack/Teams adapters plug in behind explicit human creds
later. **Rationale**: II + V + the autopilot guardrail (no autonomous external egress). **Rejected**:
wiring a real Slack webhook now (external-creds/irreversible — the loop must not).

## D3 — Drafts are projections; content is structured
**Decision**: `buildStatusUpdate(incidentState)` + `buildMilestoneMessage(event)` produce structured
draft text deterministically from the incident state/timeline. **Rationale**: deterministic gate; an LLM
polish pass can layer on later. **Rejected**: model-generated prose in the gate.

## D4 — Inbound is read-only context
**Decision**: An inbound reply is appended as `comms.inbound` (read-only, attributed); it triggers
nothing. **Rationale**: closes the loop without creating an action path from untrusted external input.
**Rejected**: letting inbound messages invoke commands.
