# Contract: Trigger-ingest routing (US2)

`apps/trigger-ingest` mounts EXACTLY the public, unauthenticated-until-guard webhook surface. Provider-facing request/response contracts are unchanged (FR-005/FR-006): same paths, same guards, same status codes, same body caps.

Routed to trigger-ingest (Caddy, exact-path handles, cutover per environment):

| Path | Provider | Guard/cap source |
|------|----------|------------------|
| POST /triggers/pagerduty | PagerDuty | pagerduty-body-limit (512kb) + existing guard |
| POST /triggers/opsgenie | Opsgenie | opsgenie-body-limit + guard (Prisma secret-hash lookup) |
| POST /triggers/github | GitHub App | github-body-limit + signature guard |
| POST /triggers/alertmanager | Alertmanager | alertmanager-body-limit + guard |
| POST /triggers/aws-sns | selfmon SNS | SELFMON_* fail-closed pins |
| POST /triggers/multi/* public paths | Coralogix/Sentry/etc. | multi-source controller's ingest-token guard |

Stays on core-api (authenticated admin surface): every `/o/:slug/triggers/*` route (secret issuance, config).

Service properties:
- Depends on Postgres + NATS only; never calls core-api. Health: `/health/live`, `/health/ready` (Postgres+NATS).
- Same body-parser registration order as core-api `main.ts` (narrow parsers before permissive), same throttler posture.
- Both deployments (core-api and trigger-ingest) keep the code mounted during rollout; Caddy decides who serves. Rollback = revert the Caddy route (config-only).
