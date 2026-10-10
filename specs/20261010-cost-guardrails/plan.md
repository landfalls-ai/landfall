# Plan: cost guardrails

## Shape

One chokepoint per model call site, one shared guard, one ledger.

```
 libs/ai-guardrails            pure TypeScript, no Nest: limits, decisions, prices, disposable list
 libs/diagnosis-agent          budget.mjs: hooks that cap model calls, tool calls and input tokens
 apps/core-api/ai-guardrails   AiGuardrailsService (reserve / settle), AiModelLimiter, usage controller
 libs/persistence              migrations 0074 (ledger, org flag) and 0075 (email verification tokens)
 deploy/aws/modules            ai_guardrails (new), budget (spend-guards.tf)
```

### The call-site rule

Every model call site does the same three things, in this order:

1. `reserve({ tenantId, kind, incidentId?, actorUserId?, modelId })` before the call. It throws
   `AiGuardrailException` when the call is refused. Reserving writes the ledger row, so the caps count it.
2. Run the model with the guard's `agentBudget(...)` attached, which caps model calls, tool calls and input
   tokens and asks the fair-share limiter before every Bedrock request.
3. `settle(reservation, usage, outcome)` in a `finally`, with the tokens read from
   `result.metrics.accumulatedUsage`.

What a refusal does is decided by the call site, never by the guard:

| Site | On refusal |
| --- | --- |
| Diagnosis, human endpoint | the HTTP caller gets the 429 / 403 / 503 body |
| Diagnosis, trigger autostart | already fire-and-forget with a logged failure, so intake is unaffected |
| Diagnosis, queue consumer | acks the job (no redelivery loop) and records `agent.run.gaveup` with the message |
| Chat reply | posts the existing honest system notice with the specific message |
| Learning pass | skips the model and uses the deterministic path it already has |
| Architecture ingest | marks the source failed with the message |
| Embedding | returns `null`, which its contract already means "degrade gracefully" |

### Counting, not counters

Caps are counted from the ledger and from existing tables (incidents, invitations, timeline events),
inside a transaction that holds a per-tenant advisory lock (the `withRunStartLock` pattern), so two replicas
cannot both pass the same cap. No new Redis state except the per-minute fair-share window, which reuses
`SharedRateWindow`. The window fails open on a Redis error, as every other use of it does; the daily caps
do not depend on Redis.

### Email verification and the cutover

`users.email_verified` is true only for SCIM and tenant-IdP accounts today. A password signup is never
verified and nothing sends a verification email. Enforcing it naively would lock out every existing user.
So the rule is `AI_REQUIRE_VERIFIED_EMAIL_SINCE`: an instant. Accounts created before it are grandfathered;
accounts at or after it need a verified email. Unset (the default) means no check at all. The check is made
on the organization's owner, so it also covers webhook-launched runs and the background learning pass, and
on the acting user when the actor is a user.

### Terraform

`modules/ai_guardrails` turns each limit into an SSM value. The calling root merges them into the existing
`module.secrets` map. The values reach containers through the existing path (SSM, then `render-env.sh.tftpl`
writes `.env`, then every compose service reads `env_file: .env`), so no compose or `user_data` template is
edited. That is deliberate: `user_data.sh.tftpl` is part of the instance replace hash. Alarms publish to a
dedicated email-only topic, not the shared budget topic, which can feed Landfall's own incident intake.

The one-time $200 budget is left alone and a second monthly budget is added beside it. Changing the
existing budget's `time_unit` would change what the stop-compute action fires on, and may replace the
budget and its actions.

## Decisions to confirm

- Starting values (see `docs/runbooks/ai-guardrails.md`): diagnosis 3 per incident and 20 per org per day,
  120 s cooldown, 10 incidents per org per day, 200 chat replies, 10 learning passes, 40 model calls and
  60 tool calls per run, 120,000 input tokens per call, 8 requests a minute globally and 4 per org.
- Monthly budget placeholder of $100 and an anomaly threshold of $20.
- `AI_REQUIRE_VERIFIED_EMAIL_SINCE` is left empty. Setting it is a rollout step, after the verification
  flow is deployed.

## Self-review against the live source

The constitution (v1.3.0) asks for a review by a more capable model before tasks. This build ran as a
single agent that was not allowed to start another, so that review has NOT happened and is owed. In its
place, every claim in the earlier research was re-checked against the source and the corrections are
recorded in `verification.md`. The most consequential: widget codegen is not a model call; prod's budget
action defaulted to AUTOMATIC; the research's account that "no usage table exists" and "Strands exposes
token usage" are both confirmed (type level only for the second).
