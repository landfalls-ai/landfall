# Contract: Log Group Naming, Field Schema, and Queries

**Status**: authoritative. This feature has no HTTP API, so its published contract is the
**naming convention, the guaranteed queryable field set, and the canned queries** that other
work depends on — the infra analogue of 035's `contracts/endpoints.md`.

Anything that later reads these logs — a future metrics spec (research.md Decision 9), a log-viewer
UI, an alerting rule, or the diagnosis agent reading Landfall's own telemetry — depends on this
document, not on implementation details.

---

## 1. Log group names

```
/landfall/{environment}/{service}
```

- `{environment}` ∈ `dev` | `prod` — matches 035's `var.environment` exactly.
- `{service}` = the docker-compose service key (`core-api`, `gateway`, `billing`,
  `sandbox-worker`, `openfga`, `postgres`, `keycloak`, `caddy`, `nats`, `redis`).

**Guarantees:**

| | |
|---|---|
| G1 | A group name alone identifies **both** the environment and the service (FR-007, FR-008). |
| G2 | Groups are **created by Terraform** with explicit retention. The log driver runs with `awslogs-create-group: "false"`, so no group is ever auto-created with the default *never-expire* retention. |
| G3 | `/landfall/dev/*` and `/landfall/prod/*` are managed by **separate Terraform states** and separate IAM scopes; neither environment's instance can write to the other's. |
| G4 | `/landfall/*/localstack` **does not exist** and must not be created — the feature-036 public demo sandbox is deliberately excluded (FR-001, research.md Decision 7). |

**Full group list**: see `data-model.md` → *Log Group* (9 in dev, 9 in prod — ten distinct names,
with `postgres` dev-only and `keycloak` prod-only).

## 2. Log stream names

```
{container-id}                        e.g.  3f2a9c1b8e4d0a7b...
```

The driver's **default** stream name (the container id). Each container incarnation gets its own
stream, so a restart or crash-loop appears as a sequence of short-lived streams. Streams are
transient and are not Terraform-managed.

> ⚠️ **Do not add `tag: "{{.Name}}/{{.ID}}"` to the logging options.** It looks like an obvious
> readability win — it prefixes the stream with the human-readable container name — and it is what
> this contract originally specified. It cannot work here: the whole compose body is stored in an
> **SSM Parameter Store** parameter, and SSM rejects any value containing `{{ }}`, which it parses
> as a nested-parameter reference:
>
> ```
> failed to satisfy constraint: Parameter value can't nest another parameter.
> Do not use "{{}}" in the value.
> ```
>
> This surfaces only at `terraform apply` — `validate` and `fmt` both pass — so it will not be
> caught by a plan. Nothing depends on the stream name: per **C1** below, severity is read from the
> `level` field and never from the stream, and every service already has its own log *group*, which
> is what identifies it.

## 3. Guaranteed queryable fields

For any container using `libs/observability`'s `StructuredLogger` — today `core-api`, `gateway`,
`sandbox-worker` — CloudWatch's JSON discovery exposes these as first-class, filterable fields:

| Field | Type | Presence |
|---|---|---|
| `level` | `log` \| `error` \| `warn` \| `debug` \| `verbose` \| `fatal` | always |
| `message` | string | always |
| `context` | string | always in practice (set by `createLogger('<service>')`) |
| `timestamp` | ISO-8601 string | always |
| `traceId` | hex string | when an OpenTelemetry span is active |
| `spanId` | hex string | when an OpenTelemetry span is active |
| `details.*` | any | when extra arguments were logged |

Plus CloudWatch's own always-present fields: `@timestamp` (ingestion time), `@message` (the raw
line), `@logStream`, `@log`.

**Contract notes:**

- **C1 — Severity comes from the `level` field, never the OS stream.** `error`/`fatal` go to
  stderr and everything else to stdout, but the driver merges both into one stream. Filtering by
  stream would silently miss levels.
- **C2 — Use `@timestamp` for ordering, `timestamp` for truth.** `@timestamp` is CloudWatch's
  ingestion time; the record's own `timestamp` is when the application emitted it. They differ by
  the delivery lag (typically seconds).
- **C3 — Non-JSON emitters have none of these fields.** `billing`, `nats`, `redis`, `postgres`,
  `keycloak`, and Caddy's non-access output are full-text searchable via `@message` only
  (FR-002a). `billing` is expected to gain structured logging as a follow-up (spec Assumptions);
  when it does, it inherits this contract with no collection-side change.
- **C4 — Multi-line records split.** A JVM stack trace from Keycloak becomes one record per line
  (research.md Decision 1). Search for the exception class, then widen the time window.

## 4. Canned queries

CloudWatch Logs Insights. Each maps to a specific spec requirement, and together they are the
executable form of Story 1's acceptance scenarios.

**Q1 — Errors across all services in an environment** *(FR-003: service + severity + time)*
Select all `/landfall/dev/*` groups, set the time range, then:

```
fields @timestamp, @log, context, level, message
| filter level in ["error", "fatal"]
| sort @timestamp desc
| limit 200
```

**Q2 — Follow one distributed trace across services** *(Story 1 scenario 3)*

```
fields @timestamp, @log, context, level, message, spanId
| filter traceId = "4bf92f3577b34da6a3ce929d0e0e4736"
| sort @timestamp asc
```

**Q3 — One service, one time window, all severities** *(SC-001)*
Select only `/landfall/dev/core-api`:

```
fields @timestamp, level, context, message, details
| sort @timestamp desc
| limit 500
```

**Q4 — Error rate by service** *(triage — which service is unhappy)*

```
stats count(*) as errors by @log
| filter level in ["error", "fatal"]
| sort errors desc
```

**Q5 — Full-text search across JSON and plain-text emitters alike** *(FR-002a)*

```
fields @timestamp, @log, @message
| filter @message like /ECONNREFUSED/
| sort @timestamp desc
```

**Q6 — Confirm every expected group is receiving data** *(SC-004)*

```
stats count(*) as records, latest(@timestamp) as last_seen by @log
| sort records desc
```
Expect 9 rows in `dev`, 9 in `prod`, and **no** `localstack` row (G4).

> **Cost caution.** Logs Insights bills **$0.005 per GB scanned** and is **not** in the always-free
> tier. Retention caps the worst case (~0.9 GB combined ⇒ ~$0.005 for the largest possible single
> query), but always narrow the time range, and never poll Insights from a script over wide ranges.
> See research.md → *Estimated cost*.

## 5. Delivery semantics

| | |
|---|---|
| D1 | **Best-effort, not guaranteed.** The driver runs `mode: non-blocking` with a bounded buffer; under sustained backpressure or a CloudWatch outage, buffered records are **dropped rather than blocking the application**. This is deliberate — spec Edge Cases accepts best-effort delivery, and the alternative (blocking mode) would let a logging failure stall the app. |
| D2 | **Typical visibility lag: seconds.** Story 1 scenario 1 ("a few minutes pass") is comfortably satisfied. |
| D3 | **Logs from a container that dies mid-write may be lost.** Explicitly accepted in spec Edge Cases. |
| D4 | **Exceeding the free tier bills; it does not drop.** Overage is $0.50/GB of Standard-class ingest, so the failure mode is a small bill, never lost diagnostics (research.md Decision 8). |

## 6. Stability

Changes to §1 (group naming) or §3 (field set) are **breaking** for anything built on this
contract and must be versioned in a follow-up spec. Retention values (§`data-model.md`) and alarm
thresholds are **tuning parameters**, expected to change after real measurement (task T021), and
are explicitly *not* part of the stable contract.
