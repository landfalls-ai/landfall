# AI guardrails runbook

What limits how much an organization can spend on AI, how to stop AI in an emergency, how to change a limit
safely, and how to see what was used. Built by `specs/20261010-cost-guardrails/`.

Every limit is an environment variable of the core-api containers. In production each is an SSM parameter
under `/landfall/dev/` (the AWS environment named `dev` is the production environment) defined in Terraform by
`deploy/aws/modules/ai_guardrails`. The app's own default equals the Terraform default, so a missing parameter
and a parameter holding its default behave the same.

These numbers are starting values. They were chosen to stop abuse, not to fit measured use, because there was
no per-organization usage data when they were set. Look at the usage read below after a week of real use and
adjust.

## Emergency: stop all AI now

Do this first. It needs no deploy, no Terraform and no restart, and it takes effect within about 10 seconds
on every process, because the switch is a database row the app reads at runtime (cached for 10 seconds). The
environment variable `AI_ENABLED` is only the default for when there is no row.

As the database owner (the owner connection string is `MIGRATION_DATABASE_URL` in `/opt/landfall/.env` on the
app instance; connect with `psql` however you normally reach the database):

```sql
-- stop every model call, for everyone
INSERT INTO platform_settings (key, value, updated_by) VALUES ('ai_enabled', 'false', 'your-name')
  ON CONFLICT (key) DO UPDATE SET value = 'false', updated_at = now(), updated_by = 'your-name';

-- turn AI back on
UPDATE platform_settings SET value = 'true', updated_at = now(), updated_by = 'your-name' WHERE key = 'ai_enabled';
-- or remove the row, which returns to the AI_ENABLED default:
DELETE FROM platform_settings WHERE key = 'ai_enabled';
```

Incidents still open and rooms still work; only model calls stop, with a clear message. The row wins over the
environment variable in both directions. The application role can read this table but not write it, so no
tenant can flip it. If the row cannot be read (a database blip) the last known state stands, so a switch does
not fail into an outage.

For one organization only:

```sql
UPDATE organizations SET ai_disabled_at = now(), ai_disabled_reason = 'why' WHERE slug = 'the-slug';
-- back on:
UPDATE organizations SET ai_disabled_at = NULL, ai_disabled_reason = NULL WHERE slug = 'the-slug';
```

There is no endpoint for either on purpose, so an organization cannot turn its own limit back on. The
organization switch is read when a call starts (embeddings: cached up to 60 seconds).

## The limits

| What it limits | Variable | Default |
| --- | --- | --- |
| Model calling runs across ALL organizations, rolling 24 hours (the bound that does not grow with the number of organizations) | `AI_GLOBAL_CALLS_PER_DAY` | 200 |
| Investigations per incident | `AI_DIAGNOSIS_RUNS_PER_INCIDENT` | 3 |
| Seconds between two investigations of one incident (0 means no cooldown) | `AI_DIAGNOSIS_COOLDOWN_SECONDS` | 120 |
| Investigations per organization, rolling 24 hours | `AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY` | 20 |
| Chat replies from Beacon per organization per day | `AI_CHAT_REPLIES_PER_ORG_PER_DAY` | 200 |
| Second brain learning model calls per organization per day (a pass can make two) | `AI_LEARNING_PASSES_PER_ORG_PER_DAY` | 10 |
| Architecture document reads per organization per day | `AI_ARCH_INGESTS_PER_ORG_PER_DAY` | 10 |
| Memory lookups (embeddings) per organization per day | `AI_EMBEDDING_CALLS_PER_ORG_PER_DAY` | 2000 |
| Incidents declared by hand per organization per day (alerts from monitoring are never refused) | `AI_INCIDENTS_PER_ORG_PER_DAY` | 10 |
| Widget builds per organization per day | `WIDGET_BUILDS_PER_ORG_PER_DAY` | 100 |
| Invitations per organization per day | `INVITES_MAX_PER_ORG_PER_DAY` | 20 |
| Shared files uploaded per organization in a rolling 24 hours, count and bytes | `ARTIFACTS_MAX_PER_ORG`, `ARTIFACTS_MAX_BYTES_PER_ORG` | 200, 500 MiB |
| Organizations one person may own (a permanent limit, not a delay) | `ORGS_MAX_PER_USER` | 2 |
| Model calls, tool calls and input tokens of one agent run | `AI_AGENT_MAX_MODEL_CALLS`, `AI_AGENT_MAX_TOOL_CALLS`, `AI_AGENT_MAX_INPUT_TOKENS` | 25, 60, 60000 |
| Bedrock requests a minute, all organizations together, and per organization | `AI_BEDROCK_RPM_BUDGET`, `AI_BEDROCK_ORG_RPM_MAX` | 8, 6 |
| The longest a run waits for a free Bedrock slot when it has no run deadline (ms; 0 means do not wait) | `AI_BEDROCK_RPM_MAX_WAIT_MS` | 70000 |
| Registrations per IP per day, and per email per hour | `SIGNUP_MAX_PER_IP_PER_DAY`, `SIGNUP_MAX_PER_EMAIL_PER_HOUR` | 20, 5 |

A value the app cannot read (a typo, a negative number, or a zero cap) falls back to the default and is named
in a warning at startup, so a mistake never stops the app from booting and is never silently unlimited.

A cap of 0 is not accepted for any limit: it is ambiguous (off, or block everything). To stop AI use, use the
emergency switch above. The only settings where 0 is valid are the two durations, `AI_DIAGNOSIS_COOLDOWN_SECONDS`
and `AI_BEDROCK_RPM_MAX_WAIT_MS`. Terraform rejects a zero cap at plan time.

A refusal says what was refused and why. A person calling the API gets 429 (a limit, with a `Retry-After`
header when waiting helps), 403 (an unverified email, or an organization whose AI is off) or 503 (AI off or at
capacity for everyone, or the limits could not be checked), with a `code` and a `message`. A queued or webhook
started investigation that is refused is dropped and the room is told why. Incident intake is never refused.

### How the Bedrock window behaves

The shared Haiku 4.5 quota is about 10 requests a minute. A full window is waited out, not treated as a stop:
a run that makes more calls than its organization's window allows is slowed to the window's pace until its own
deadline (`DIAGNOSIS_RUN_TIMEOUT_MS`, 120 seconds), and only a wait that would pass that deadline ends the run.
One organization may take up to 6 of the 8 requests a minute so that a lone organization can finish an
investigation, while two organizations still share the quota.

## Worst case arithmetic

Prices are an estimate from list prices written down without checking the live Bedrock page: input
$1 per million tokens, output $5 per million (Claude Haiku 4.5). Check them before relying on any figure here.

- One agent run, worst case: 25 model calls x 60,000 input tokens is 1.5M input tokens ($1.50), plus at most
  25 x 8,192 output tokens, about 205,000 ($1.02). About **$2.50 a run** if every ceiling is hit. A typical
  investigation takes 10 to 20 cycles on tens of thousands of tokens and costs a fraction of that.
- Per organization per day: the caps allow up to 20 investigations and 200 chat replies, but the global cap
  binds first, so no organization can exceed the global bound.
- Platform wide per day: `AI_GLOBAL_CALLS_PER_DAY` (200 runs) x $2.50 is a hard worst case of about **$500 a
  day** however many organizations exist. A realistic day at a typical $0.25 a run is about $50. Embeddings
  cost far less (about $0.02 per million tokens) and are bounded per organization.
- To change the bound, change `AI_GLOBAL_CALLS_PER_DAY` (the arithmetic is linear in it), and revisit the
  monthly budget and anomaly alarms below.

## Roll out a change safely

**Never run an untargeted `terraform apply` in `deploy/aws/envs/dev`, and do not use the
`-target=...null_resource.redeploy_compose` plan.** That recipe is known to be unsafe on this deployment: it can
rebuild core-api images locally (the 2026-10-03 drift), rewrite the stored compose parameter, and recreate all
services at once, which wedged the app instance on 2026-09-05 and again on 2026-09-20. The recipe below is the one
used for the 2026-10-03 address change.

You do not need a restart to change these limits. They are plain SSM values read when a container starts, so
the steps below end with the staged rollout, which is the safe way to restart the services that read them.

1. A fresh worktree at `origin/dev`. Copy `terraform.tfvars`, `datadog.auto.tfvars` and `.terraform.lock.hcl`
   from the main checkout into `deploy/aws/envs/dev`, then `terraform init`. Run `git fetch && git log
   --oneline HEAD..origin/dev`: if you are behind, an untargeted plan would try to build images locally.
2. Plan and apply with ONLY the specific parameters, never a module-wide target. For one limit, for example:

   ```
   terraform plan  -target='module.secrets.aws_ssm_parameter.this["AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY"]'
   terraform apply -target='module.secrets.aws_ssm_parameter.this["AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY"]'
   ```

   The plan must show exactly the parameters you named and nothing else. If it shows anything else, stop. The
   variable to change is `ai_limits = { diagnosis_runs_per_org_per_day = 40 }` in the tfvars (keys are in
   `modules/ai_guardrails` `default_limits`; an unknown key or a zero cap fails the plan).
3. On the app instance (over SSM), re-render `.env` and diff the key NAMES against the old one:

   ```
   cd /opt/landfall
   cp -p .env .env.before-limits && sh render-env.sh
   diff <(cut -d= -f1 .env.before-limits | sort) <(cut -d= -f1 .env | sort)
   ```

   Proceed only if exactly the lines you expected changed. To compare values of non secret limits, diff the
   specific lines with `grep '^AI_' .env.before-limits .env`.
4. Roll the services one at a time with the repo's staged rollout script, which waits for each service to be
   healthy before the next (`deploy/aws/scripts/staged-service-rollout.sh`):

   ```
   cd /opt/landfall
   ./staged-service-rollout.sh core-api trigger-ingest realtime-gateway background-worker sandbox-worker
   ```

   It must run from the compose project directory. It exists because recreating the services together wedged
   the host; read its header before changing anything.

Terraform's own stored redeploy trigger stays stale after this. That is already the case and is harmless.

## First creation of the guardrail infrastructure (targeted, never run)

Merge and the normal deploy ship the app code and run the migrations (0074 to 0076) first. The infrastructure
is created afterwards, in two places, each time with explicit targets and a plan you read before applying.

- **Account wide, `envs/shared`** (the monthly budget and the anomaly subscription):
  `terraform plan -target='module.budget.aws_budgets_budget.monthly' -target='module.budget.aws_ce_anomaly_subscription.daily'`.
  The monthly limit is a placeholder (`monthly_limit_usd`, default 100): set it from the cost report first. The
  anomaly subscription is created only when you set `existing_anomaly_monitor_arn`, because AWS allows one
  dimensional SERVICE monitor per account and the default one usually exists. Find its ARN with
  `aws ce get-anomaly-monitors --query 'AnomalyMonitors[?MonitorType==\`DIMENSIONAL\`].[MonitorArn,MonitorName,MonitorDimension]' --output table`.
  Set `create_anomaly_monitor = true` only for an account that has none.
- **The environment, `envs/dev`** (the alarms, the alert topic and the SSM values):
  `terraform plan -target='module.ai_guardrails'` for the alarms, topic and metric filters, then the specific
  `module.secrets.aws_ssm_parameter.this["NAME"]` parameters you want to set, as in "Roll out a change safely".
  Read the plan: it must list only `module.ai_guardrails` resources and those parameters. Click the SNS
  subscription confirmation email once. Nothing here is needed for the app to be safe: the defaults are in the code.

## Email verification

Password signups were never verified. `AI_REQUIRE_VERIFIED_EMAIL_SINCE` (Terraform `ai_require_verified_email_since`)
is an ISO instant: an organization whose owner was created at or after it and has not confirmed their email gets
no AI. Earlier accounts are grandfathered, so nobody already using the product is locked out. Empty (the default)
turns the rule off. Only the organization's owner is checked; the acting person is not (a documented gap, see
`specs/20261010-cost-guardrails/verification.md`).

Order of rollout: deploy the app with the verification flow, check a new signup receives the link and that
`POST /auth/verify-email` marks `users.email_verified`, then set the instant to the deploy time. A confirmation
link is valid for 24 hours, works once, and is replaced by a newer one; a signed in person can ask for another
from the confirmation page.

## Turnstile

Set `turnstile_secret_key` to turn the check on. It needs the matching site key in the web build
(`VITE_TURNSTILE_SITE_KEY`) and the widget on the registration form. The server side is built and tested; the web
widget is not, so do not set the secret until it is. With a secret set and no widget, registration fails. With no
secret, registration is unchanged.

## See what was used

An owner or admin of an organization can read its usage:

```
GET /o/<slug>/ai-usage?days=7
```

It returns usage by day, kind and model with an estimated cost. The cost is an estimate from list prices (the
built-in table, or `AI_PRICE_TABLE_JSON`), not billing data: compare it with Cost Explorer before relying on it.
For every organization at once, as the database owner:

```sql
SELECT o.slug, e.kind, count(*) AS calls, sum(e.input_tokens) AS input_tokens, sum(e.output_tokens) AS output_tokens
  FROM ai_usage_events e JOIN organizations o ON o.id = e.tenant_id
 WHERE e.created_at > now() - interval '24 hours'
 GROUP BY 1, 2 ORDER BY input_tokens DESC;
```

Embeddings are written to the ledger when the call ends, so an embedding still in flight has no row yet.

## What alerts

Email to `ai_spend_alert_email` (confirm the SNS subscription once): Bedrock throttles, invocations per hour and
tokens per hour for the chat model, embedding calls per hour, and **the guard failing open**. That last one
matters: if the limit check itself breaks (the ledger database errors, a migration did not run), investigations
and chat replies still go ahead and every cap silently stops working, so the app writes the marker
`AI_GUARDRAIL_FAIL_OPEN` (or `AI_GUARDRAIL_BOOT_CHECK_FAILED` at startup) and a metric filter alarms on it. Learning
passes and architecture reads fail closed instead (they have fallbacks), with `AI_GUARDRAIL_FAIL_CLOSED`. At boot
the app checks that `ai_usage_events` exists and is readable and writable and logs loudly if not.

Cost Anomaly Detection emails a daily summary once a monitor is attached (see above), and a monthly budget (notify
only) sends 50, 80 and 100 percent alerts and a forecast alert. The existing twice daily cost report lists spend by
service. If a Bedrock alarm stays in `INSUFFICIENT_DATA` while the app is busy, the CloudWatch `ModelId` dimension is
wrong: read the real one with `aws cloudwatch list-metrics --namespace AWS/Bedrock --metric-name Invocations`. The
alarms take the model id from `module.app_instance`, so fix it there.
