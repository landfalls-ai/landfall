# Roadmap seed — 018 real-integrations

**Connect Landfall to REAL third-party integrations** (not mock data — mocks are for tests only), each
configured by a user through a guided wizard, with a **health check + UI approve/deny** after setup.

## Providers (initial set; framework must be extensible to "all other relevant")
- **Paging / on-call:** PagerDuty, Opsgenie
- **Chat / comms:** Slack, Microsoft Teams, Telegram
- **Observability / telemetry (read):** Datadog, Coralogix, Google Cloud (Monitoring + Logging), Azure Monitor
- **Cloud (read; remediation later):** Google Cloud, Azure (AWS already via feature 002/007)
- Extensible: Grafana, Prometheus, GitHub, Jira, etc. via the same adapter contract.

## Hard requirement — API investigation BEFORE implementation (Phase 0 per provider)
For EACH provider, produce a short research note (in `research.md`) before coding it: auth model
(OAuth2 / API key / bot token / webhook signing), the exact endpoints used, the **verify/health-check
endpoint** (a cheap authenticated call that proves the connection), rate limits, and read-vs-write
capability. Use current official docs (via context7 / web) — do not guess API shapes.

## Integrations UI (the config surface)
- An **Integrations page** listing available providers grouped by capability, each showing status
  (not-configured / connected ✓ / error).
- A **configuration wizard per provider** driven by the provider adapter's declared config schema
  (fields, secret vs. non-secret, OAuth "Connect" button where applicable, help text + doc links).
- Credentials are stored via the existing secret path (External Secrets / Vault; never in plaintext,
  never in the ConfigMap; encrypted at rest, tenant-scoped).

## Health check + approve/deny (the acceptance moment)
- On save, run the provider's **verify()** against the REAL API with the user's creds → the UI shows an
  explicit **connected ✓ (approve)** or **failed ✗ (deny, with the reason)** result.
- A configured integration can be re-tested any time; a failing integration is flagged, not silently used.

## Adapter contract (framework)
`interface Integration { id; capability[]; configSchema; verify(creds,ctx): Promise<HealthResult>;
 + capability methods (e.g. page(), postMessage(), queryMetrics()) }`. Reuses/absorbs the existing
read plugins (002), comms egress (009), paging (011), and AWS (007) behind one registry + UI.

## Guardrails (critical — for the autopilot)
- **Real API calls happen ONLY with user-supplied credentials entered in the wizard at runtime.** The
  autopilot MUST NOT enter real credentials, perform OAuth, or call real external APIs on its own. Its
  merge gate uses **provider contract tests + recorded fixtures/mocks** (mocks are test-only).
- All egress stays approval-gated (comms/paging) + audited + tenant-scoped; reads stay RAW +
  credential-proxied (never normalized). Secrets via the vault path only. Constitution I/II/IV/V.
- This feature is large → likely split into: framework + Integrations UI + health-check engine (018a),
  then provider adapters in waves (018b paging+chat, 018c telemetry/cloud). The loop should decompose it.

Note: 016 (local-egress-mocks) provides the TEST doubles; 018 provides the REAL integrations + UI. They
are complementary.
