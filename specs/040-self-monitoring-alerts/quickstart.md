# Quickstart: Landfall Monitors Its Own Infrastructure

How to build, test, enable, verify and operate feature 040. Read
[`contracts/sns-ingest.md`](./contracts/sns-ingest.md) first if you are touching the endpoint.

---

## 1. The enablement order — follow it exactly

Each step is verifiable before the next. Two of the orderings are load-bearing, not stylistic.

| # | Step | Why the order matters |
|---|---|---|
| 1 | Ship the code with `SELFMON_ENABLED=false` | The module is not registered, so the route **does not exist**. Nothing is exposed while the rest of the sequence runs. |
| 2 | `terraform apply` `signature_version = 2` on the SNS topic | ⚠️ **Must precede step 5.** The endpoint rejects `SignatureVersion 1`; if the subscription is created first, the very first delivery — the `SubscriptionConfirmation` — is rejected and the subscription never confirms. |
| 3 | Resolve the OTel noise loop; re-measure ingest over 24 clean hours; re-tune `daily_ingest_alarm_bytes` | ⚠️ **Must precede step 6.** ~5 MB/day of exporter stack traces is ~15% of dev's 34 MB/day threshold. Enabling first means the first self-monitoring incident is junk (research.md Decision 13). |
| 4 | Set `SELFMON_ENABLED=true`, `SELFMON_SNS_TOPIC_ARN`, `SELFMON_ORG_SLUG` in the env's SSM secrets; redeploy | Endpoint live, still no subscription. |
| 5 | Verify the endpoint rejects everything (§4) | Prove the trust boundary **before** pointing a real topic at it. |
| 6 | `terraform apply -var enable_self_monitoring=true` | Creates the HTTPS subscription; the handshake happens on first delivery. |
| 7 | Publish a synthetic alarm (§5); confirm exactly one incident | SC-001 / SC-002. |

## 2. Configuration

Set in `deploy/aws/envs/dev/main.tf` → `module.secrets.secrets`, delivered to the container via SSM.

```hcl
SELFMON_ENABLED       = "true"
SELFMON_SNS_TOPIC_ARN = data.terraform_remote_state.shared.outputs.sns_topic_arn
SELFMON_ORG_SLUG      = "<the operator's org slug>"
SELFMON_AWS_REGION    = "us-east-1"
# SELFMON_MAX_INCIDENTS_PER_DAY = "3"    # default
# SELFMON_RECONCILE_ENABLED     = "true" # default
```

**`SELFMON_SNS_TOPIC_ARN` and `SELFMON_ORG_SLUG` are not secrets** — they are configuration. They
ride in `module.secrets` purely because that is 035's single delivery mechanism for container env.

## 3. Local development and testing

```bash
pnpm install
pnpm nx test self-monitoring            # pure lib unit tests — the security core
pnpm nx run core-api:test:integration   # endpoint tests (Testcontainers)
```

### Generating a validly-signed test message

The integration tests must not depend on AWS. Generate a throwaway RSA keypair and a
self-signed cert in the test fixture, serve the PEM from a local stub, and point the verifier's
host allow-list at the stub host **via config, not by weakening the production default**:

```ts
// test fixture sketch — libs/self-monitoring/test/fixtures/sign.ts
const { privateKey, cert } = makeSelfSignedCert();          // node:crypto + a tiny cert helper
const canonical = buildCanonicalString(message);            // the production builder, reused
message.Signature = createSign('RSA-SHA256')
  .update(canonical, 'utf8')
  .sign(privateKey, 'base64');
message.SigningCertURL = `https://${STUB_HOST}/cert.pem`;
```

> **Do not** add a `NODE_ENV === 'test'` bypass to the verifier. The one thing this feature must
> never have is a code path that skips signature verification. The host pattern is already
> config-driven (`SELFMON_AWS_REGION`); tests override *that*, and the verification itself runs
> for real in every test.

### Replaying a real SNS payload

Capture one from the SNS console's delivery-status log or from the audit entry, and feed it to
the unit tests. It will fail signature verification (the cert URL is the real AWS host and the
timestamp is stale) — which is the correct result and a useful assertion in its own right. Use it
for the **normalization** tests, where the shape is what matters.

## 4. Verifying the trust boundary (SC-004) — run every one of these

With `SELFMON_ENABLED=true` and **no subscription yet**, against `https://api-dev.landfalls.ai`:

```bash
API=https://api-dev.landfalls.ai/triggers/aws-sns

# 1. Unsigned / unauthenticated  → 401
curl -si -X POST $API -H 'x-amz-sns-message-type: Notification' \
  -d '{"Type":"Notification","MessageId":"1","TopicArn":"arn:aws:sns:us-east-1:0:landfall-combined-alerts","Message":"x","Timestamp":"2026-07-31T00:00:00.000Z","SignatureVersion":"2","Signature":"AAAA","SigningCertURL":"https://sns.us-east-1.amazonaws.com/x.pem"}'

# 2. Wrong topic ARN (otherwise well-formed) → 401, and NO cert fetch happens
curl -si -X POST $API -H 'x-amz-sns-message-type: Notification' -d '{… "TopicArn":"arn:aws:sns:us-east-1:0:someone-elses-topic" …}'

# 3. Hostile SigningCertURL → 401 (each of the 7 shapes in contracts/sns-ingest.md §3)
curl -si -X POST $API -H 'x-amz-sns-message-type: Notification' -d '{… "SigningCertURL":"https://sns.us-east-1.amazonaws.com.evil.tld/x.pem" …}'

# 4. Malformed body → 400, no crash, no partial incident
curl -si -X POST $API -H 'x-amz-sns-message-type: Notification' -d 'not json at all'
curl -si -X POST $API -H 'x-amz-sns-message-type: Notification' -d '{}'

# 5. Missing header → 400
curl -si -X POST $API -d '{"Type":"Notification"}'

# 6. Rate limit → 429 after ~30 in a minute
for i in $(seq 1 40); do curl -s -o /dev/null -w '%{http_code} ' -X POST $API -d '{}'; done; echo

# 7. SignatureVersion 1 → 401
curl -si -X POST $API -H 'x-amz-sns-message-type: Notification' -d '{… "SignatureVersion":"1" …}'
```

**Expected**: every one rejected, **zero incidents created**, and each rejection present in
`GET /o/<slug>/audit` (the aggregated ones as `selfmon.rejected` with a count; the signature ones
individually as `selfmon.rejected.signature`).

**Also confirm** the 401 bodies are byte-identical across cases 1, 2, 3 and 7 — a differing body
would be an oracle telling an attacker which check they failed.

## 5. Live verification (SC-001, SC-002, SC-003)

```bash
# Force the dev log-ingest alarm into ALARM. Notification-only; changes nothing real.
aws cloudwatch set-alarm-state \
  --alarm-name landfall-dev-log-ingest-daily \
  --state-value ALARM \
  --state-reason "040 verification — synthetic"

# → exactly ONE incident in the operator's org.
#   Check the timeline carries alarm name, metric, threshold, environment, fired-at (FR-002/SC-002).

# Repeat it — SC-003: still exactly one incident, one more `selfmon.alert.raised` (repeat:true).
aws cloudwatch set-alarm-state --alarm-name landfall-dev-log-ingest-daily \
  --state-value ALARM --state-reason "040 verification — repeat"

# Recover — FR-004: `selfmon.alert.recovered` appended, incident status UNCHANGED (still open).
aws cloudwatch set-alarm-state --alarm-name landfall-dev-log-ingest-daily \
  --state-value OK --state-reason "040 verification — recovery"

# Flap — FR-013: back to ALARM. Still the same single incident.
aws cloudwatch set-alarm-state --alarm-name landfall-dev-log-ingest-daily \
  --state-value ALARM --state-reason "040 verification — flap"
```

Then resolve the incident by hand in the UI and fire once more: **a new** incident should appear.
That is the episode boundary working (research.md Decision 6.2).

`set-alarm-state` is read-adjacent and reversible — the alarm re-evaluates on its next period and
returns to its real state. It is not a mutating infrastructure change.

## 6. Verifying US3 (SC-005) — the paradox

```bash
# Stop the dev instance (a real, reversible test of "Landfall is unavailable").
aws ec2 stop-instances --instance-ids <dev-instance-id>

# Fire an alarm while it is down.
aws cloudwatch set-alarm-state --alarm-name landfall-dev-log-ingest-daily \
  --state-value ALARM --state-reason "040 US3 verification"
```

**Expect three things:**

1. **The email arrives.** SC-005. This is the whole point of FR-010.
2. A delivery-failure entry appears in `sns/us-east-1/<account>/landfall-combined-alerts/Failure`,
   and within a period the `landfall-sns-delivery-failure` alarm emails via
   `landfall-selfmon-gap-alerts`. Both are outside Landfall and survive its death.
3. After restarting the instance, within 15 minutes the reconciliation sweep detects the missed
   transition and records `selfmon.gap.detected`. `GET .../coverage` reports `gapsLast24h ≥ 1`.

**Expect one thing NOT to happen**: no incident appears *during* the outage. That is not a bug —
it is the honest limit of the design (research.md Decision 12.4).

## 7. Runbook

### A self-monitoring incident appeared — what do I do?

1. Open it. The timeline carries the alarm name, metric, threshold, environment and the verbatim
   `NewStateReason` (SC-002) — you should not need the AWS console.
2. Treat it as a real incident. It is one.
3. **Resolve it explicitly when done.** Nothing auto-closes (FR-004), and the episode does not end
   until you do — a later occurrence will keep appending to this room rather than opening a new one.

### It is producing junk

1. **Stop the bleeding**: `SELFMON_ENABLED=false` in SSM + redeploy. This is the emergency stop —
   not editing the allow-list.
2. Diagnose: is the *alarm* wrong (threshold badly tuned → fix Terraform) or the *entry* wrong
   (alarm is inherently noisy → remove it from `alarm-allowlist.ts` per
   `contracts/alarm-allowlist.md` §6)?
3. Re-enable.

### The endpoint is being probed

`GET /o/<slug>/audit`, filter `selfmon.rejected*`. Aggregated entries carry `{ count, firstAt,
lastAt }` per IP+reason. Steady probing on a fixed path is expected internet background noise and
requires no action — steps 1–7 of the pipeline reject it for free. Escalate only if you see
`selfmon.rejected.signature` entries, which mean someone is attempting actual forgery.

### `GET .../coverage` says `sweepStale: true`

Coverage is **unknown**, not healthy. Either core-api restarted within the last 30 minutes
(benign — `lastSweepAt` is in-memory), or the sweep is failing. Check core-api logs for
`SelfMonReconcileService` and confirm the instance role still has `cloudwatch:DescribeAlarmHistory`.

### Adding an alarm

See `contracts/alarm-allowlist.md` §6. Six steps, ending with "revisit against SC-006, and remove
it if the operator did not want to know."

## 8. Cost

| Item | Cost |
|---|---|
| SNS HTTP deliveries | $0.60/M — at single-digit alerts/month, $0.00 |
| Extra SNS topic (`landfall-selfmon-gap-alerts`) | $0 |
| SNS delivery-status logging to CloudWatch Logs | Failure-only, near-zero volume; inside 039's 5 GB free ingest |
| `DescribeAlarmHistory` (~9k calls/month) | `Describe*` is free |
| CloudWatch alarm for delivery failure | 1 more alarm; 039 uses 2 of the free 10 |
| **Total** | **$0 additional recurring** |

## 9. Rollback

| Undo | How |
|---|---|
| Ingest | `SELFMON_ENABLED=false` + redeploy. Route disappears. |
| Subscription | `terraform apply -var enable_self_monitoring=false`. |
| Everything | Revert the branch. **No migration to roll back** — zero schema change. Existing `selfmon.*` timeline events remain as inert, unfolded history (`applyEvent`'s `default: return state`), which is the correct event-sourcing behaviour. |
| ⚠️ Never | Remove `aws_sns_topic_subscription.budget_alerts_email`. `prevent_destroy` blocks it, deliberately (FR-010). |
