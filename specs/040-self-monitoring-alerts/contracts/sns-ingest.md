# Contract: SNS Alert Ingest — `POST /triggers/aws-sns`

**Authoritative.** This is the security contract for the one new public, unauthenticated-by-URL,
incident-creating endpoint this feature adds. The tests in
`apps/core-api/test/integration/selfmon.integration-spec.ts` and `libs/self-monitoring/test/`
assert against this document. Changing it requires changing them.

Traces to: FR-005, FR-006, FR-007, FR-008, FR-009, FR-003, FR-004, FR-013, FR-014.

---

## 0. Summary of the trust model, in one paragraph

The endpoint is publicly reachable and presents no bearer token — **SNS cannot set request
headers**, and a token in the URL would be written in plaintext into Caddy's access logs (which
feature 039 now ships to CloudWatch), into SNS's subscription attributes, and into delivery-status
records. Authentication is instead cryptographic **proof of origin**: AWS signs every message on
the topic with RSA-SHA256, and the endpoint verifies that signature against a certificate it will
only ever fetch from one anchored hostname, **and** requires the message's `TopicArn` to
string-equal a single configured ARN. The signature alone is insufficient (anyone with an AWS
account can get AWS to sign *their* message from *their* topic); the ARN pin alone is
insufficient (it is attacker-supplied text); together they establish "AWS SNS published this on
*our* topic." Every check runs in cost order, so an unauthenticated flood is rejected on string
comparisons and never reaches the network or the database.

---

## 1. Route

```
POST /triggers/aws-sns
Content-Type: text/plain; charset=UTF-8      ← yes, really: SNS sends JSON with this content type
```

**Mounted only when `SELFMON_ENABLED=true`.** When disabled the route does not exist (404) — the
module is not registered at all. Not a runtime 403.

> **Body-parser note.** SNS sends a JSON body with `Content-Type: text/plain`. Express's JSON
> parser will not parse it. The controller MUST accept the raw body and `JSON.parse` it itself (or
> register `text/plain` with the JSON parser for this route only). Getting this wrong yields an
> empty `body` and a confusing "malformed payload" for every genuine message. `main.ts` already
> sets `rawBody: true`, so `req.rawBody` is available.

## 2. Envelope schema

Common to all three message types:

| Field | Type | Required | Notes |
|---|---|---|---|
| `Type` | `"Notification"` \| `"SubscriptionConfirmation"` \| `"UnsubscribeConfirmation"` | ✅ | |
| `MessageId` | uuid string | ✅ | The FR-006 dedup key |
| `TopicArn` | string | ✅ | Must **string-equal** `SELFMON_SNS_TOPIC_ARN` |
| `Message` | string | ✅ | Payload; see §5 — may be JSON **or** plain text |
| `Timestamp` | RFC3339 string | ✅ | Must be within ±1h of now |
| `SignatureVersion` | `"1"` \| `"2"` | ✅ | **Only `"2"` is accepted** |
| `Signature` | base64 string | ✅ | |
| `SigningCertURL` | https URL | ✅ | Host allow-listed; see §3 |
| `Subject` | string | ⬜ | **Notification only, and only when present** — see §4 |
| `UnsubscribeURL` | url | ⬜ | Notification only |
| `Token` | string | ✅ for the two `*Confirmation` types | |
| `SubscribeURL` | https URL | ✅ for the two `*Confirmation` types | |

Headers (`x-amz-sns-message-type`, `x-amz-sns-message-id`, `x-amz-sns-topic-arn`) are
**attacker-settable and never trusted**. `x-amz-sns-message-type` is used only as a zero-cost
pre-filter (§6 step 2); every authoritative check reads the body.

## 3. `SigningCertURL` validation — the bypass this endpoint must not have

`SigningCertURL` is attacker-controlled input *inside the message being verified*. A verifier that
fetches whatever URL it is handed will happily "verify" a forgery signed with the attacker's own
key.

**Rules (all mandatory):**

1. Parse with `new URL()`. Never regex or substring-test the raw string.
2. `url.protocol === 'https:'`
3. `url.hostname` matches `^sns\.<SELFMON_AWS_REGION>\.amazonaws\.com$` — **anchored at both
   ends**, exact region, no `.cn` partition, no wildcard region.
4. `url.pathname` ends with `.pem`
5. `url.username === '' && url.password === ''` (reject embedded credentials)
6. Fetch: HTTPS with chain validation **on**, `AbortSignal.timeout(3000)`, response capped at
   16 KB.
7. Cache the PEM in-process keyed by URL — max 8 entries, 24h TTL.

**Must be rejected** (each is a named unit test):

| Input | Why it must fail |
|---|---|
| `https://sns.us-east-1.amazonaws.com.evil.tld/x.pem` | Suffix-appended host — defeats an unanchored regex |
| `https://evil.tld/?u=sns.us-east-1.amazonaws.com` | Host in the query string — defeats `includes()` |
| `https://user:pass@evil.tld/x.pem` | Embedded credentials confuse naive host extraction |
| `http://sns.us-east-1.amazonaws.com/x.pem` | Plaintext — MITM-able |
| `https://sns.eu-west-1.amazonaws.com/x.pem` | Wrong region — a real AWS host, but not ours |
| `https://sns.us-east-1.amazonaws.com.cn/x.pem` | China partition — `sns-validator`'s **default** pattern allows this |
| `https://sns.us-east-1.amazonaws.com/evil.txt` | Not a `.pem` |

Because the hostname is pinned to exactly one value, the endpoint also cannot be used as an SSRF
primitive to make Landfall issue arbitrary outbound requests.

## 4. Canonical string-to-sign

Field name and value, each followed by `\n`, in **exactly** this order:

**`Notification`** — `Message`, `MessageId`, `Subject` *(only if the field is present)*,
`Timestamp`, `TopicArn`, `Type`

**`SubscriptionConfirmation` / `UnsubscribeConfirmation`** — `Message`, `MessageId`,
`SubscribeURL`, `Timestamp`, `Token`, `TopicArn`, `Type`

```
"Message\n"    + msg.Message    + "\n" +
"MessageId\n"  + msg.MessageId  + "\n" +
["Subject\n"   + msg.Subject    + "\n"]     ← ONLY when present; omit the whole pair otherwise
"Timestamp\n"  + msg.Timestamp  + "\n" +
"TopicArn\n"   + msg.TopicArn   + "\n" +
"Type\n"       + msg.Type       + "\n"
```

> **The single most common implementation bug**: emitting `Subject\n\n` when `Subject` is absent.
> This produces "signature invalid" for every alarm *without* a subject and works fine for every
> alarm *with* one — a bug that passes a careless test suite. Two unit tests, one of each shape.

Verify: `crypto.createVerify('RSA-SHA256').update(canonical, 'utf8').verify(certPublicKey,
signature, 'base64')`.

### 4.1 Fallback implementation (if `sns-validator` must be dropped)

The whole verifier, minus the cert cache, is ~40 lines. Recorded so the dependency stays
replaceable (research.md Decision 4):

```ts
const ORDER = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: ['Message','MessageId','SubscribeURL','Timestamp','Token','TopicArn','Type'],
  UnsubscribeConfirmation:  ['Message','MessageId','SubscribeURL','Timestamp','Token','TopicArn','Type'],
} as const;

function canonical(msg: Record<string, string>): string {
  return ORDER[msg.Type as keyof typeof ORDER]
    .filter((k) => msg[k] !== undefined)      // ← the Subject rule
    .map((k) => `${k}\n${msg[k]}\n`)
    .join('');
}

const ok = createVerify('RSA-SHA256')
  .update(canonical(msg), 'utf8')
  .verify(pem, msg.Signature, 'base64');
```

## 5. `Message` payload shapes

`Message` is a **string** carrying one of two formats. Assuming `JSON.parse` always succeeds is a
crash on the most important alert in the account.

### 5.1 CloudWatch alarm (JSON)

```jsonc
{
  "AlarmName": "landfall-dev-log-ingest-daily",
  "AlarmArn": "arn:aws:cloudwatch:us-east-1:123456789012:alarm:landfall-dev-log-ingest-daily",
  "NewStateValue": "ALARM",           // ALARM | OK | INSUFFICIENT_DATA
  "OldStateValue": "OK",
  "NewStateReason": "Threshold Crossed: …",
  "StateChangeTime": "2026-07-31T00:04:11.000+0000",
  "Region": "US East (N. Virginia)",
  "Trigger": {
    "MetricName": "IncomingBytes", "Namespace": "AWS/Logs",
    "Statistic": "SUM", "Period": 86400, "EvaluationPeriods": 1,
    "ComparisonOperator": "GreaterThanThreshold", "Threshold": 35651584.0,
    "Dimensions": [{ "name": "LogGroupName", "value": "/landfall/dev/core-api" }]
  }
}
```

`INSUFFICIENT_DATA` is treated as **neither raise nor recover**: recorded as
`selfmon.alert.ignored` and dropped. It is not a failure and opening an incident for it would be
noise.

### 5.2 AWS Budgets notification (plain text)

`Message` is human-readable text, not JSON; there is no ARN, metric or threshold field. Detected
by JSON-parse failure plus a `Subject`/text prefix match. Normalized with degraded structure — the
verbatim text is preserved on the timeline and `alarmKey = budget:<budget-name>:<threshold-pct>`.

### 5.3 Anything else

`selfmon.alert.ignored`, audited, **200**. Never 5xx — a 5xx makes SNS retry a message that will
never be processable.

## 6. The ordered check pipeline

Ordered **cost ascending, selectivity descending**. This ordering is the contract, not an
optimization: it is what makes the endpoint safe to expose.

| # | Check | Cost | On failure |
|---|---|---|---|
| 1 | `@Throttle({ limit: 30, ttl: 60_000 })` (+ Caddy 60/10s per IP, + global 300/60s) | 0 | **429**, aggregated audit |
| 2 | `x-amz-sns-message-type` present and one of the 3 values | 0 | **400**, aggregated audit |
| 3 | Body parses as JSON and matches the Zod envelope schema | 0 | **400**, aggregated audit |
| 4 | `TopicArn === SELFMON_SNS_TOPIC_ARN` (exact) | 0 | **401**, aggregated audit |
| 5 | `SignatureVersion === '2'` | 0 | **401**, aggregated audit |
| 6 | `Timestamp` within ±1h of now | 0 | **401**, aggregated audit |
| 7 | `SigningCertURL` passes §3 | 0 | **401**, **individual** audit (high signal) |
| 8 | Cert fetch (cached) + RSA-SHA256 verify §4 | network + crypto | **401**, **individual** audit (high signal) |
| 9 | `SELFMON_ORG_SLUG` set and resolvable | 1 DB read | **503**, individual audit — fail **closed** |
| 10 | `MessageId` replay check | 1 DB read | **200** `{"status":"duplicate"}` |
| 11 | Alarm in the allow-list (`contracts/alarm-allowlist.md`) | 0 | **200** `{"status":"ignored"}`, audited |
| 12 | Circuit breaker: < `SELFMON_MAX_INCIDENTS_PER_DAY` for this key in 24h | 1 DB read | **200** `{"status":"throttled"}`, appended to newest incident, audited |
| 13 | Advisory lock → episode routing → create or append | DB write | **201** / **200** |

**The load-bearing property**: steps 1–6 are pure in-process work with no I/O of any kind. Reaching
step 8 requires already knowing the exact topic ARN; reaching step 10 requires forging an AWS
signature.

## 7. Responses

| Status | When | Body |
|---|---|---|
| **201** | A new incident was created | `{ "status": "created", "incidentId": "…", "workspaceUrl": "…" }` |
| **200** | Appended to an existing episode | `{ "status": "appended", "incidentId": "…" }` |
| **200** | Duplicate `MessageId` | `{ "status": "duplicate" }` |
| **200** | Recovery recorded (status untouched — FR-004) | `{ "status": "recovered", "incidentId": "…" }` |
| **200** | Not allow-listed / unrecognized shape / `INSUFFICIENT_DATA` | `{ "status": "ignored" }` |
| **200** | Circuit breaker tripped | `{ "status": "throttled" }` |
| **200** | `SubscriptionConfirmation` handshake completed | `{ "status": "confirmed" }` |
| **400** | Missing header / malformed body (FR-008) | `{ "error": "bad_request" }` |
| **401** | Any authentication failure (FR-005) | `{ "error": "unauthorized" }` — **uniform**, never explaining *which* check failed |
| **429** | Rate limited (FR-007) | throttler default |
| **503** | `SELFMON_SNS_TOPIC_ARN` or `SELFMON_ORG_SLUG` unset/unresolvable | `{ "error": "unavailable" }` |

**Two invariants:**

1. **Never 5xx for an authentic-but-unprocessable message.** A 5xx makes SNS retry indefinitely.
   Only genuine misconfiguration (step 9) returns 503, and that is a state a human must fix anyway.
2. **The 401 body is uniform and reason-free.** Distinguishing "bad topic ARN" from "bad
   signature" hands an attacker an oracle. The *reason* goes in the audit log, not the response.

## 8. `SubscriptionConfirmation` handshake

SNS's first delivery is a `SubscriptionConfirmation`. Auto-confirmed **only** when **all** of:

1. Steps 1–8 pass — the confirmation itself is signature-verified.
2. `TopicArn` equals the pinned ARN (step 4 already enforced this).
3. `SubscribeURL` parses as `https:` with hostname matching
   `^sns\.<SELFMON_AWS_REGION>\.amazonaws\.com$` — **the same anchored check as §3**, because
   this is an outbound request the endpoint is being told to make. An unchecked `SubscribeURL` is
   a second SSRF primitive.

Then: `GET SubscribeURL`, 5s timeout, audited as `selfmon.subscription.confirmed` with the topic
ARN and the resulting HTTP status. Any failure → **401**, individually audited, no retry loop.

`UnsubscribeConfirmation` is **never** acted on — it is logged and audited only. Landfall must not
be able to talk itself out of its own alert subscription.

## 9. Audit actions (FR-009)

| Action | Outcome | Granularity |
|---|---|---|
| `selfmon.rejected` | `denied` | **Aggregated** — max 1 entry per `(sourceIp, reason)` per minute, carrying `{ count, firstAt, lastAt }`. Prevents FR-009 from becoming a DB-write DoS vector (research.md Decision 10). |
| `selfmon.rejected.signature` | `denied` | **Individual** — steps 7/8. Rare and always meaningful: someone is attempting forgery. |
| `selfmon.alert.ignored` | `allowed` | Individual — a real, verified alert that is not allow-listed. Makes a new alarm's existence discoverable (FR-014). |
| `selfmon.incident.created` | `allowed` | Individual |
| `selfmon.incident.appended` | `allowed` | Individual |
| `selfmon.circuit_breaker.tripped` | `denied` | Individual (FR-012) |
| `selfmon.subscription.confirmed` | `allowed` | Individual |
| `selfmon.gap.detected` | `allowed` | Individual (FR-011) |

`tenantId` is `null` for anything rejected before step 9, matching `IngestTokenGuard`'s existing
shape exactly.

## 10. Relationship to feature 011's `POST /triggers`

**They are separate on purpose. Do not unify them.**

| | `POST /triggers` (011/002) | `POST /triggers/aws-sns` (040) |
|---|---|---|
| Authenticates | that the caller knows a per-tenant secret | that **AWS SNS published this on our topic** |
| Mechanism | `Authorization: Bearer` → SHA-256 → `Organization.triggerIngestTokenHash` | RSA-SHA256 message signature + pinned topic ARN |
| Tenant | resolved **from the token** (intrinsically one tenant) | resolved from `SELFMON_ORG_SLUG` config |
| Dedup | none | `MessageId` + `alarmKey` episode |
| Repeat notification | creates a new incident | appends to the open episode |

**Shared verbatim**: `IncidentsService.create()` → `incident.triggered` (seq 0) →
`severity.proposed` (seq 1); `normalizeCloudWatch()`; the `TriggerSource` vocabulary; the
audited-rejection pattern. This feature adds `'sns'` to the existing `IngestPath` union.

Merging the two guards would mean either accepting a bearer token where proof-of-origin is
required, or requiring an SNS signature where a Datadog webhook cannot produce one. Both weaken a
working boundary.
