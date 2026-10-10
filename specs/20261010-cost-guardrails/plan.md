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

The caps that bound model spend (investigations, chat, learning, architecture reads) are counted from the
ledger inside a transaction that holds a per-tenant advisory lock (the `withRunStartLock` pattern), so two
replicas cannot both pass the same cap. Redis (`SharedRateWindow`, fail open) carries the counts that are
frequent or have no indexed table: the per-minute fair-share window, widget builds, manual incident
declarations, embeddings, signup, and the global daily run bound. Invitations and uploaded files are counted
from their own tables and timeline events. A run whose claim failed, or that the global cap refused, is kept
out of every count.

### The kill switch is a database row

An environment value reaches a container only through the SSM parameter, a re-rendered `.env` and a restart,
and a restart of every service at once has wedged the app instance before. So the emergency stop is a row
`ai_enabled` in `platform_settings` (migration 0076; the application role can only read it), read at runtime
with a 10 second cache. `AI_ENABLED` is the boot default for when there is no row, and the row wins in both
directions.

### Alarms for a guard that fails open

Investigations and chat replies keep running when the guard itself breaks, because an outage of incident
handling is worse than a missed cap. That is only acceptable if it is loud: every such event logs a stable
marker, a metric filter in `modules/ai_guardrails` counts it, and an alarm emails. Learning passes and
architecture reads have fallbacks, so they fail closed. A boot check proves the ledger is usable.

### Email verification and the cutover

`users.email_verified` is true only for SCIM and tenant-IdP accounts today. A password signup is never
verified and nothing sends a verification email. Enforcing it naively would lock out every existing user.
So the rule is `AI_REQUIRE_VERIFIED_EMAIL_SINCE`: an instant. Accounts created before it are grandfathered;
accounts at or after it need a verified email. Unset (the default) means no check at all. The check is made
on the organization's OWNER, so it also covers webhook-launched runs and the background learning pass. The
acting person is NOT checked: the only lookup available is a session subject compared with `users.id`, which
the repo's INV-1 spec forbids outside audited sites, and call sites hold a subject, not a resolved user id.
That is a recorded gap with a clear follow-up (thread a resolved id from the HTTP layer); the pure decision
already accepts an actor. An organization with no owner is allowed, deliberately.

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
  120 s cooldown, 10 incidents declared by hand per org per day, 200 chat replies, 10 learning passes,
  200 model-calling runs a day across all organizations, 25 model calls and 60 tool calls per run, 60,000
  input tokens per call, 8 Bedrock requests a minute globally and 6 per org (a full window is waited out until
  the run deadline). The worst case arithmetic (about $2.50 a run, about $500 a day platform wide) is in the
  runbook.
- Monthly budget placeholder of $100 and an anomaly threshold of $20.
- `AI_REQUIRE_VERIFIED_EMAIL_SINCE` is left empty. Setting it is a rollout step, after the verification
  flow is deployed.

## Evaluated and not adopted (review S9 of PR #2354)

These were weighed against building the ledger and caps in core-api. None was adopted now; the reason is
recorded so the question is not reopened without new information. This is a design level comparison from what
each product is for, not a hands on trial: none of them was installed or measured, so treat the reasons as the
case for deciding later with evidence, not as test results.

- **A LiteLLM proxy** in front of Bedrock, for per-key budgets and spend tracking. Not adopted: it adds a
  network hop and a new always-on service to a one-instance deployment that has wedged under extra load
  before, and its budgets are per key, not per Landfall organization and incident, so the per-incident cap, the
  verified email rule and the room-visible refusal would still be ours. Revisit if the agent grows several
  providers behind one gateway.
- **OpenMeter** (usage metering and limits as a service). Not adopted: another hosted dependency and a second
  source of truth for usage that would still need our tenant model, row level security and audit. The ledger is
  one small table in the database that already enforces tenant isolation. Revisit if usage based pricing
  arrives (billing work is out of scope here by standing directive).
- **Bedrock application inference profiles with cost allocation tags**, to see spend per tenant in Cost
  Explorer. Not adopted: one profile per organization is an AWS resource per signup (a quota and a lifecycle to
  manage), cost allocation tags take up to a day to appear, and the tags give visibility but no enforcement. The
  ledger gives per organization usage immediately and enforces. It is the natural complement later, to
  reconcile the ledger's estimate against the AWS bill for a few large tenants.
- **A hand written disposable email list**: replaced by a vendored copy of the maintained
  `disposable-email-domains/disposable-email-domains` list (CC0 1.0, retrieved 2026-10-10, licence text kept
  beside it). A paid verification API was not adopted for the same reason as the services above.

## Self-review against the live source

The constitution (v1.3.0) asks for a review by a more capable model before tasks. The first build ran as a
single agent that was not allowed to start another, so that review ran AFTER the build, on PR #2354, and its
findings (two blocking ones among them) were fixed on the same branch; the table is in `verification.md`,
"Design review". Before that, every claim in the earlier research was re-checked against the source and the
corrections are recorded in `verification.md`. The most consequential: widget codegen is not a model call; prod's budget
action defaulted to AUTOMATIC; the research's account that "no usage table exists" and "Strands exposes
token usage" are both confirmed (type level only for the second).
