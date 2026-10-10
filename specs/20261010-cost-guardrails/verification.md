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

## Review follow-up (PR #2354)

A code review (without a verify pass) raised ten findings. Each was checked against the live source first.
Every fix has a test that fails on the old code.

| # | Finding | Verdict | What changed |
| --- | --- | --- | --- |
| 1 | The limiter took an org slot on every poll while the global window was full | Real | Two phases: the org slot once, then only the global window is polled. A busy shared quota no longer shows up as the organization being busy. |
| 2 | The manual incident cap counted every incident, so an alert storm refused a responder | Real | `incidents` has no source column to filter on, so the cap is its own rolling 24 hour window that only manual declarations feed. Nothing automated can starve it. |
| 3 | The verified email rule skipped an owner-less org and never checked the actor | Partly real | Owner-less is now an explicit, documented allow (nobody to refuse; a system org must never be locked out). **The actor check is deferred.** The only lookup available is a session subject compared with `users.id`, the shape `identity-lookup-shape.spec.ts` forbids outside audited sites, and call sites hold a subject string, not a resolved user id. Follow-up: thread a resolved user id from the HTTP layer into `reserve`; the pure decision already accepts it. |
| 4 | Chat reserved before fallible setup, so a throw left a `reserved` row | Real | The reservation is made immediately before the `try` that owns the model call. |
| 5 | Both signup windows were spent before either was checked | Real | New non-consuming `wouldAdmit`; both are checked, then both spent. A registration that later fails for its own reasons still spends a slot: deliberate, it was an attempt. |
| 6 | Every embedding paid a transaction, an advisory lock and several queries | Real | `reserveEmbedding`: kill switch from memory, org gate from a 60 second cache, daily cap as a Redis window, one ledger insert when the call ends. Trade-offs: the embedding cap fails open if Redis is down, a switch takes up to 60 seconds to show, and an in-flight embedding has no ledger row yet. |
| 7 | Artifact caps raced, the `::bigint` cast could throw and disable the byte cap, and two scans ran | Real, lock not added | One scan, a guarded cast (a non numeric size counts as 0 bytes). A lock would have to be held from the check to the later event append in another service, so both caps are documented as soft: concurrent uploads can overshoot by (in flight) x 5 MiB. If the check itself fails the upload is allowed and logged at error level. |
| 8 | 0 meant "off" for rate limits and "block all" for other caps | Real | 0 is rejected for every cap and reported at startup by `aiLimitProblems`; Terraform rejects it at plan time. 0 stays valid only for the two durations: no cooldown, no waiting for a slot. The runbook says so. |
| 9 | A verification link ignored a changed address, and old links stayed valid | Real | `verify` compares the token's address with the account's current one; sending a new link retires older unused ones. |
| 10 | The stop message came back as the agent's final text | Real | `AgentBudgetStoppedError` is thrown by `runInvestigation`, `answerDirectedMessage`, `synthesizeLearningReview` and `extractArchitecture` (a structured-output call translates the SDK's own error into it). Callers handle it by name; a stopped run is recorded as gave up with the guardrail code, a stopped chat turn posts the reason as a notice, a stopped learning call falls back, a stopped ingest is marked not read. |

Run after the fixes: `libs/ai-guardrails` 89, `libs/diagnosis-agent` 177, core-api 350+ suites, and the new and changed specs
above. Still not verified: anything needing a real Postgres, Redis or Bedrock. In particular the Redis based
caps (incidents declared by hand, embeddings, widget builds, signup) were tested against fakes, and the guarded
SQL cast is checked as text, not executed.

## Design review (PR #2354, Opus class review)

The constitution's senior review ran after the build. Each finding was checked against the source first; none
was wrong. Every fix has a test that fails on the old code. S4 (the register takeover of password-less
accounts) is owned by another worktree and was not touched.

| # | Finding | Verdict | Change | Test |
| --- | --- | --- | --- | --- |
| M1 | `maxToolCalls: 0` for structured kinds cancelled the SDK's structured-output tool call, the only call of every learning pass and architecture read | Real (the tool is `strands_structured_output`) | The hook exempts that tool; `buildBudget` leaves `maxToolCalls` unset for structured kinds | Lib: a model that answers through the structured-output tool completes for both kinds under the real budget values, and with a ceiling of 0; fails without the exemption. Service: the budget has no tool ceiling for those kinds. |
| M2 | 4 requests a minute and a 20 second wait ended normal investigations on the 5th call | Real | A full window is waited out until the run's own deadline; only a wait that would pass it is a hard stop. Defaults rebalanced: 6 of 8 requests a minute per org, 70 second wait. The deadline is passed from each caller. | Limiter: a run of 9 calls against a window of 6 finishes inside 120 seconds on a fake clock; the old defaults refuse the 5th call; a hard stop only past the deadline. Drift test keeps Terraform equal to the app. |
| M3 | The runbook and Terraform comments gave the known dangerous `redeploy_compose` recipe, and the kill switch needed a restart | Real | Runbook rewritten around the repo's safe recipe (target only the specific SSM parameters, diff the re-rendered `.env`, then `deploy/aws/scripts/staged-service-rollout.sh`). The emergency stop is now a `platform_settings` row (migration 0076, read only for the app role) read at runtime with a 10 second cache; `AI_ENABLED` is the boot default. | Service: a row of false stops every kind and embeddings; a row of true overrides a boot default of off; no row or a non switch value uses the boot default; the cache TTL; a failed read keeps the last known state. Found on the way: the pure decision re-applied the boot default, fixed. |
| S1 | Any error in `reserve` meant allow, silently disabling every cap | Real | Learning and architecture reads fail closed (503); investigations and chat fail open with a stable marker; a boot check logs loudly; a metric filter and alarm watch the markers (`modules/ai_guardrails`) | Service: both policies and their markers; the boot check passes, and fails loudly for a missing table, a missing grant and a failing query. The alarm is Terraform: validated, not exercised. |
| S2 | Webhook started investigations only logged a refusal | Real | `autostartDiagnosis` calls the launcher's new `recordRefused`, which records `agent.run.gaveup` with the reason | New spec: a refusal is recorded; an ordinary failure only logs; a failure to record never escapes. |
| S3 | The artifact count was lifetime; "try again later" for permanent limits | Real | Count and bytes are a rolling 24 hours (messages say per day, with a retry hint); the organizations per person limit is permanent and says so | Lib and service: the SQL carries the window; permanent wording has no "try again later". |
| S5 | A second SERVICE anomaly monitor would fail the apply | Likely real (AWS allows one per account) | `existing_anomaly_monitor_arn` / `create_anomaly_monitor`, default creates nothing; how to find the ARN is documented | Terraform validate only; no AWS access. |
| S6 | Spec, plan and tasks were not truthful; no resend prompt | Real | FR-003, FR-013 and others corrected, tasks ticked honestly, a resend action added to the confirmation page | Typecheck only: there is no DOM test renderer for pages. |
| S7 | No global bound on spend; the worst case was not documented | Real | `AI_GLOBAL_CALLS_PER_DAY` (200 runs a day, a Redis window taken only after the org checks pass); per run ceilings lowered to 25 calls and 60,000 input tokens; the arithmetic is in the runbook | Service: refuses with a 503, marks the row not started, spends nothing when an org check refuses, embeddings excluded. Lib: the worst case product is bounded. |
| S8 | The alarm model id duplicated the default | Real | `module.app_instance` outputs `bedrock_model_id` and `bedrock_embedding_model_id`; both env roots pass them; the runbook has the targeted steps for creating the module and the shared resources (never run) | Terraform validate in dev, prod and shared (no dependency cycle). |
| S9 | Record what was evaluated for the ledger and the disposable list | Done as asked | `plan.md` records LiteLLM, OpenMeter and Bedrock application inference profiles (a design level comparison, not a trial). The hand list is replaced by a vendored CC0 list (9,222 domains) with its licence beside it. | Lib: thousands of domains, still blocks the long standing ones, never a mainstream provider. |
| Note | Failed or not started rows counted toward the per incident cap | Real, cheap | Rows with a `claim_failed` or `not_started` reason are excluded from every count | Service tests. |
| Note | No `Retry-After` on 429s | Real, cheap | An exception filter sets it from the refusal | Filter spec. |

Not changed and why: S4 (another agent). The acting person is still not checked by the verified email rule
(first review round, finding 3): the lookup is the shape INV-1 forbids, so it needs a resolved user id from the
HTTP layer, which is a larger change than this review.

Still not verified: anything needing a real Postgres, Redis, Bedrock or AWS. The kill switch row, the new
migration 0076 and the boot check were tested against fakes; the SQL is checked as text. The alarms and the
anomaly resources are validated, not applied.

## Decisions that differ from the plan

- The one-time budget is left as it is and a second, monthly budget is added, rather than changing the existing budget's time unit.
- The verified email rule checks the organization owner only. The acting person is not checked (finding 3 above).
- Incidents opened by monitoring webhooks, the demo seed and practice rooms are never refused by the incident cap. Only incidents declared by hand are.
- An unexpected error inside the guard fails open (logged at error level). A refusal is never swallowed.
- `WIDGETS_MAX_PER_ORG` became `WIDGET_BUILDS_PER_ORG_PER_DAY`: widgets are timeline events, not rows.
