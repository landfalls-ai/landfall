# Feature Specification: Local Egress Mocks

**Branch**: `016-local-egress-mocks` | **Created**: 2026-07-23 | **Status**: In progress
**Input**: Give the simulated egress paths (comms 009, paging 011) a real LOCAL mock so their
approval-gated send runs end-to-end with demo creds — the non-AWS counterpart to LocalStack. Mocks are
test/dev doubles only; real providers are feature 018.

## User Scenarios
### US1 — Comms egress to a local mock (P1)
When a mock webhook URL is configured, an APPROVED comms message is really POSTed to that local endpoint
(Slack/Teams/PagerDuty-shaped), still behind the human approval gate. **Acceptance**: MockHttpCommsAdapter
posts to `COMMS_WEBHOOK_URL`; a booted integration test asserts the mock RECEIVED the approved message.
### US2 — Paging via the same mock (P2)
Paging (011) reuses the comms egress → the same local mock receives page messages (approval-gated).

## Requirements
- FR-001: a `MockHttpCommsAdapter` that POSTs `{channel, text, incidentId}` to a configured webhook;
  registered ahead of the SimulationCommsAdapter when `COMMS_WEBHOOK_URL` is set (else simulation only).
- FR-002: send stays HUMAN-APPROVAL-gated; `COMMS_WEBHOOK_URL` is dev/test config; NEVER a real provider
  credential (that is feature 018, wizard + health check).
- FR-003: a booted-stack integration test asserts the approved send reaches a LOCAL mock receiver.

## Success Criteria
- SC-001: with a mock URL set, an approved message is received by the mock (asserted end-to-end).
- SC-002: send without approval is still rejected; no message reaches the mock.
- SC-003: 0 real provider credentials used; the mock is local only.

## Assumptions
- Reuses feature-009's CommsAdapter port. The integration test uses an in-process HTTP mock receiver
  (no new container needed); a compose mock service can be added later for manual dev.
- Paging (011) egress already routes through comms; covering comms covers paging.
