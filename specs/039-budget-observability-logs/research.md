# Research: Budget-Conscious Observability — Centralized Log Collection

This document follows 035's convention: one numbered decision per real choice, each with the
alternatives that were rejected and why. Where a decision was made by the implementing agent
rather than a human, it is marked **⚠️ AGENT DECISION — pending human review**.

**Feature-number collision, noted once**: `deploy/aws/modules/cost_report/` and
`deploy/aws/envs/shared/main.tf` already carry `feature 039` / `feature 040` comments referring to
earlier, spec-less changes (PR #138 and a DNS/MX follow-up). This spec is the authoritative `039`.
Task T024 retags those comments so a future reader isn't misled.

---

## Context: what actually produces logs today

Verified by reading `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl`,
`libs/observability/src/logging/structured-logger.ts`, and each app's `main.ts`:

| Container | Emits | Format today |
|---|---|---|
| `core-api` | `createLogger('core-api')` → `StructuredLogger` | **JSON**, one object per line |
| `gateway` | `createLogger('gateway')` | **JSON** |
| `sandbox-worker` | `createLogger('sandbox-worker')` | **JSON** |
| `billing` | *nothing* — `NestFactory.create(AppModule)` with no `logger` option | **plain text** (Nest default) |
| `caddy` | access + error log | JSON (Caddy's default structured output) |
| `nats` | server log | plain text |
| `openfga` | server log | JSON (zap) |
| `redis` (Valkey) | server log | plain text |
| `postgres` (**dev only**) | server log | plain text |
| `keycloak` (**prod only**) | JVM/Quarkus log | plain text (multi-line stack traces) |
| `localstack` (**dev only**, feature 036) | request log | plain text, **high volume** |

`StructuredLogger.emit()` writes `{level, message, context, timestamp[, traceId, spanId][, details]}`
as `JSON.stringify(...)` + `\n` to **stdout** (`log`/`warn`/`debug`/`verbose`) or **stderr**
(`error`/`fatal`). Nothing ships those lines anywhere — they land in the container's
`json-file` log on the instance's ephemeral root EBS volume and are lost on container recycle.

Two consequences that shape every decision below:

1. The log lines are **already** the right shape. This feature does not need to change how logs
   are produced — only where they go. That is what makes a zero-application-change,
   zero-new-container design possible at all.
2. The set is **mixed-format** (FR-002a). Any mechanism that assumes JSON and errors on
   non-JSON — or that mangles JSON into text — is disqualified.

`deploy/aws/modules/app_instance/iam.tf` already grants the instance role
`logs:CreateLogGroup`/`CreateLogStream`/`PutLogEvents`/`DescribeLogStreams` **and**
`cloudwatch:PutMetricData` on `Resource: "*"`, with the comment "for the instance's own
operational visibility." Nothing on the instance uses any of it today — no agent is installed and
no log driver is configured. This feature is what makes that grant real, and Decision 5 tightens
it in the process.

---

## Decision 1: Collection mechanism — the Docker `awslogs` log driver

**Decision**: Each container in the compose set gets an explicit `logging:` block using Docker's
built-in **`awslogs` driver**, in **`mode: non-blocking`**, writing to a Terraform-created
CloudWatch log group. No agent process, no sidecar container, no new image.

```yaml
  core-api:
    image: ...
    logging:
      driver: awslogs
      options:
        awslogs-region: us-east-1
        awslogs-group: /landfall/dev/core-api
        awslogs-create-group: "false"
        tag: "{{.Name}}/{{.ID}}"
        mode: non-blocking
        max-buffer-size: 4m
```

**Rationale**, weighed on the three axes the spec cares about:

*Cost.* $0. The driver is part of the Docker daemon that 035 already installs in
`user_data.sh.tftpl`. It consumes no additional RAM beyond a small per-container buffer — which
matters on a **t4g.small with ~800MB of headroom** (035 Decision 1's sizing table). It
authenticates via the instance profile through IMDSv2, which 035 already requires
(`metadata_options.http_tokens = "required"`), so there is no credential to provision.

*Operational simplicity.* The `logging:` block lives in
`templates/docker-compose.yml.tftpl`, which 035 already renders into an SSM parameter and rolls
out to the **already-running** instance via `null_resource.redeploy_compose` (SSM Run Command).
So enabling log collection needs **no instance replacement and no new deploy mechanism** — it
rides a path that exists, is tested, and is documented in `deploy/aws/README.md`. Nothing new can
crash: there is no agent to fail, no sidecar whose death takes the stack with it.

*FR-002 (fields stay queryable).* This is the decisive axis. The driver sends each stdout/stderr
line verbatim as the CloudWatch event message. CloudWatch Logs **auto-discovers JSON-formatted
events** and exposes their top-level keys as first-class fields — so `level`, `message`,
`context`, `timestamp`, `traceId`, and `spanId` are individually filterable in Logs Insights
(`filter level = "error"`, `filter traceId = "abc..."`) and in metric-filter/subscription-filter
JSON patterns (`{ $.level = "error" }`). **No transform step is needed to satisfy FR-002/FR-003** —
the fields survive because `StructuredLogger` already emits one flat JSON object per line, which
is exactly the shape CloudWatch's discovery expects. Verifying this end-to-end against the real
`dev` environment is task **T020**, and it is the single most important acceptance check in this
feature: if it failed, the whole mechanism choice would have to be revisited.

*FR-002a (mixed formats).* Non-JSON lines from `billing`/`nats`/`valkey`/`postgres`/`keycloak`
are stored as plain `@message` text and remain full-text searchable — they simply have no
discovered fields. Nothing errors. The one accepted degradation: a multi-line Java stack trace
from Keycloak arrives as **one event per line** rather than one event per trace, because the
driver's `awslogs-multiline-pattern` cannot be set correctly for a mixed-format container set. See
Decision 8 for why this is accepted rather than solved.

**Alternatives considered:**

*The CloudWatch unified agent (`amazon-cloudwatch-agent`), tailing
`/var/lib/docker/containers/*/*-json.log`* — **rejected**. Three concrete problems, in order of
weight: (a) it is a **resident daemon** on a box with ~800MB of headroom, and its own footprint
(~50–100MB RSS) is real money against 035's deliberately tight instance sizing; (b) its natural
configuration also publishes **host metrics to the `CWAgent` custom-metric namespace**, which is
**$0.30/metric/month** — the exact category of recurring spend FR-010 defers and FR-004 forbids,
one config-file default away from happening by accident; (c) tailing the Docker log directory
gives you **container IDs**, not service names, so FR-008's "attributable to service" would need
a fragile regex over paths plus a lookup, versus the driver's per-service group name being simply
declared. It buys one thing the driver lacks (real multiline handling) — not worth those three
costs here.

*A Fluent Bit sidecar (`aws-for-fluent-bit`, or the `fluentd` log driver pointed at a local
Fluent Bit container)* — **rejected as the default, kept as the documented upgrade path.** It is
genuinely the most *capable* option: real parsing, multiline reassembly, pre-ingest redaction, and
— the interesting one for this feature — **pre-ingest sampling**, which is the correct lever if
log volume ever genuinely threatens the free tier. But it costs another container (~30–50MB) on
the same constrained instance, another image to pull and pin, another config file to render and
roll out, and a **new failure mode**: containers using the `fluentd` driver in its default
blocking mode fail to start if the collector isn't up yet, which would make log collection a
startup dependency of the entire application stack. Trading "logs might be slightly worse" for
"the app might not boot" is the wrong trade at this budget. Recorded here in 035's own Tier A /
Tier B idiom (its Decision 12 does the same for WAF): **Tier A = the `awslogs` driver (this
plan); Tier B = Fluent Bit, adopted only if measured volume forces sampling or redaction.**

*Application-side shipping (a CloudWatch transport inside `libs/observability`)* — **rejected on
two independent grounds**: it would violate this feature's infrastructure-only boundary
(Assumptions), and it would cover only the three Landfall services that use `StructuredLogger`,
missing `billing` and every adopted-infra container — failing FR-001 and SC-004 by construction.

---

## Decision 2: Log groups are Terraform-owned, one per environment × service

**Decision**: Log group name = **`/landfall/{environment}/{service}`** (e.g. `/landfall/dev/core-api`,
`/landfall/prod/keycloak`). Every group is declared as an `aws_cloudwatch_log_group` **resource in
Terraform** with an explicit `retention_in_days`. The log driver is configured with
**`awslogs-create-group: "false"`**. Log stream name = `{{.Name}}/{{.ID}}` (container name +
container ID) via the driver's `tag` option.

**Rationale**:

- **This is the single most important cost control in the feature.** A log group
  auto-created by the driver (`awslogs-create-group: "true"`) defaults to **retention = Never
  Expire**. That one default, unnoticed, converts "5GB of free storage" into a permanently growing
  bill. Declaring groups in Terraform with explicit retention makes unbounded retention
  *impossible to reach by accident*, and setting `create-group: false` means a typo'd group name
  fails **loudly** (the container's logs error out and are visible in `docker inspect`) instead of
  silently creating a fresh, never-expiring group.
- It also lets Decision 5 **drop `logs:CreateLogGroup` from the instance role** entirely — the
  instance never needs to create anything.
- **Environment in the path** satisfies FR-007/FR-008 unambiguously: a group name alone tells you
  which environment produced it, so `dev` and `prod` can never be confused while diagnosing (the
  spec's fifth edge case), and neither environment's Terraform state touches the other's groups.
- **Per-service groups rather than one group per environment**: retention in CloudWatch is a
  **per-group** setting, so per-service groups are what make Decision 4's two-tier retention
  possible at all (a chatty proxy can age out in 3 days while `core-api` keeps 7). Cross-service
  search is unaffected — Logs Insights queries **up to 50 log groups at once**, and the console
  accepts a `/landfall/dev/` prefix selection, so Story 1 scenario 2 ("only matching lines across
  all services in that environment, ordered by time") works directly.
- **Stream per container incarnation**: including `{{.ID}}` means a container restart starts a new
  stream, so a crash-loop is visible as a burst of short streams — a useful signal, free.

**Alternatives considered**: one group per environment with a stream per service — rejected, it
collapses retention to a single value for the whole environment and throws away the main volume
lever. One group for everything across both environments — rejected outright, it violates FR-007
(independent per environment) and FR-008 (attributable to environment).

---

## Decision 3: Volume estimate — the arithmetic ⚠️ AGENT DECISION — pending human review

Every number below is an **estimate**, not a measurement — `prod` is not deployed yet
(`deploy/aws/README.md`) and `dev` carries only reviewer/demo traffic. Task **T021** replaces this
table with measured `IncomingBytes` after two weeks of real data; the retention choice in
Decision 4 is deliberately sized with enough headroom to absorb being wrong by a factor of ~3.

**Per-event billed size.** CloudWatch bills each event as its message bytes **+ 26 bytes** of
overhead. A representative `StructuredLogger` line — six fields plus a `details` object — is
~200–400 bytes. **Use 350 bytes/event billed** throughout.

**Estimated steady-state lines/day, `dev`:**

| Container | lines/day | Basis |
|---|---|---|
| `caddy` | 20,000 | ~0.25 req/s averaged, dominated by bot/scanner traffic on a public IP, one access-log line each |
| `core-api` | 15,000 | request + audit + socket lifecycle logging, low real user traffic |
| `gateway` | 5,000 | |
| `openfga` | 2,000 | one line per authorization decision batch |
| `billing` | 500 | idle; webhook-driven only |
| `sandbox-worker` | 500 | idle; job-driven only |
| `postgres` | 500 | dev-only container; connection + checkpoint lines |
| `nats` | 200 | |
| `redis` (Valkey) | 100 | |
| **dev total** | **~43,800** | |

→ 43,800 × 350 B ≈ **15.3 MB/day** ≈ **0.46 GB/month** for `dev`.

**`prod`** is modelled as **5× dev's traffic** (a handful of real users versus none), **minus** the
dev-only `postgres` container (prod uses RDS, whose logs are deliberately not exported —
Decision 7), **plus** Keycloak (~1,000 lines/day):

- application tier: (23,500 − 500 `postgres`) × 5 = 115,000, + 1,000 Keycloak = **116,000 ln/day**
- edge/infra tier: 20,300 × 5 = **101,500 ln/day**
- **prod total ≈ 217,500 ln/day** × 350 B ≈ **76 MB/day** ≈ **2.3 GB/month**

**Combined ≈ 2.8 GB/month of ingest (dev 0.46 + prod 2.28) against the 5 GB/month always-free
ingest allowance — about 45% headroom.**

**The key finding: ingest is the binding constraint, not storage.** Storage (Decision 4) lands
near 0.9 GB against a 5 GB ceiling, while ingest lands at 2.8 GB against a 5 GB ceiling. This is
why FR-005's guard in Decision 6 alarms on **ingest rate** (`IncomingBytes`) and not on stored
volume — watching the wrong one would miss the actual risk entirely.

---

## Decision 4: Retention — two tiers, per environment ⚠️ AGENT DECISION — pending human review

| Tier | Groups | `dev` | `prod` |
|---|---|---|---|
| **Application** | `core-api`, `gateway`, `billing`, `sandbox-worker`, `openfga`, `postgres` (dev), `keycloak` (prod) | **7 days** | **14 days** |
| **Edge/infra** | `caddy`, `nats`, `redis` | **3 days** | **7 days** |

**Rationale**:

- **`prod` = 14 days (application tier)** because Landfall is an incident-response product: 14 days
  covers a full detect → investigate → postmortem cycle, which is precisely the window in which
  someone goes looking for a log line.
- **`dev` = 7 days** because 035 Decision 5 already establishes dev as explicitly disposable. A
  week is more than enough to debug something you are actively working on.
- **The edge tier is shorter because it is the volume, not the value.** `caddy` alone is ~46% of
  dev's estimated lines and is mostly bot-scan noise; `nats`/`redis` are near-silent but have no
  diagnostic value beyond "did it start". Giving them a shorter life is the cheapest available
  storage lever and costs nothing anyone will miss.

**The arithmetic** (uncompressed worst case — CloudWatch bills archived storage on *compressed*
bytes, and repetitive JSON typically compresses 5–10×, so real usage will be materially lower):

| | dev | prod |
|---|---|---|
| App tier | 23,500 ln/day × 350 B = 8.2 MB/day × **7** = **58 MB** | 116,000 ln/day × 350 B = 40.6 MB/day × **14** = **568 MB** |
| Edge tier | 20,300 ln/day × 350 B = 7.1 MB/day × **3** = **21 MB** | 101,500 ln/day × 350 B = 35.5 MB/day × **7** = **249 MB** |
| **Stored** | **~79 MB** | **~817 MB** |

**Combined steady-state storage ≈ 0.90 GB against the 5 GB free ceiling — ~82% headroom,
uncompressed.** Even if Decision 3's volume estimate is wrong by **3×**, storage lands at ~2.7 GB
and still fits.

Retention is expressed as a single Terraform variable — a map of service → days with a default —
so re-tuning after T021's real measurement is a one-line change per environment, not a redesign.

**Alternatives considered**: a uniform 30 days everywhere — rejected, it puts steady-state storage
at ~2.8 GB (56% of the ceiling) with no headroom for being wrong about volume, to buy retention
nobody asked for. 1 day everywhere — rejected, it would routinely age out data before anyone
finished investigating, failing SC-001. CloudWatch's **Infrequent Access** log class ($0.25/GB
ingest vs. $0.50/GB) — rejected: the always-free 5 GB tier applies to the **Standard** class, so
at our volume Standard-under-the-free-tier costs **$0** and IA would cost real money; IA also
drops metric-filter and subscription-filter support, which Decision 6 needs.

---

## Decision 5: IAM — tighten the write path, and add a scoped read path

**Decision**: Replace `app_instance/iam.tf`'s current broad `cloudwatch` policy with a
resource-scoped one, and add a **separate, human-facing read-only policy**.

*Write (instance role), narrowed:*

| Action | Resource | Change |
|---|---|---|
| `logs:CreateLogStream`, `logs:PutLogEvents` | `arn:aws:logs:{region}:{account}:log-group:/landfall/{env}/*:log-stream:*` | was `"*"` |
| `logs:DescribeLogStreams` | `arn:aws:logs:{region}:{account}:log-group:/landfall/{env}/*` | was `"*"` |
| ~~`logs:CreateLogGroup`~~ | — | **removed** — Terraform owns groups (Decision 2) |
| `cloudwatch:PutMetricData` | `"*"` (unchanged) | **left in place** — human decision, see below |

*Read (new, `landfall-logs-reader` IAM policy, attachable to a human/role — FR-003, SC-006):*
`logs:StartQuery`, `logs:StopQuery`, `logs:GetQueryResults`, `logs:DescribeLogGroups`,
`logs:DescribeLogStreams`, `logs:GetLogEvents`, `logs:FilterLogEvents` — scoped to
`log-group:/landfall/*`. Read-only: no `Put*`, no `Delete*`, no `PutRetentionPolicy`.

**Rationale**: 035 is explicit about least privilege (FR-011 there, and `iam.tf`'s own header
comment "exactly four grants, no wildcards beyond what's genuinely required"). Today's
`Resource: "*"` was a reasonable placeholder when nothing used it; now that the write path is
real, it can and should be scoped to the exact groups this environment owns — which also means
`dev`'s instance cannot write into (or enumerate) `prod`'s log groups, mirroring 035's
environment-isolation posture at the IAM layer.

**`cloudwatch:PutMetricData` is LEFT IN PLACE** ✅ **HUMAN DECISION (2026-07-31) — the agent
proposed removing it; the operator overruled that and kept the grant.**

The agent's original argument was: nothing on the instance calls it (no CloudWatch agent is
installed; no application code publishes metrics — verified by search), so removing it would be a
no-op today while structurally enforcing FR-010, and restoring it later would be a deliberate,
costed act.

The operator's decision is to **not touch working 035 infrastructure for a hypothetical**. This
keeps 039's IAM change strictly a *narrowing* of the log-write grant (still valuable: `Resource:
"*"` → this environment's own group ARNs) and leaves the metrics path open for whenever metrics
collection is actually specced.

**Residual risk, explicitly accepted**: FR-010 ("no metrics collection") is therefore enforced by
*intention and review*, not by IAM. A future change — or a misconfigured CloudWatch agent — could
publish **custom metrics at $0.30/metric/month** without hitting a permissions wall. The
compensating controls are (a) the twice-daily `cost_report` email, which surfaces any new spend
line within a day, and (b) 035's existing Budget Action at 100% of the $200 ceiling. Neither
*prevents* the charge; both make it visible quickly. If metrics ever do get built, that is the
moment to revisit whether this grant should be scoped rather than wildcard.

The read policy is created but **not attached to any principal** by Terraform — there is no
human IAM user in this account's Terraform state to attach it to. Attaching it is a documented
one-line operator step (quickstart.md), which keeps Terraform from inventing identities it
doesn't manage.

---

## Decision 6: The volume-spike guard — extend 035's machinery, don't duplicate it

**Decision**: Two complementary signals, both riding infrastructure that already exists. Neither
ever disables or throttles collection (FR-005, notification-only).

**(a) One CloudWatch alarm per environment** on the **`AWS/Logs` → `IncomingBytes`** metric,
summed across that environment's log groups with a metric-math expression, `period = 86400`
(1 day), publishing to **035's existing `landfall-budget-alerts` SNS topic**
(`data.terraform_remote_state.shared.outputs.sns_topic_arn` — the same output
`modules/budget/action` already consumes). That topic is already email-subscribed and already
confirmed, so this adds **zero new notification plumbing**, exactly as FR-005 requires.

Thresholds allocate the 5 GB/month free ingest deliberately, **holding back a reserve**:

| | Monthly allocation | Daily alarm threshold | Estimated actual (Decision 3) | Utilisation |
|---|---|---|---|---|
| `dev` | 1.0 GB | **34 MB/day** | 15.3 MB/day | 45% |
| `prod` | 3.0 GB | **100 MB/day** | 76 MB/day | 76% |
| **Incident reserve** | **1.0 GB** | *unallocated, deliberately* | — | — |

That 1.0 GB reserve is the direct, quantified answer to the spec's incident-surge edge case
(Decision 8) — it is headroom that exists *specifically* so a bad day has somewhere to go before
anything costs money.

*Cost: $0.* `AWS/Logs` metrics are AWS-provided (no custom-metric charge — and note this needs no
`cloudwatch:PutMetricData` anywhere, so it does not conflict with Decision 5), and CloudWatch's
always-free tier includes **10 alarms**; this feature uses 2.

**(b) Extend the existing `cost_report` Lambda** (`deploy/aws/modules/cost_report/lambda/index.js`)
with a "Log volume" section: a `cloudwatch:GetMetricData` call for month-to-date `IncomingBytes`
per environment, rendered beneath the existing month-to-date cost lines as
`dev 0.31 GB + prod 1.42 GB = 1.73 GB of 5 GB free-tier ingest (35%)`. This lands in the
operator's inbox **twice daily** on a delivery path that already works (SES domain verified,
EventBridge schedules live). That is what makes SC-003 "visible **before** a charge, not
discovered after" true in practice — an alarm fires only at the threshold, whereas the twice-daily
number shows the *trend* approaching it.

*Cost: effectively $0, disclosed honestly.* `GetMetricData` is $0.01 per 1,000 metrics requested;
60 invocations/month × ~12 metrics ≈ 720 metrics ≈ **$0.007/month**. This is the only genuinely
new recurring charge in the entire feature. It is below the cent, well inside FR-004's "$0
additional recurring cost under normal traffic" as a practical matter — but it is recorded rather
than rounded away, because a budget feature that hides a rounding error is not trustworthy.

**Alternatives considered**: a **metric filter** counting error-level events — rejected as the
*volume* guard (metric filters create **custom metrics**, $0.30/metric/month — the exact FR-010
category), though it remains the obvious tool if someone later wants error-rate alerting and is
willing to pay for it. A second AWS Budget scoped to the CloudWatch service — rejected: budgets
track **dollars**, and the whole point here is to alarm while the dollar figure is still exactly
$0.00, which a cost budget structurally cannot do. A new SNS topic — rejected, it would duplicate
035's and require a second email confirmation, contradicting FR-005's "reuse existing machinery".

---

## Decision 7: `dev` vs `prod` differences

| | `dev` | `prod` |
|---|---|---|
| Retention (app / edge) | 7 d / 3 d | 14 d / 7 d |
| Ingest allocation (alarm) | 1 GB/mo (34 MB/day) | 3 GB/mo (100 MB/day) |
| `postgres` log group | **yes** (containerized DB, 035 Decision 5) | no (RDS) |
| `keycloak` log group | no (035 Decision 0) | **yes** |
| `localstack` sandbox | **excluded from collection** (FR-001) | n/a (no sandbox) |
| RDS log export to CloudWatch | n/a | **deliberately OFF** |

Two of these are decisions rather than consequences:

**The 036 LocalStack sandbox container is excluded** — it keeps the default `json-file` driver and
ships nowhere. It is a deliberately public, unauthenticated endpoint (035/036 rate-limit it at
Caddy precisely because anyone can hit it), so its log volume is **attacker-controlled** — the one
thing that must never be wired to a metered service. Its logs also say nothing about Landfall's
own health. Excluding it removes the single largest uncontrolled ingest risk in the environment
for zero diagnostic loss. Caddy's own access log still records every request *to* the sandbox, so
abuse remains visible.

**RDS log export stays off in prod** (`enabled_cloudwatch_logs_exports` untouched). Postgres logs
at default settings are low-volume, but a single `log_statement`/`log_min_duration_statement`
change turns them into the largest source in the account — an unbounded risk sitting behind an
innocuous parameter-group edit. Out of scope, recorded as a knob a human may turn deliberately.

---

## Decision 8: The incident-surge edge case, answered concretely

The spec's sharpest edge case: *what if an incident's own error-log surge is what pushes toward
the ceiling, exactly when logs matter most?* Four independent properties make this safe:

1. **Exceeding the free tier does not drop logs — it bills.** CloudWatch Logs charges $0.50/GB of
   Standard-class ingest beyond the free 5 GB; it does not throttle or discard. So the worst-case
   failure mode is a **small bill, never lost diagnostics**. Quantified: a **10× surge in prod for
   a full day** = 760 MB in 24h ≈ 0.6 GB over allocation ≈ **$0.30**. Three consecutive such days
   ≈ **$0.90**. That is the correct trade, and it is why FR-004 is scoped to *normal* traffic.
2. **Nothing auto-throttles** (FR-005, Decision 6). The alarm notifies a human; no automation
   sheds load. The only automatic action in the account remains 035's $200 Budget Action, which
   stops the **instance** — halting log *production* and the application together, so there is no
   state in which the app runs blind.
3. **Retention is time-based, so a surge never evicts recent data.** CloudWatch expires by age,
   not by size — a burst cannot push out the lines written next to it. The recency bias the spec
   asks for is structural, not something that needs enforcing.
4. **The 1.0 GB monthly reserve** (Decision 6) exists for exactly this and absorbs roughly a
   **13× single-day prod surge**, or a sustained 30% elevation for a month, before the first cent.

---

## Decision 9: Metrics remain deferred — what a future spec would have to decide

Recorded per FR-010 so the deferral is a documented decision rather than an omission. **Nothing
below is designed or built here.** A future metrics spec must resolve, at minimum:

- **The cost cliff.** CloudWatch **custom metrics cost $0.30/metric/month**, and the free tier
  covers only 10. A modest per-service RED dashboard (rate/errors/duration × 4 services × a few
  dimensions) is dozens of metrics — plausibly $10–40/month, i.e. it changes 035's ~$36/month
  fixed cost by a material fraction. This is precisely why it is separated from logs: logs are
  free at this scale and metrics are structurally not.
- **The cheaper alternatives that only exist for metrics**: an Amazon Managed Prometheus /
  self-hosted Prometheus + Grafana pair (constitution Principle I explicitly names
  Prometheus/Grafana as the adopted self-observability stack — so a metrics spec must justify
  *not* using it), versus CloudWatch metric filters derived from the logs this feature now
  collects, versus OTLP export from the OpenTelemetry SDK **already initialized** in every
  service's `main.ts` (`initTelemetry`) and currently exporting nowhere.
- **Whether the single-instance topology can host it at all** — Prometheus + Grafana on a
  t4g.small with ~800MB headroom is not obviously possible, which may make the metrics decision
  contingent on the Kubernetes migration 035 already anticipates.

The one thing this feature does to help: **traces and logs are already correlated**
(`traceId`/`spanId` on every structured line, queryable per Decision 1), so a future
metrics/tracing backend inherits a working join key rather than needing to retrofit one.

---

## Estimated cost

| Item | dev | prod | Note |
|---|---|---|---|
| CloudWatch Logs ingest | 0.46 GB/mo | 2.28 GB/mo | Combined 2.8 GB of the **5 GB/mo always-free** allowance |
| CloudWatch Logs storage | ~79 MB | ~817 MB | Combined 0.90 GB of the **5 GB always-free** allowance (uncompressed worst case) |
| CloudWatch alarms | 1 | 1 | 2 of the **10 always-free** alarms |
| `AWS/Logs` metrics | — | — | AWS-provided, not custom metrics — **$0** |
| `GetMetricData` (cost-report Lambda) | shared | shared | ~**$0.007/mo** — the only new charge, disclosed not rounded away |
| **Total new recurring cost** | | | **< $0.01/month** |

**Not free, and worth stating plainly**: **CloudWatch Logs Insights queries cost $0.005 per GB
scanned** and are **not** in the always-free tier. At this feature's storage volume a query
scanning an entire environment's retained logs costs well under a cent, and the console's default
time-range narrowing keeps typical queries far smaller. But it is a **usage-driven** charge, not a
fixed one: a script polling Logs Insights in a loop over wide time ranges could run up a real
bill. Mitigations: the retention caps in Decision 4 bound the maximum scannable volume per query
(~0.9 GB combined ⇒ ~$0.005 for the worst possible single query), and the existing $200 Budget
Action remains the account-wide backstop. Documented in quickstart.md as an operator caution.
