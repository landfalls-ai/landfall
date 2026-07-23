# Feature Specification: Real Integrations

**Branch**: `018-real-integrations` | **Created**: 2026-07-23 | **Status**: Complete (framework + 10 providers + config persistence; durable vault-backed store is a tracked follow-up). NOTE: closed in state.completed only AFTER 018i GCP PR #75 merges to main.
**Input**: See BRIEF.md. Connect REAL third-party integrations (PagerDuty/Opsgenie/Slack/Teams/Telegram/
Datadog/Coralogix/Google Cloud/Azure + extensible), each configured by a user via a wizard, with a
post-configure health check + UI approve/deny. Real APIs; mocks are test-only.

## User Scenarios
### US1 — One framework for all providers (P1, this increment 018a)
Every provider is an adapter with a capability set, a config schema (drives the wizard), and a verify()
health check, behind one registry. **Acceptance**: a pure Integration port + registry + health-check
engine; listing descriptors NEVER leaks secret values; config validation rejects missing required fields.
### US2 — Integrations page + config wizard (P2, 018b)
An Integrations page lists providers by capability with status; a schema-driven wizard configures each
(secrets to the vault path).
### US3 — Health check + approve/deny (P2, 018b)
On save, verify() runs against the real API → UI shows connected ✓ (approve) / failed ✗ (deny, reason).
### US4 — Provider adapters in waves (P3, 018c+)
PagerDuty/Opsgenie, Slack/Teams/Telegram, Datadog/Coralogix/GCP/Azure — each with a per-provider API
research note before implementation.

## Requirements
- FR-001: an `IntegrationAdapter` port {id, name, capabilities, configSchema, verify()} + a registry
  (register/list/describe/runHealthCheck). Descriptors expose NO secrets.
- FR-002: config-schema types drive wizard rendering (field kind incl. `secret`); config validation.
- FR-003: a health-check engine that runs verify() and returns a typed HealthResult (connected/failed).
- FR-004 (later): Integrations page + wizards; secrets via the vault path; per-provider adapters +
  research notes.
- Guardrail: the autopilot builds the framework/adapters/UI; its gate uses CONTRACT TESTS + fixtures.
  Real credentials are USER-entered in the wizard at runtime; the health check calls the real API THEN.
  The autopilot NEVER enters real creds, performs OAuth, or calls real external APIs.

## Success Criteria
- SC-001 (018a): registry register/list/describe + config validation + health-check engine unit-tested;
  0 secret leakage in descriptors.
- SC-002 (018b): a provider configured via the wizard runs a real health check with approve/deny.
- SC-003: 0 real credentials used by the autopilot; real APIs only via user config.

## Assumptions
- Reuses/absorbs 002 read plugins, 009 comms, 011 paging, 007 AWS behind one registry + UI. Secrets via
  the External Secrets / vault path (feature 010). This increment (018a) is the pure framework only.
