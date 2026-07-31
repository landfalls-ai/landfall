# Contract: Terraform Module Interfaces

The second half of this feature's published contract: the **module boundaries** other Terraform in
`deploy/aws/` binds to. Follows the existing convention where `modules/secrets` exports
`read_only_policy_json` for `app_instance` to attach — this feature mirrors that pattern rather
than inventing one.

---

## `modules/logging` — NEW, instantiated once per environment

### Inputs

| Variable | Type | Required | Description |
|---|---|---|---|
| `environment` | `string` | yes | `dev` \| `prod`. Forms the group prefix `/landfall/{environment}/`. |
| `services` | `list(string)` | yes | Compose service keys that get a log group. dev: `["core-api","gateway","billing","sandbox-worker","openfga","postgres","caddy","nats","redis"]`; prod: same minus `postgres`, plus `keycloak`. **Must never include `localstack`** (FR-001) — validated by a `validation` block. |
| `retention_days` | `map(number)` | no | Service → days, with a `default` key. dev `{default=7, caddy=3, nats=3, redis=3}`; prod `{default=14, caddy=7, nats=7, redis=7}`. |
| `daily_ingest_alarm_bytes` | `number` | yes | Daily `IncomingBytes` alarm threshold. dev `35651584` (34 MB); prod `104857600` (100 MB). |
| `sns_topic_arn` | `string` | yes | **035's existing** `landfall-budget-alerts` topic, via `data.terraform_remote_state.shared.outputs.sns_topic_arn`. Reused, never recreated (FR-005). |
| `aws_region` | `string` | no, default `us-east-1` | Matches `app_instance`'s convention. |

### Outputs

| Output | Type | Consumed by |
|---|---|---|
| `log_group_prefix` | `string` — `/landfall/{environment}` | `app_instance`, to render each container's `awslogs-group` |
| `log_group_names` | `list(string)` | verification tasks; the alarm's metric-math expression |
| `write_policy_json` | `string` (IAM policy document JSON) | `app_instance/iam.tf` — replaces its current broad `cloudwatch` policy |

### Resources created

- `aws_cloudwatch_log_group` × `length(var.services)` — explicit `retention_in_days`, never
  driver-auto-created.
- `aws_cloudwatch_metric_alarm` × 1 — daily `Sum` of `AWS/Logs` `IncomingBytes` across this
  environment's groups, `treat_missing_data = "notBreaching"`, alarming to `sns_topic_arn`.

### Guarantees

| | |
|---|---|
| M1 | `write_policy_json` is scoped to `log-group:/landfall/{environment}/*` only — it grants **no** access to the other environment's groups. |
| M2 | It grants **no** `logs:CreateLogGroup`. It says nothing about `cloudwatch:PutMetricData`, which remains granted by `app_instance`'s own pre-existing 035 policy and is deliberately left untouched (research.md Decision 5, human decision 2026-07-31). |
| M3 | Every group is created with a finite retention. There is no code path that yields never-expire. |
| M4 | The module creates **no** SNS topic, subscription, or email path of its own — it only publishes to the topic passed in. |

---

## `modules/app_instance` — MODIFIED

### New inputs

| Variable | Type | Description |
|---|---|---|
| `log_group_prefix` | `string` | From `module.logging.log_group_prefix`. Passed into the `docker-compose.yml.tftpl` `templatefile()` call so each service renders `awslogs-group: ${log_group_prefix}/{service}`. |
| `logs_write_policy_json` | `string` | From `module.logging.write_policy_json`. Attached in `iam.tf` in place of the current inline `cloudwatch` policy document. |

### Behavioural changes

1. **`templates/docker-compose.yml.tftpl`** gains a `logging:` block on every service **except**
   `localstack`, which keeps the default `json-file` driver:

   ```yaml
       logging:
         driver: awslogs
         options:
           awslogs-region: ${aws_region}
           awslogs-group: ${log_group_prefix}/core-api
           awslogs-create-group: "false"
           tag: "{{.Name}}/{{.ID}}"
           mode: non-blocking
           max-buffer-size: 4m
   ```

   Written out per service rather than via a YAML anchor, deliberately: the *rendered* file is what
   an operator reads over SSM during an incident, and an explicit block is greppable where a merge
   key is not.

2. **`iam.tf`**'s `cloudwatch-write` policy is replaced by `var.logs_write_policy_json`, dropping
   `logs:CreateLogGroup` and narrowing the log grants off `Resource: "*"`. The existing
   `cloudwatch:PutMetricData` statement is **preserved as-is** (human decision 2026-07-31 — do not
   edit that 035 grant).

3. **No change** to `aws_instance`, `user_data.sh.tftpl`, the AMI, or the EBS volumes — so
   **no instance replacement**. The compose change flows through the existing
   `aws_ssm_parameter.docker_compose` → `null_resource.redeploy_compose` (SSM Run Command) path,
   whose `triggers` already hash the rendered compose body.

### Ordering

`app_instance` consumes two `logging` outputs, so Terraform's implicit dependency graph guarantees
every log group exists before any container starts. This matters because
`awslogs-create-group: "false"` makes a missing group a **hard failure** — which is the intended,
loud behaviour (contract `log-groups.md` G2), not something to work around with `depends_on`.

---

## `modules/iam_logs_reader` — NEW, instantiated once in `envs/shared`

Account-global, like `dns` / `budget` / `audit` / `cost_report`. Creating it per environment would
collide on the IAM policy name.

| | |
|---|---|
| Inputs | none (optionally `policy_name`, default `landfall-logs-reader`) |
| Outputs | `policy_arn` |
| Creates | one `aws_iam_policy` — read-only CloudWatch Logs on `log-group:/landfall/*` |
| Attaches to | **nothing.** No human IAM principal exists in this Terraform state; attachment is a documented operator step (quickstart.md) |

Actions: `logs:StartQuery`, `logs:StopQuery`, `logs:GetQueryResults`, `logs:DescribeLogGroups`,
`logs:DescribeLogStreams`, `logs:GetLogEvents`, `logs:FilterLogEvents`. No `Put*`, no `Delete*`,
no `PutRetentionPolicy` — a reader cannot extend retention and thereby create cost.

---

## `modules/cost_report` — MODIFIED

| | |
|---|---|
| New input | `log_group_prefixes` — `list(string)`, e.g. `["/landfall/dev", "/landfall/prod"]`, surfaced to the Lambda as an env var |
| New IAM | `cloudwatch:GetMetricData` on `Resource: "*"` (the API does not support resource-level scoping), added to the existing least-privilege policy alongside `ce:GetCostAndUsage` and `ses:SendEmail` |
| New dependency | `@aws-sdk/client-cloudwatch` in `lambda/package.json` — picked up automatically by the existing `null_resource.npm_install`, whose trigger already hashes `package.json` |
| Behaviour | The email gains a **"Log volume (month-to-date)"** section beneath the existing cost lines: per-environment GB plus the combined total as a percentage of the 5 GB free-tier ingest |
| Failure mode | Must degrade exactly like the existing Cost Explorer call — a `GetMetricData` error is caught and rendered as a note, never failing the whole run (the email must still send). Mirrors the current `errorNote` handling in `index.js`. |
| Cost | ~**$0.007/month** (research.md Decision 6) — the only new recurring charge in the feature, disclosed rather than rounded away |

---

## `envs/shared`, `envs/dev`, `envs/prod` — MODIFIED

| Root | Change |
|---|---|
| `envs/shared` | `module "iam_logs_reader"`; pass `log_group_prefixes` to the existing `module "cost_report"` |
| `envs/dev` | `module "logging"` (7 services, `{default=7, caddy/nats/redis=3}`, 34 MB/day, shared SNS ARN); wire both outputs into `module "app_instance"` |
| `envs/prod` | `module "logging"` (5 services incl. `keycloak`, no `postgres`, `{default=14, caddy/nats/redis=7}`, 100 MB/day); wire both outputs into `module "app_instance"` |

Separate state per environment is unchanged, so FR-007's independence holds: applying `dev` cannot
alter `prod`'s log groups, retention, or alarm.
