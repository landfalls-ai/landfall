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
- [x] T011a Datadog telemetry adapter (research-noted, verify /api/v1/validate, unit-tested)
- [ ] T011b Coralogix + Google Cloud + Azure (DEFERRED — dedicated research; Coralogix regional API, GCP/Azure OAuth)
- [ ] T012 config persistence (configure→save, secrets to vault) + web Integrations page & wizard
