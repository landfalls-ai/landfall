# Tasks: Real Integrations (018)
## 018a — framework (this increment)
- [x] T001 Scaffold libs/integrations (jest lib) + @landfall/integrations path
- [x] T002 types.ts — Capability, ConfigField (incl. 'secret'), IntegrationConfigSchema, HealthResult, IntegrationAdapter port, IntegrationDescriptor
- [x] T003 registry.ts — register/get/list/describe (NO secret leakage) + runHealthCheck (verify + error handling)
- [x] T004 validate.ts — validate provided config against a schema (required present; unknown ignored); split secret vs non-secret
- [x] T005 mock-adapter.ts — MockIntegrationAdapter (test template, no real API) + barrel
- [x] T006 test/integrations.spec.ts — registry/describe (no secrets), validation, health-check ok+fail
## 018b — Integrations page + wizard + health-check endpoints (next)
- [x] T007 core-api IntegrationsModule: GET providers (safe descriptors) + POST health-check → connected/failed (booted integration GREEN). Config persistence via vault = next increment.
- [x] T008 web Integrations page + schema-driven wizard + Test-connection (health-check) → connected/failed. Persistence (save→vault) still pending.
## 018c+ — provider adapters in waves (each with a per-provider API research note first)
- [x] T009a Slack + PagerDuty adapters (real verify: auth.test / abilities; research-noted; unit-tested)
- [x] T009b/T010 Opsgenie + Teams + Telegram adapters (research-noted, real verify, unit-tested)
- [x] T011a Datadog telemetry adapter (research-noted, verify /api/v1/validate, unit-tested) — 018e
- [x] T011b Coralogix adapter (research-noted, verify GET /actions/actions/v2 Bearer, region select, unit-tested) — 018g PR #73
- [x] T011c Azure (Entra ID) adapter (research-noted, OAuth2 client-credentials token→ARM subscriptions probe, unit-tested) — 018h PR #74
- [x] T011d Google Cloud adapter (research-noted, RFC 7523 SA JWT-bearer sign→token→CRM projects probe, unit-tested) — 018i PR #75 (pending merge on GitHub outage)
- [x] T012 config persistence: ConfigStore port + InMemoryConfigStore, configure→validate→partition secrets→store (secret VALUES never returned), web Save + Configured badge, booted integration test (no secret leak) — 018f PR #72
## 018 close-out
- Provider set complete: mock + Slack + PagerDuty + Opsgenie + Teams + Telegram + Datadog + Coralogix + Azure + GCP (10).
- [ ] T013 (FOLLOW-UP, not blocking 018) durable VAULT-backed ConfigStore — secrets to External Secrets/Vault (feature 010 path), never a plaintext DB column. InMemoryConfigStore is dev/test only; a restart loses config. Tracked in specs/NEXT-SPEC.md.
- Integrations surface embeds as the Integrations tab of 019 org-dashboard-ux.
