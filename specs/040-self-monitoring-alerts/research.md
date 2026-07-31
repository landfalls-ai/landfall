# Phase 0 Research: Landfall Monitors Its Own Infrastructure

**Feature**: `040-self-monitoring-alerts` | **Date**: 2026-07-31

Fifteen decisions (0–14). Decisions 1–5 are the security core (US2/FR-005/FR-006) and are the ones
a reviewer should read first. Decision 12 is the honest accounting of what US3 cannot do.

---

## Decision 0 — Delivery mechanism: SNS HTTPS subscription, not polling

**Decision**: The `landfall-combined-alerts` SNS topic (owned by `deploy/aws/modules/budget/`,
created by 035, already carrying 039's log-ingest alarms) gains a **second subscription** of
protocol `https` pointing at `https://api-dev.landfalls.ai/triggers/aws-sns`. The existing
`email` subscription is untouched (FR-010).

**Rationale**: SNS→HTTPS is push, needs no credentials stored in Landfall, needs no polling loop,
and costs $0 (SNS's first 1M publishes/month are free; HTTP deliveries are billed at
$0.60/million — at a handful of alarms per month this rounds to zero). Terraform already owns the
topic, so adding a subscription is a three-line resource in an existing module.

**Alternatives considered**:

| Option | Rejected because |
|---|---|
| **SQS queue + a poller in core-api** | Needs long-lived AWS credentials in core-api, a polling loop (a new always-on cost/complexity), and an IAM principal with `sqs:ReceiveMessage`. Buys at-least-once + ordering guarantees we do not need — SNS already gives at-least-once, and Decision 3 handles the duplicates. |
| **EventBridge rule → API destination** | EventBridge API Destinations *can* attach an `Authorization` header (which would have solved Decision 2 elegantly), but it is a paid feature ($0.20/M invocations plus connection management), adds a second alerting path parallel to the one 035/039 already built, and would leave the topic's email subscription as the only consumer of the existing path. Recorded as the upgrade if header-based auth ever becomes mandatory. |
| **Lambda subscriber that calls Landfall's authenticated `POST /triggers`** | This *would* let us reuse feature 011's ingest token verbatim (the Lambda can hold the token in SSM and set the header). Genuinely attractive. Rejected because it adds a deployable unit, an IAM role, a build/packaging step and a cold-start failure mode to relay a payload the endpoint could verify itself — and because the resulting trust boundary is *weaker*, not stronger: it degrades to "whoever holds the bearer token", losing the cryptographic proof of origin that FR-005 actually asks for. Recorded as the fallback if `sns-validator` (Decision 4) proves unmaintainable. |
| **Poll CloudWatch `DescribeAlarmHistory` only, no webhook** | This is real-time-blind (best case a polling-interval delay) and is exactly what Decision 12 already uses as the *reconciliation* mechanism. As the primary path it would mean Landfall only learns of an alarm when Landfall is up and polling — the worst possible property for this feature. Kept as the safety net, not the primary. |

---

## Decision 1 — Feature 011's ingest token is NOT sufficient. It is replaced, not layered on.

This is the question the spec's Assumptions flagged for planning. The answer is **no**, for two
independent reasons, either of which alone is decisive.

**Reason A — mechanical.** SNS HTTPS subscriptions **cannot set custom request headers**. There is
no `Authorization` header on an SNS delivery, full stop. Feature 011's `IngestTokenGuard`
(`apps/core-api/src/triggers/ingest-token.guard.ts`) reads `request.headers['authorization']` and
rejects anything else with a uniform 401. To use it, the secret would have to move into the URL —
a path segment or query parameter. That is unacceptable here for a concrete, *newly created*
reason: **feature 039 now ships Caddy's access logs to CloudWatch Logs**, so a secret in the URL
would be written in plaintext into a log group with 3-day retention, into SNS's own delivery-status
records, and into the subscription's `Endpoint` attribute visible to anyone with
`sns:GetSubscriptionAttributes`. A bearer token that is logged in three places is not a secret.

**Reason B — semantic, and the more important one.** FR-005 does not say "authenticate the
caller". It says the system MUST authenticate that the alert *genuinely originated from the
platform's own alert channel*. A bearer token proves only that the sender knows a string. It
cannot distinguish "AWS SNS published this on our topic" from "someone who once read a log line
replayed it". The property FR-005 asks for is **proof of origin**, and only AWS's own message
signature over the message body provides it.

**Decision**: this feature adds a **new endpoint with a new guard** —
`POST /triggers/aws-sns`, guarded by `SnsSignatureGuard` — and **does not** present or accept an
ingest token. Feature 011's `POST /triggers` and its token are untouched and keep working exactly
as they do today for Datadog-style webhooks.

**What is still reused from 011/002** (so this is an extension of that path in every sense that
matters, not a parallel stack):

- The **downstream pipeline** verbatim: `IncidentsService.create()` → `appendSystemEvent()` with
  `incident.triggered` (seq 0) + `severity.proposed` (seq 1), same `NormalizedTrigger` shape,
  same `TriggerResult` return type.
- `normalizeCloudWatch()` from `apps/core-api/src/triggers/normalize.ts` — the CloudWatch-alarm
  parser 002 already wrote, extended (Decision 8) rather than re-written.
- The **audited-rejection pattern** from `IngestTokenGuard` (`audit.record({ action:
  'trigger.rejected', outcome: 'denied' })`), with a `selfmon.*` action family — satisfying FR-009
  through the exact mechanism 011 already established.
- The `TriggerSource` vocabulary in `libs/contracts` (`'cloudwatch'`), unchanged.

**Consequence to accept**: two authenticated ingest surfaces now exist with different auth models.
That is the correct outcome — they authenticate genuinely different things — but it must be
documented so a future reader does not "unify" them and silently weaken one. `contracts/sns-ingest.md`
states this explicitly.

---

## Decision 2 — Endpoint identity: a fixed, guessable public path. No secret in the URL.

**Decision**: `POST /triggers/aws-sns` — a fixed, documented, publicly known path. **No** secret
path segment, **no** query-string token.

**Rationale**: The obvious "defence in depth" move is a capability URL —
`/triggers/aws-sns/<32-random-hex>` — so internet scanners are rejected before any cryptography
runs. It was seriously considered and rejected, because it reintroduces exactly the leak from
Decision 1 Reason A (Caddy access logs → CloudWatch, SNS subscription attributes) while providing
security that the ordered check pipeline already provides for free. The cheap pre-filter it was
meant to buy is delivered instead by check order (Decision 5): a scanner's request is rejected at
step 2 or 4 — a header test and a string comparison — with **zero** network I/O, zero crypto, and
zero database access. A secret path would save nothing measurable and would create a real secret
with no rotation story.

**Alternative considered**: mTLS between SNS and Caddy. SNS does not support client certificates.
Dead end, recorded for completeness.

---

## Decision 3 — Signature verification: the full algorithm, spelled out

This is the core of US2. It is written out completely so it cannot be hand-waved at implementation
time.

### 3.1 What SNS sends

Every SNS HTTPS delivery is a JSON body plus three headers:

```
x-amz-sns-message-type: Notification | SubscriptionConfirmation | UnsubscribeConfirmation
x-amz-sns-message-id:   <uuid>
x-amz-sns-topic-arn:    arn:aws:sns:us-east-1:<acct>:landfall-combined-alerts
```

Body fields (a `Notification` carries the first set; the two `*Confirmation` types replace
`Subject`/`UnsubscribeURL` with `Token`/`SubscribeURL`):

`Type`, `MessageId`, `TopicArn`, `Subject` (optional), `Message`, `Timestamp`,
`SignatureVersion`, `Signature`, `SigningCertURL`, `UnsubscribeURL` |
`Token`, `SubscribeURL`.

**Note**: the headers are *not* trustworthy — they are attacker-settable. Every check below reads
the **body**. The headers are used only as a zero-cost pre-filter (Decision 5, step 2).

### 3.2 The canonical string-to-sign

Field name and value, each followed by `\n`, in **exactly this order** (SNS's specified order —
alphabetical over the included fields, with optional fields omitted entirely rather than sent
empty):

- For `Type = Notification`:
  `Message`, `MessageId`, `Subject` *(only if present in the body)*, `Timestamp`, `TopicArn`, `Type`
- For `Type = SubscriptionConfirmation` or `UnsubscribeConfirmation`:
  `Message`, `MessageId`, `SubscribeURL`, `Timestamp`, `Token`, `TopicArn`, `Type`

i.e. `"Message\n" + msg.Message + "\n" + "MessageId\n" + msg.MessageId + "\n" + …`.

Getting the `Subject`-only-if-present rule wrong is the single most common implementation bug (it
produces "signature invalid" for every alarm that has a subject and none that doesn't); it is
called out in the contract and in a unit test.

### 3.3 Verification

`Signature` is base64. `SignatureVersion` `"1"` means `RSA-SHA1`; `"2"` means `RSA-SHA256`.
Verified with `node:crypto`'s `createVerify(alg).update(canonicalString, 'utf8').verify(publicKey,
signature, 'base64')`, where `publicKey` is extracted from the PEM certificate fetched from
`SigningCertURL`.

**We require `SignatureVersion === "2"` and reject `"1"`.** SHA-1 is not acceptable for a new
trust boundary in 2026. This requires a Terraform change: `aws_sns_topic.budget_alerts` gains
`signature_version = 2`, which makes SNS sign *all* messages on that topic with SHA-256. This is
backward-compatible with the email subscription (email is not signature-verified by the
recipient). **Ordering matters**: the Terraform change must be applied *before* the HTTPS
subscription is enabled, or the first delivery will be a v1 message the endpoint rejects.

### 3.4 The `SigningCertURL` trap

This is where naive implementations get owned. `SigningCertURL` is **attacker-controlled input**
inside the very message being verified. An attacker forges a message, signs it with *their own*
key, and sets `SigningCertURL` to a certificate they host. A verifier that fetches whatever URL it
is given and checks the signature against it will happily "verify" the forgery.

**Mitigation, both halves required:**

1. **Host allow-list, anchored.** The URL must parse as `https:` with hostname matching
   `^sns\.us-east-1\.amazonaws\.com$` — the exact region, anchored at both ends, hostname compared
   after `new URL()` parsing (never a substring/`includes()` test, and never against the raw
   string). Note what this rejects that a loose pattern would not:
   `https://sns.us-east-1.amazonaws.com.evil.tld/…`, `https://evil.tld/?x=sns.us-east-1.amazonaws.com`,
   `https://user:pass@evil.tld/`, and `http://` of any form. The path must also end in `.pem`.
2. **Topic ARN pin** (Decision 3.5) — because a *valid AWS signature* proves only "some AWS SNS
   topic published this", and anyone with an AWS account can create a topic and have AWS sign
   their message. Without the ARN pin, signature verification is close to worthless here.

The fetch itself: HTTPS with default certificate-chain validation **on**, 3-second timeout,
response size capped at 16 KB, result cached in-process (keyed by URL, TTL 24h, max 8 entries).
Because the URL is already constrained to one hostname, the cache is effectively a single entry
and the endpoint cannot be used to make Landfall issue arbitrary outbound requests (an SSRF
primitive the naive version would hand over for free).

### 3.5 Topic ARN pin

`body.TopicArn` must **string-equal** a configured `SELFMON_SNS_TOPIC_ARN`. Not a prefix match,
not a suffix match, not "contains `landfall`". Configured per environment from the Terraform
output `data.terraform_remote_state.shared.outputs.sns_topic_arn`. If unset, the endpoint returns
503 and audits — it never falls open.

### 3.6 Timestamp freshness

`body.Timestamp` must parse as RFC3339 and be within **1 hour** of now (both directions, so clock
skew in either direction is tolerated symmetrically). This bounds replay of a captured genuine
message; the `MessageId` dedup (Decision 6) is the primary defence and this is the backstop that
keeps the dedup table's useful window finite. One hour is chosen over 15 minutes because SNS's
HTTP delivery-retry policy can legitimately span tens of minutes.

---

## Decision 4 — Use AWS's own `sns-validator` package, wrapped

**Decision**: Adopt **`sns-validator`** (`^0.3.5`, the official
`github.com/aws/aws-js-sns-message-validator`) as the crypto/canonicalization core, wrapped by a
thin, Promise-returning `verifySnsEnvelope()` in `libs/self-monitoring` that adds every check the
package does *not* do.

**Rationale (Principle I — buy/adopt over build)**: message canonicalization is exactly the kind of
fiddly, security-critical, easy-to-get-subtly-wrong code that should not be hand-written. AWS
publishes a validator; it handles the `Subject`-only-if-present rule, both signature versions, the
cert fetch and the PEM parse.

**What the package does NOT do, and our wrapper therefore must**:

| Gap | Our wrapper adds |
|---|---|
| Default host pattern is `^sns\.[a-zA-Z0-9\-]{3,}\.amazonaws\.com(\.cn)?$` — **any** region, **including the China partition** | Pass our own anchored, region-pinned pattern via the constructor's first argument (Decision 3.4) |
| Accepts `SignatureVersion` `1` and `2` | Reject `1` before calling the validator (Decision 3.3) |
| No topic-ARN check | Explicit string equality (Decision 3.5) |
| No timestamp freshness check | ±1h window (Decision 3.6) |
| Callback-style API, no timeout on the cert fetch | Promisified, with an `AbortSignal.timeout(3000)` and a bounded in-process cert cache (Decision 3.4) |
| No replay/dedup concept | Decision 6 |

**Alternative considered and kept documented**: a ~40-line hand-rolled verifier using `node:crypto`
only. `research`-level pseudocode is in `contracts/sns-ingest.md` §4 precisely so the dependency is
*replaceable* — `sns-validator` is a small, low-velocity package and if it ever becomes a supply-chain
concern the swap is one file. **Implementation-time check**: confirm the package resolves and its
constructor signature is `new MessageValidator(hostPattern, encoding)` before building on it; if it
does not, fall back to the documented hand-rolled path and record that in the task.

### 4.1 IMPLEMENTATION-TIME OUTCOME (T003, 2026-07-31): the fallback was taken

`sns-validator@0.3.5` was fetched and read line-by-line before any code was written. The
constructor check **passes** (`function MessageValidator(hostPattern, encoding)`), but three of
`contracts/sns-ingest.md` §3's **mandatory** rules are structurally unreachable through the
package, because the whole cert-handling path lives in private module-level closures with no
injection point:

| Contract rule (mandatory) | `sns-validator@0.3.5` reality |
|---|---|
| §3.1 "Parse with `new URL()`. Never regex or substring-test the raw string." | `validateUrl()` uses the deprecated `url.parse()` and tests `parsed.host` (which carries the port) against the pattern |
| §3.6 cert fetch with `AbortSignal.timeout(3000)` and a **16 KB response cap** | `getCertificate()` is a bare `https.get` with **no timeout and no size cap** — a slow-loris or multi-GB response on the cert host stalls/roasts the request |
| §3.7 cert cache "max 8 entries, 24h TTL" | module-level `var certCache = {}` — **unbounded and never expiring**, for the process lifetime |

Rules 3.2–3.5 (https, anchored host, `.pem`, no embedded credentials) can be layered on top; these
three cannot. Since the endpoint is public and unauthenticated by URL, an uncapped, untimed
outbound fetch is exactly the availability hole the check-order design (Decision 5) exists to
avoid — so wrapping the package would have meant shipping a contract violation.

**Therefore**: the pre-documented fallback in `contracts/sns-ingest.md` §4.1 was implemented —
`libs/self-monitoring/src/verify.ts`, ~40 lines of `node:crypto`, with the canonical-string builder
in `canonical.ts` and the cert fetch/cache in `cert.ts`. No new runtime dependency was added. This
is not a rejection of Principle I (buy-over-build): AWS's own field order and the exact rule set
are still the specification being implemented — they are simply implemented against
`crypto.createVerify('RSA-SHA256')` directly rather than through a wrapper that would have to be
fought. `sns-validator` remains the reference implementation the unit tests were written against.

---

## Decision 5 — Check order: reject cheaply, reject early

The pipeline is ordered by *cost ascending* and *selectivity descending*, so that neither a random
scanner nor a deliberate flood can make the endpoint do expensive work. Full table in
`contracts/sns-ingest.md`; the ordering rule is the decision:

| # | Check | Cost | Fails with |
|---|---|---|---|
| 1 | `@Throttle` 30/min per IP (+ Caddy 60/10s, + global 300/min) | ~0 | 429 |
| 2 | `x-amz-sns-message-type` header present and one of the 3 known values | ~0 | 400 |
| 3 | Zod-parse the envelope (FR-008: malformed → clean reject, no partial state) | ~0 | 400 |
| 4 | `TopicArn` string-equals the configured ARN | ~0 | 401 |
| 5 | `SignatureVersion === '2'` | ~0 | 401 |
| 6 | `Timestamp` within ±1h | ~0 | 401 |
| 7 | `SigningCertURL` host/scheme/path allow-list | ~0 | 401 |
| 8 | Cert fetch (cached) + RSA-SHA256 verify | network + crypto | 401 |
| 9 | `MessageId` replay check | 1 DB read | 200 (no-op) |
| 10 | Alarm allow-list match | ~0 | 200 (recorded, ignored) |
| 11 | Episode dedup + create/append | DB write | 201/200 |

**The load-bearing property**: steps 1–7 are pure in-process work. An unauthenticated flood
reaches step 8 only if the attacker already knows the exact topic ARN, and reaches step 9 only if
they can forge an AWS signature. Every rejection at steps 2–7 costs one string comparison.

---

## Decision 6 — Idempotency and dedup: two different keys for two different problems

These are frequently conflated. They are separate, and both are required.

### 6.1 Delivery dedup — key: `MessageId` (FR-006, "replayed notifications")

SNS is at-least-once **by design**; the same message can arrive twice with the identical
`MessageId`. The key is `body.MessageId` (a UUID, stable across SNS's own retries).

**Mechanism**, zero schema change: before processing, query `timeline_events` in the
self-monitoring org for any event whose `payload->>'snsMessageId'` equals this `MessageId`. A hit
→ return **200 with `{"status":"duplicate"}`** and stop. Returning 2xx is mandatory: a non-2xx
makes SNS retry, turning a duplicate into a retry storm.

The 1-hour freshness window (Decision 3.6) bounds how far back this query ever needs to look, so
it is a `WHERE occurred_at > now() - interval '2 hours'` scan of a tiny table.

**Race**: two identical deliveries in flight simultaneously. Handled by 6.3.

### 6.2 Episode identity — key: `alarmKey` (FR-003, FR-013)

An **episode** is one continuous period of an alarm being a live concern. The mapping the spec
demands ("repeat and recovery notifications for one alarm episode produce exactly one incident",
SC-003; "a flapping alarm must not create an incident per state transition", FR-013) falls out of
one definition:

> **`alarmKey` = the alarm's `AlarmArn`** (globally unique; embeds partition, region, account and
> alarm name). For AWS Budgets messages, which have no ARN, `alarmKey =
> `budget:<budget-name>:<threshold-percent>``.
>
> **An episode is open exactly as long as the incident carrying that `alarmKey` is not
> human-resolved.** It ends when a human sets the incident's status to `resolved`/`closed`, not
> when the alarm returns to OK.

Consequences, each mapping to a spec requirement:

| Situation | Behaviour | Requirement |
|---|---|---|
| First `OK → ALARM` | New incident created, `selfmon.marked` + `selfmon.alert.raised` | FR-001 |
| Repeat `ALARM` notification, incident still open | `selfmon.alert.raised` appended to the **existing** incident. No new incident. | FR-003, SC-003 |
| `ALARM → OK` | `selfmon.alert.recovered` appended. **Status untouched** — no `status.changed` event is written, so nothing auto-closes. | FR-004 |
| Flap `ALARM→OK→ALARM→OK…` | Every transition appends to the same open incident. One incident, N timeline entries — which is also the *diagnostically useful* rendering of a flap. | FR-013 |
| Human resolves, alarm fires again later | New episode → new incident. Correct: a human asserted "handled" and it came back. | FR-003 (only *open* incidents suppress) |

**Lookup**: `timeline_events WHERE type = 'selfmon.marked' AND payload->>'alarmKey' = :key`,
joined to `incidents` on `incident_id`, filtered to `status NOT IN ('resolved','closed','archived')
OR status IS NULL`, newest first. `Incident.status` is a real denormalized column, so this is an
indexed-ish join over a table containing only self-monitoring markers. At the volumes this feature
produces (single-digit rows per month) no new index is warranted; `contracts/sns-ingest.md` records
~10k self-monitoring incidents as the threshold at which a partial index on
`(payload->>'alarmKey')` should be added.

### 6.3 The concurrency guard

Both lookups above are read-then-write and therefore racy under concurrent delivery. Serialized
with a Postgres **transaction-scoped advisory lock** taken on the alarm key at the top of the
processing transaction:

```sql
SELECT pg_advisory_xact_lock(hashtext($1))   -- $1 = alarmKey
```

Released automatically at commit/rollback, needs no table, no cleanup, no Redis, and no schema
change. Concurrent deliveries for *different* alarms do not contend. This is the whole answer to
"two SNS retries land at the same millisecond".

---

## Decision 7 — The enumerated alarm allow-list lives in checked-in TypeScript

**Decision**: `apps/core-api/src/selfmon/alarm-allowlist.ts` — a frozen, exported const array,
compiled into the image.

```ts
export const SELF_MONITORING_ALARMS: readonly AllowedAlarm[] = Object.freeze([
  { match: 'landfall-dev-log-ingest-daily',  environment: 'dev',  severity: 'sev4', noiseNote: '…' },
  { match: 'landfall-prod-log-ingest-daily', environment: 'prod', severity: 'sev3', noiseNote: '…' },
  { match: 'budget:landfall-combined:100',   environment: 'all',  severity: 'sev2', noiseNote: '…' },
]);
```

**Rationale (FR-014, "adding a noisy alarm must be a deliberate act")**: an environment variable
can be widened at 03:00 by the person the noise is annoying, with no review and no record. A
checked-in constant requires a commit, a diff, a PR and a redeploy. It is the mechanism that
actually matches the requirement's intent. The alarm names are Terraform-owned and stable, so
hard-coding is not fragile; and the `noiseNote` field forces the author of any addition to write
down the noise characteristics — which is FR-014's real ask.

**Initial contents and why**:

| Alarm | In? | Reasoning |
|---|---|---|
| `landfall-dev-log-ingest-daily` | ✅ sev4 | The dogfood target. Fires at most once/day by construction (039 sets `period = 86400`, `evaluation_periods = 1`). **Blocked on Decision 13.** |
| `landfall-prod-log-ingest-daily` | ✅ sev3 | Same, but prod. Note 039's own research flagged this threshold as sitting at 77% of the estimate and needing re-tuning after real measurement. |
| Budget @ **100%** | ✅ sev2 | The highest-value alert in the account — and simultaneously the one most likely to arrive when Landfall is already stopped (Decision 12). Included anyway: it costs nothing and covers the case where the Budget Action has not yet taken effect. |
| Budget @ **50% / 80%** | ❌ | Informational. Email-only. Opening an incident for "you have spent $100 of $200" would be exactly the cry-wolf failure SC-006 forbids. |
| SNS delivery-failure alarm (Decision 12) | ❌ **by construction** | It publishes to a *different* topic with no HTTPS subscriber — see Decision 12.2. It is structurally unable to reach this endpoint. |
| Anything else on the topic | ❌ | Recorded as `selfmon.alert.ignored` in the audit log and dropped with 200. **Not silent** — a new alarm's arrival is discoverable without being disruptive. |

---

## Decision 8 — Payload normalization: two shapes, not one

**Decision**: The `Message` field is a string. It carries **two different formats** and both must
be handled:

1. **CloudWatch alarm** → `Message` is JSON: `{ AlarmName, AlarmArn, NewStateValue, OldStateValue,
   NewStateReason, StateChangeTime, Region, Trigger: { MetricName, Namespace, Threshold,
   ComparisonOperator, Period, Statistic, Dimensions } }`. Parsed by extending 002's existing
   `normalizeCloudWatch()` to also read `AlarmArn`, `OldStateValue` and
   `Trigger.ComparisonOperator` (it reads the rest already). This shape carries everything FR-002
   requires.
2. **AWS Budgets notification** → `Message` is **plain human-readable text**, not JSON
   ("AWS Budget Notification … You have exceeded …"). It has no metric, no threshold field, no
   ARN. Detected by `Type = Notification` + JSON.parse failure + a `Subject`/text prefix match.
   Normalized with **degraded structure**: title from `Subject`, the raw text preserved verbatim
   on the timeline, `alarmKey` synthesized per Decision 6.2.

**Why this matters**: assuming `JSON.parse(Message)` always succeeds is a crash on the single
most important alert in the account. FR-008 ("reject malformed without crashing") is satisfied by
treating a parse failure as a *shape signal*, not an error.

**Anything that is neither shape** → `selfmon.alert.ignored`, audited, 200. Never a 5xx (a 5xx
makes SNS retry a message we will never be able to process).

---

## Decision 9 — Loop prevention (FR-012): four independent brakes

The causal loop is real and specific: **self-monitoring incident created → core-api writes
timeline/audit/log records → CloudWatch Logs ingest rises → `log-ingest-daily` alarm fires →
another incident.** Four brakes, any one of which alone terminates it:

1. **Structural (upstream).** 039's alarm has `period = 86400`, `evaluation_periods = 1`. It can
   change state at most once per day per environment. The loop's fastest possible cycle is 24h.
2. **Episode dedup (Decision 6.2).** While the incident is open, a repeat produces an appended
   event, never a new incident. The loop's *output* is bounded at one incident per alarm per
   human-resolution cycle.
3. **Circuit breaker (explicit, new).** A hard cap: **max 3 new self-monitoring incidents per
   `alarmKey` per rolling 24h** (`SELFMON_MAX_INCIDENTS_PER_DAY`, default 3). On breach the alert
   is appended to the most recent incident for that key and audited as
   `selfmon.circuit_breaker.tripped`. This is the brake that does not depend on any assumption
   about upstream alarm configuration — it holds even if someone later allow-lists a 1-minute
   alarm.
4. **Second-order brake (the one that is easy to miss).** A *forged-request flood* against the
   public endpoint would itself generate log lines and audit rows, inflating log ingest and firing
   the very alarm this feature ingests — a loop that does not require any legitimate alert at all.
   Mitigated by Decision 10's aggregated rejection logging: cheap rejections emit at most one log
   line and one audit row per `(IP, reason)` per minute, with a count, so N million forged requests
   cost O(minutes) log lines rather than O(N).

**Also**: the self-monitoring org's own incidents are marked `selfMonitoring = true` (Decision 11),
which is the hook any future alarm-on-incident-rate logic must filter on. Recorded now so the trap
is documented before it can be stepped in.

---

## Decision 10 — Rate limiting (FR-007) and rejection recording (FR-009)

**Rate limiting — three layers, existing posture:**

| Layer | Limit | Notes |
|---|---|---|
| Caddy per-IP (existing, 035 Decision 12) | 60 req / 10s | Already covers this path — the `rate_limit` block is site-scoped on `${api_domain}` and the default `handle` routes everything else to core-api. **No Caddyfile change required.** |
| `@nestjs/throttler` global (existing) | 300 req / 60s | `ThrottlerModule.forRoot` in `app.module.ts` |
| `@Throttle` on the controller (**new**) | **30 req / 60s** | Generous: real traffic is ≤ 2 confirmations + a handful of alarms/month |

**Known limitation, documented not hidden**: the throttler's default storage is per-process
in-memory, so with N core-api replicas the effective limit is N × 30/min. This is the same posture
every other throttled route in this repo has (`auth.controller.ts`, `mcp-gateway`), the Caddy layer
is per-instance-global, and 30 × N is still orders of magnitude below anything that matters. A
Redis throttler storage is recorded as the fix if this ever becomes load-bearing.

**Rejection recording (FR-009)** — with the amplification problem solved:

- **High-signal rejections** (valid AWS signature but wrong topic ARN; valid signature but a
  `SubscriptionConfirmation` for an unexpected topic) → **always** audited individually, with the
  full context. These are rare and each one means something.
- **Cheap rejections** (missing header, malformed body, bad cert URL, stale timestamp) → audited
  **aggregated**: at most one `selfmon.rejected` entry per `(sourceIp, reason)` per minute,
  carrying `{ count, firstAt, lastAt }`. Probing remains visible as a *pattern* — which is what
  FR-009 asks for — without letting an attacker turn our audit log into their DoS vector.
- Both use the existing `AuditService` with `tenantId: null`, matching `IngestTokenGuard`'s
  established shape exactly.

---

## Decision 11 — Ownership org, and metrics exclusion: a new orthogonal marker, NOT 036's `synthetic`

**Ownership**: a single organization identified by slug via **`SELFMON_ORG_SLUG`** (no default).
Per the spec's Assumption this points at the **operator's existing organization**, not a new one.
Resolved per request; an unset or unresolvable slug → **503 + audit**, never a 404 (a 404 would
leak whether a slug exists to an unauthenticated caller).

**Metrics exclusion — the deliberate answer the spec's Edge Case asked for.**

These incidents are **not** reused under feature 036's `synthetic` flag, and this is a
considered rejection rather than an oversight. `synthetic = true` means *"this incident never
happened"*. A self-monitoring incident describes a real alarm on real infrastructure; marking it
synthetic would be false, and it would hide it from postmortems — the exact opposite of the
dogfooding intent.

**Decision**: a **third, orthogonal marker**, folded into the existing projection exactly the way
036 folded `synthetic` (zero schema change):

```ts
// incident-events.ts — IncidentState gains:
selfMonitoring: boolean;   // true once a `selfmon.marked` event is folded
alarmKey: string | null;   // the episode key, for dedup and display
```

Reporting policy, stated so downstream work does not have to guess:

| Surface | Includes self-monitoring incidents? |
|---|---|
| The org's incident list / war rooms | **Yes**, with a visible badge. They are real; hiding them defeats the feature. |
| Postmortems | **Yes.** |
| Product-usage metrics, MTTR benchmarks, customer-facing reporting | **No** — filter `selfMonitoring = true`, same as `synthetic = true`. Landfall's own infra incidents would distort them. |

The two flags are independent booleans, and `(synthetic, selfMonitoring)` is never `(true, true)`.

---

## Decision 12 — The self-monitoring paradox: what is solved, and what is not

The spec is right that "a system cannot reliably report its own death". This decision states
precisely which parts of US3 are achievable and which are not, rather than implying a solution.

### 12.1 The email channel stays — enforced, not just intended (FR-010)

`aws_sns_topic_subscription.budget_alerts_email` in `deploy/aws/modules/budget/main.tf` is
untouched. Beyond leaving it alone, this feature adds a `lifecycle { prevent_destroy = true }`
block on it and a README note, so removing it becomes an explicit two-step act rather than a
side effect of some future refactor. **This is the primary channel. Landfall is strictly the
second consumer.**

### 12.2 Real-time gap detection — outside Landfall, and loop-free

When SNS cannot deliver to Landfall (down, compute stopped, TLS broken), **SNS itself knows**.
Enable **delivery-status logging** on the alerts topic:

- `sns_failure_feedback_role_arn` on `aws_sns_topic.budget_alerts`, plus the IAM role SNS assumes
  to write to CloudWatch Logs. Failures are written to
  `sns/us-east-1/<account>/landfall-combined-alerts/Failure`.
- Success feedback is left **off** (sample rate 0) — it would be pure volume against 039's ingest
  budget with no diagnostic value.
- A metric-filter alarm on that log group fires on any delivery failure. **It publishes to a
  brand-new, separate topic `landfall-selfmon-gap-alerts` whose only subscription is email.**

That separation is not stylistic — it is what makes the design loop-free. If the gap alarm
published to the main topic, a delivery failure would trigger an alarm that publishes to the topic
that fails to deliver, forever. With a second, HTTPS-free topic the cycle is structurally
impossible. Cost: one extra SNS topic, $0.

This gives the operator a record, held *outside* Landfall and surviving Landfall's death, that an
alert fired during a window Landfall could not record. It is the honest version of FR-011's
real-time half.

### 12.3 Retrospective reconciliation — inside Landfall, after the fact (FR-011)

A scheduled sweep in core-api (`@nestjs/schedule`, already a dependency; same shape as
`slo-evaluator.service.ts`) runs every **15 minutes**:

1. For each allow-listed CloudWatch alarm, call `DescribeAlarmHistory`
   (`HistoryItemType = StateUpdate`) over the last 24h. Read-only; AWS retains 2 weeks of alarm
   history, far longer than any plausible outage. `Describe*` calls are free.
2. Diff AWS's record of `→ ALARM` transitions against Landfall's own `selfmon.alert.raised`
   events over the same window.
3. Any transition AWS knows about that Landfall has no event for is a **gap**: open (or append to)
   a `selfmon.gap.detected` entry naming the alarm and the window, so the period is visibly
   *unrecorded* rather than visibly healthy.
4. Persist `lastSweepAt` so staleness is itself observable.

`GET /o/:slug/self-monitoring/coverage` (member-scoped, read-only) returns
`{ lastSweepAt, lastGapDetectedAt, allowlistedAlarms, gapsLast24h }` — the surface that makes
"silence" distinguishable from "coverage is not running".

### 12.4 What is genuinely NOT solved — stated plainly

| Failure | Status |
|---|---|
| core-api down when an alarm fires | **Not solvable in real time by Landfall.** Email (12.1) + the SNS failure log (12.2) cover it. Landfall learns of it only retrospectively (12.3), and only once it is back. |
| **Budget Action stops compute at 100%** | The worst case, and it is by design: 035's circuit breaker stops the instance exactly when the most important alarm fires. Landfall stays down until a human starts it. The reconciliation sweep **cannot run** during that window. Only email and the SNS failure log cover it. This is the single strongest argument for why FR-010 is non-negotiable. |
| Landfall's database lost | The record of what Landfall ingested is gone. The SNS delivery log (outside Landfall) is the compensating record. |
| The AWS account itself impaired / region-wide event | **Both channels fail together.** SNS, CloudWatch, EC2 and the email path all live in the same account and region. A genuinely independent channel needs a second provider — explicitly out of scope, recorded here so nobody believes otherwise. |
| Silent misconfiguration (alarm deleted, subscription unconfirmed) | Partially covered: the sweep detects an alarm it expects but cannot find, and reports it as a gap. An operator deleting the email subscription is covered by `prevent_destroy` (12.1). |

**The bottom line for a reader**: this feature makes an outage that Landfall *survives*
automatically become an incident inside Landfall, and makes an outage Landfall *does not* survive
retrospectively discoverable. It does not, and cannot, make Landfall report its own death in real
time.

---

## Decision 13 — The OTel noise loop is a hard prerequisite, not a nice-to-have

**Observed on live `dev` during 039's first hour**: core-api emits an OpenTelemetry exporter
failure with a **full stack trace roughly every 30 seconds** — approximately **5 MB/day** of pure
noise, against `dev`'s 34 MB/day log-ingest alarm threshold. That is **~15% of the alarm budget
consumed by one broken exporter**, before the application does anything.

**Why this blocks this feature specifically** (per the spec's own Assumptions):

1. It corrupts the very alarm being ingested. The first self-monitoring incident would plausibly
   be "log ingest is high" caused by "we are logging that we cannot export traces" — junk, and
   exactly the SC-006 failure mode (a list its owner learns to ignore).
2. 039's own research already flagged the threshold as needing re-measurement. Tuning it against
   a 15%-noise baseline bakes the noise in permanently.
3. It is a real defect. The exporter is failing; nobody is getting traces. Silencing it without
   understanding it trades one problem for another.

**Decision**: gate enablement on it. `SELFMON_ENABLED` stays `false` in `dev` until:
(a) the exporter is either pointed at a working collector or explicitly disabled
(`OTEL_TRACES_EXPORTER=none`) with the reason recorded; (b) daily ingest is re-measured over 24
clean hours; (c) `daily_ingest_alarm_bytes` is re-tuned against the clean baseline. Three
sequenced tasks in Phase 2, blocking the Phase 6 enablement task. `prod` inherits the same gate.

**(a) resolved — commit `e8a8843`.** Chose "explicitly disable", not "point at a working
collector": `OTEL_TRACES_EXPORTER=none` / `OTEL_METRICS_EXPORTER=none`, set in dev's compose
parameter. Deliberately not `OTEL_SDK_DISABLED=true` — that would skip SDK startup entirely, and
`StructuredLogger` reads `traceId`/`spanId` off the active span, so it would have silently
stripped trace ids from every log line (the exact correlation feature 039 just shipped). With no
exporter the provider still records spans and propagates W3C context, so ids keep landing in logs
with nothing shipped anywhere. A collector was rejected: OTel metrics export to CloudWatch bills
per custom metric (~$0.30/metric/month across 50-200 auto-instrumentation streams, i.e.
$15-60/month recurring) against the $200 one-time budget. **Verified live on dev**: OTel exporter
errors went from ~20/5min to 0; the app continues logging normally with trace/span ids intact.
(b) and (c) remain open — see T009/T010, gated on a 24-hour clean measurement window that has not
yet run.

---

## Decision 14 — Default-OFF, config-gated, following 028's shape

`SELFMON_ENABLED` defaults to `'false'`. When false the controller is **not mounted at all**
(`SelfMonitoringModule.register()`, the pattern `McpGatewayModule.register()` already uses in
`app.module.ts`) — not merely a runtime guard returning 403. A new internet-facing, incident-creating
endpoint should not exist as a route until someone turns it on.

This mirrors feature 028's posture for external integrations exactly: credential-gated
(`SELFMON_SNS_TOPIC_ARN` must be set), admin/config-gated (`SELFMON_ENABLED`), default-OFF, with
the dry-run-equivalent being that the SNS subscription itself is Terraform-gated by
`enable_self_monitoring` and simply is not created until the endpoint is verified live.

**Enablement order** (each step verifiable before the next):
1. Ship the code with `SELFMON_ENABLED=false`. Nothing is exposed.
2. Apply Decision 3.3's `signature_version = 2` on the topic.
3. Resolve Decision 13's OTel noise; re-measure; re-tune.
4. Set `SELFMON_ENABLED=true` + `SELFMON_SNS_TOPIC_ARN` in dev's SSM secrets; redeploy. Endpoint
   live, no subscription yet — verify it rejects everything.
5. `terraform apply` the HTTPS subscription. Confirm the handshake.
6. Publish a synthetic test alarm; verify exactly one incident.
