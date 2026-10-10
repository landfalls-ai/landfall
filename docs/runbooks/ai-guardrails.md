# AI guardrails runbook

What limits how much an organization can spend on AI, how to change a limit, how to turn AI off, and how
to see what was used. Built by `specs/20261010-cost-guardrails/`.

Every limit is an environment variable of the core-api containers. In production each is an SSM parameter
under `/landfall/dev/` (the AWS environment named `dev` is the production environment) defined in
Terraform by `deploy/aws/modules/ai_guardrails`. The app's own default equals the Terraform default, so a
missing parameter and a parameter holding its default behave the same.

These numbers are starting values. They were chosen to stop abuse, not to fit measured use, because there
was no per-organization usage data when they were set. Look at the usage read below after a week of real
use and adjust.

## The limits

| What it limits | Variable | Default |
| --- | --- | --- |
| Investigations per incident | `AI_DIAGNOSIS_RUNS_PER_INCIDENT` | 3 |
| Seconds between two investigations of one incident | `AI_DIAGNOSIS_COOLDOWN_SECONDS` | 120 |
| Investigations per organization, rolling 24 hours | `AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY` | 20 |
| Chat replies from Beacon per organization per day | `AI_CHAT_REPLIES_PER_ORG_PER_DAY` | 200 |
| Second brain learning model calls per organization per day (a pass can make two) | `AI_LEARNING_PASSES_PER_ORG_PER_DAY` | 10 |
| Architecture document reads per organization per day | `AI_ARCH_INGESTS_PER_ORG_PER_DAY` | 10 |
| Memory lookups (embeddings) per organization per day | `AI_EMBEDDING_CALLS_PER_ORG_PER_DAY` | 2000 |
| Incidents declared by hand per organization per day (alerts from monitoring are never refused) | `AI_INCIDENTS_PER_ORG_PER_DAY` | 10 |
| Widget builds per organization per day | `WIDGET_BUILDS_PER_ORG_PER_DAY` | 100 |
| Invitations per organization per day | `INVITES_MAX_PER_ORG_PER_DAY` | 20 |
| Shared files per organization, count and bytes | `ARTIFACTS_MAX_PER_ORG`, `ARTIFACTS_MAX_BYTES_PER_ORG` | 200, 500 MiB |
| Organizations one person may own | `ORGS_MAX_PER_USER` | 2 |
| Model calls, tool calls and input tokens of one agent run | `AI_AGENT_MAX_MODEL_CALLS`, `AI_AGENT_MAX_TOOL_CALLS`, `AI_AGENT_MAX_INPUT_TOKENS` | 40, 60, 120000 |
| Bedrock requests a minute, all organizations together, and per organization | `AI_BEDROCK_RPM_BUDGET`, `AI_BEDROCK_ORG_RPM_MAX` | 8, 4 |
| Registrations per IP per day, and per email per hour | `SIGNUP_MAX_PER_IP_PER_DAY`, `SIGNUP_MAX_PER_EMAIL_PER_HOUR` | 20, 5 |

A value the app cannot read (a typo, a negative number, or a zero cap) falls back to the default and is named in a warning
at startup, so a mistake never stops the app from booting and is never silently unlimited.

A cap of 0 is not accepted for any limit: it is ambiguous (off, or block everything). To stop AI use set
`AI_ENABLED` to `false` or switch one organization off (below). The only settings where 0 is valid are the
two durations, `AI_DIAGNOSIS_COOLDOWN_SECONDS` (no cooldown) and `AI_BEDROCK_RPM_MAX_WAIT_MS` (do not wait
for a free slot). Terraform rejects a zero cap at plan time.

A refusal says what was refused and why. A person calling the API gets 429 (a limit), 403 (an unverified
email, or an organization whose AI is off) or 503 (AI off for everyone), with a `code` and a `message`. A
queued investigation that is refused is dropped and the room is told why. Incident intake is never refused.

## Turn AI off

For everyone (the kill switch). Incidents still open and rooms still work; only model calls stop, with a
clear message:

1. Set `ai_enabled = false` in the environment's tfvars, or write the SSM parameter `AI_ENABLED` to `false`.
2. Roll it out with the targeted apply below. Setting it back to `true` and rolling out again turns AI on.

For one organization (as an operator, with SQL as the database owner):

```sql
UPDATE organizations SET ai_disabled_at = now(), ai_disabled_reason = 'why' WHERE slug = 'the-slug';
-- back on:
UPDATE organizations SET ai_disabled_at = NULL, ai_disabled_reason = NULL WHERE slug = 'the-slug';
```

There is no endpoint for this on purpose, so an organization cannot turn its own limit back on.

## Change a limit

Set it in the environment's tfvars through `ai_limits`, for example `ai_limits = { diagnosis_runs_per_org_per_day = 40 }`
(keys are in `modules/ai_guardrails` `default_limits`; an unknown key fails the plan), then apply only the
parameter and restart (below). Do not run an untargeted apply: see CLAUDE.md, "AWS dev/prod Terraform
applies".

```
cd deploy/aws/envs/dev
git fetch && git log --oneline HEAD..origin/dev          # if behind, an untargeted apply would build images locally
terraform plan  -target='module.secrets' -target='module.app_instance.null_resource.redeploy_compose'
terraform apply -target='module.secrets' -target='module.app_instance.null_resource.redeploy_compose'
```

Confirm the plan contains only the `/landfall/dev/*` parameters and `redeploy_compose` before applying.

## Email verification

Password signups were never verified. `AI_REQUIRE_VERIFIED_EMAIL_SINCE` (Terraform
`ai_require_verified_email_since`) is an ISO instant: an organization whose owner was created at or after it
and has not confirmed their email gets no AI. Earlier accounts are grandfathered, so nobody already using
the product is locked out. Empty (the default) turns the rule off.

Order of rollout: deploy the app with the verification flow, check a new signup receives the link and that
`POST /auth/verify-email` marks `users.email_verified`, then set the instant to the deploy time.

## Turnstile

Set `turnstile_secret_key` to turn the check on. It needs the matching site key in the web build
(`VITE_TURNSTILE_SITE_KEY`) and the widget on the registration form. The server side is built and tested;
the web widget is not, so do not set the secret until it is. With a secret set and no widget, registration
fails. With no secret, registration is unchanged.

## See what was used

An owner or admin of an organization can read its usage:

```
GET /o/<slug>/ai-usage?days=7
```

It returns usage by day, kind and model with an estimated cost. The cost is an estimate from list prices (the
built-in table, or `AI_PRICE_TABLE_JSON`), not billing data: compare it with Cost Explorer before relying on
it. For every organization at once, as the database owner:

```sql
SELECT o.slug, e.kind, count(*) AS calls, sum(e.input_tokens) AS input_tokens, sum(e.output_tokens) AS output_tokens
  FROM ai_usage_events e JOIN organizations o ON o.id = e.tenant_id
 WHERE e.created_at > now() - interval '24 hours'
 GROUP BY 1, 2 ORDER BY input_tokens DESC;
```

## What alerts

Email to `ai_spend_alert_email` (confirm the SNS subscription once): Bedrock throttles, invocations per hour
and tokens per hour for the chat model, and embedding calls per hour. Cost Anomaly Detection emails a daily
summary, and a monthly budget (notify only) sends 50, 80 and 100 percent alerts and a forecast alert. The
existing twice daily cost report lists spend by service. If an alarm stays in `INSUFFICIENT_DATA` while the
app is busy, the CloudWatch `ModelId` dimension is wrong: read the real one with
`aws cloudwatch list-metrics --namespace AWS/Bedrock --metric-name Invocations` and set
`bedrock_chat_model_id`.
