# Next spec (seed for /speckit-specify) — 016 local-egress-mocks

Give the SIMULATED egress paths (comms 009, paging 011) a real local mock server so their
approval-gated send runs end-to-end with demo creds — the non-AWS counterpart to what LocalStack did for
AWS remediation. Mocks are TEST/DEV doubles only; real integrations are 018.

Must include:
- Local mock servers for **Slack** + **Microsoft Teams** (incoming-webhook shaped) and **PagerDuty/
  Opsgenie** (events API shaped), following the repo's `mock-datadog` / `stripe-mock` compose pattern
  (add to `deploy/docker/docker-compose.yml`), each recording received messages for assertions.
- A **CommsAdapter that posts to the local mock** (real HTTP to the mock endpoint) selectable via config
  when a mock URL is set, ahead of the SimulationCommsAdapter — still approval-gated; demo creds only.
- A booted-stack integration test: draft → approve → send → assert the mock RECEIVED the message.
- Guardrails: still human-approval-gated; the mock URL is dev/test config; NEVER real Slack/Teams/
  PagerDuty credentials (those are feature 018 with the wizard + health check).

Pattern: reuse feature-009's CommsAdapter port; add a MockHttpCommsAdapter + compose mock services +
an integration test that asserts receipt. specs/016/{spec,tasks}.md first.
