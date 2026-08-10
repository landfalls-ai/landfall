# Quickstart: Report the egress posture of every registered provider

## What changed

`IntegrationsService.getEgressStatus(slug)` now returns a `providers: ProviderEgressEntry[]`
array alongside the existing `slackConfigured` / `pagerDutyConfigured` / `realEgressEnabled`
fields. Every registered adapter appears — derived from `IntegrationRegistry.describe()`, the
same call `listProviders()` already makes — with no hardcoded provider list anywhere in the new
code.

## Manual verification (against a local `dev:up` stack)

1. `pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api`
2. Sign in as an org admin, note the org slug.
3. `curl -H "Cookie: <session>" http://localhost:<port>/o/<slug>/oncall/egress` with nothing
   configured — expect every registered provider present, all `configured: false`, with
   `egressCapable` true for chat/paging providers (`mock`, `slack`, `pagerduty`, `opsgenie`,
   `telegram`, `teams`) and false for telemetry/cloud providers (`datadog`, `coralogix`, `azure`,
   `gcp`, `aws`).
4. Configure a Teams connection only (via the existing Integrations wizard — no Slack, no
   PagerDuty). Re-read the egress posture:
   - `slackConfigured: false`, `pagerDutyConfigured: false` (unchanged, correctly still false —
     this org has neither).
   - The `providers` array's `teams` entry now reads `configured: true, egressCapable: true` —
     the case the old two-boolean shape could not express at all.
5. Configure Datadog (a telemetry-only provider). Confirm its entry reads
   `configured: true, egressCapable: false` — visibly different from an unconfigured
   egress-capable provider like `slack` (`configured: false, egressCapable: true`), proving the
   "not applicable" vs. "not configured" distinction (SC-006).
6. Stop the LocalStack/secrets-backend container (or otherwise force a secrets-backend failure)
   and re-read the egress posture — expect the same full `200` response with all providers
   present (SC-004); this call never touches the secrets backend.
7. Configure a provider with a known secret value (e.g. a Slack bot token), read the posture, and
   grep the raw response body for that value — expect zero matches (SC-003).

## Automated verification

- `apps/core-api/test/integration/oncall-egress-mode.integration-spec.ts` — existing assertions on
  `slackConfigured`/`pagerDutyConfigured`/`realEgressEnabled` pass unmodified; new assertions
  cover: full-registry presence with nothing configured, a Teams-only tenant, the telemetry
  "not applicable" distinction, tenant isolation of the new `providers` array (org B never sees
  org A's providers), a forced secrets-backend failure still returning `200`, and a
  known-secret-value never appearing in the serialized body.
- A unit test constructs an `IntegrationRegistry` with an extra test adapter and asserts the
  derived `providers` array grows by one entry with **zero** change to `EgressStatus`'s TypeScript
  definition (SC-002 — proves the "no shape edit" property structurally, not just by inspection).

## Rollback

Purely additive change with no flag, no migration, no new dependency — reverting the commit fully
reverts behavior. No data was written by this feature (read-only surface), so there is nothing to
undo beyond the code itself.
