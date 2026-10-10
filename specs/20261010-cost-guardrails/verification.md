# Verification

Written 2026-10-10. Nothing here was run against AWS, and nothing was applied, merged or deployed.

## Research claims re-checked against the live source

| Earlier claim | Result |
| --- | --- |
| No usage table exists | Confirmed. No ledger, no token recording anywhere. |
| Strands exposes token usage | Confirmed in the installed SDK (1.10.0): `AgentResult.metrics.accumulatedUsage` and `agent.metrics`. Proven by a test that reads 300 in and 30 out over three scripted calls. A real Bedrock response's usage was not observed. |
| Widget codegen is a model call | Wrong. `codegen.mjs` is deterministic. The model's choice of widget is part of the diagnosis or chat run, so its tokens are already counted. |
| Prod budget action approval | `envs/dev` was already MANUAL. `envs/prod` set nothing, so it fell back to AUTOMATIC. Fixed. `envs/prod` is documented as written but unapplied. |
| Throttler config | Global 300 per minute per IP, Redis backed, tracker is `req.ip`. Signup limits use the same address. |
| Latest migration | 0073, so these are 0074 and 0075. Another open PR could claim the same numbers. |
| Bedrock quota about 10 a minute | Only from a comment in `model.mjs` dated 2026-10-04. Not checked live. |

## What was run, and the result

| Check | Result |
| --- | --- |
| `terraform fmt -check` on the touched files | clean (`modules/keycloak/outputs.tf` is unformatted on `dev` already and untouched) |
| `terraform validate` in `envs/shared`, `envs/dev`, `envs/prod` (backend disabled) | all valid |
| Offline `terraform plan` of the two new modules with fake credentials | 16 resources planned; the only error is the budget module's existing STS lookup, which needs a network. `terraform console` showed the SSM values and a partial override applying. |
| `libs/ai-guardrails` jest | 82 tests pass |
| `libs/diagnosis-agent` node tests | 173 pass, including 10 new ones that run a real Strands Agent against a scripted looping model and prove each ceiling stops it |
| `libs/email-templates` jest | 122 pass, including the new template and the no dashes rule |
| core-api specs for the service, limiter, signup guard, email verification | pass |
| Wiring spec: the real `AppModule` and `WorkerAppModule` graphs | pass, and it found a real require cycle on the way, now fixed |

The full affected run is recorded in the PR.

## Not verified

- Live Bedrock quota, and whether the CloudWatch `ModelId` dimension for the cross-region profile is the profile id. Alarms use `treat_missing_data = notBreaching`, so a wrong dimension is silent.
- `terraform plan` against real state. In particular the monthly budget and anomaly monitor are new resources in `envs/shared`, and the SSM parameters are new in `envs/dev`.
- Whether Titan's `inputTextTokenCount` is present in a real response (a character estimate is the fallback).
- The two migrations against a real Postgres. The Prisma schema generated and typechecks, but `prisma migrate deploy` and the RLS and no delete grant were not exercised (no container was run). They follow the 0070, 0071 and 0073 patterns.
- The Turnstile widget in the web build. The server side is built and tested; the page widget is not.
- The senior design review by a more capable model that constitution v1.3.0 asks for. The build ran as one agent that was not allowed to start another, so it is owed.
- Browser verification of the email confirmation page.

## Decisions that differ from the plan

- The one-time budget is left as it is and a second, monthly budget is added, rather than changing the existing budget's time unit.
- The verified email rule checks the organization's owner, not the acting person, because the session subject is not reliably a user id.
- Incidents opened by monitoring webhooks, the demo seed and practice rooms are never refused by the incident cap. Only incidents declared by hand are.
- An unexpected error inside the guard fails open (logged at error level). A refusal is never swallowed.
- `WIDGETS_MAX_PER_ORG` became `WIDGET_BUILDS_PER_ORG_PER_DAY`: widgets are timeline events, not rows.
