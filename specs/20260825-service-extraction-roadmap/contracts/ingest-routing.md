# Contract: Trigger-ingest routing (US2)

*Corrected after senior design review (design-review.md F4: three of six original rows were wrong).*

`apps/trigger-ingest` mounts EXACTLY the public, unauthenticated-until-guard webhook surface. Provider-facing request/response contracts are unchanged (FR-005/FR-006): same paths, same guards, same status codes, same body caps.

Routed to trigger-ingest (Caddy handles, cutover per environment):

| Caddy match | Real controller path | Provider(s) | Guard/cap source |
|-------------|----------------------|-------------|------------------|
| `/triggers/pagerduty/*` | `POST /triggers/pagerduty/:slug` (`pagerduty.controller.ts:49`) | PagerDuty | pagerduty-body-limit (512kb) + guard |
| `/triggers/opsgenie*` | `POST /triggers/opsgenie` | Opsgenie | opsgenie-body-limit + guard (Prisma secret-hash lookup) |
| `/triggers/github*` | `POST /triggers/github` | GitHub App | github-body-limit + signature guard |
| `/triggers/alertmanager*` | `POST /triggers/alertmanager` | Alertmanager | alertmanager-body-limit + guard |
| `/triggers/aws-sns*` | `POST /triggers/aws-sns` | selfmon SNS | SELFMON_* fail-closed pins |
| exact `/triggers` | `POST /triggers` (`triggers.controller.ts:34-38`) | Datadog, CloudWatch, Coralogix, Sentry, generic (`normalize.ts:47-64`) | `IngestTokenGuard` |

The exact `/triggers` row is the burst-heavy generic surface this story chiefly exists for; the review caught its omission.

Stays on core-api (authenticated, session-guarded): every `/o/:slug/triggers/*` route, INCLUDING the multi-source normalize endpoint (`@Controller('o/:slug/triggers/:source')` + `@Post('normalize')`, member-scoped) — it is not a public webhook, contrary to this contract's first draft.

Service properties:
- Depends on Postgres + NATS + **Redis** (realtime emitter: incidents it opens must reach war rooms live — bound at bootstrap per the `cxi-grpc-server` precedent, design-review F5). Health: `/health/live`, `/health/ready` gating all three.
- Same body-parser registration order as core-api `main.ts` (narrow parsers before permissive), same throttler posture.
- Both deployments keep the code mounted during rollout; Caddy decides who serves. Rollback = revert the Caddy routes (config-only).
