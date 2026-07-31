# Contract: The Enumerated Alarm Set

**Traces to FR-014** — *"The set of alarms that open incidents MUST be explicitly enumerated, not
'whatever arrives on the channel', so adding a noisy alarm is a deliberate act."*

**Location**: `apps/core-api/src/selfmon/alarm-allowlist.ts` — a frozen, checked-in TypeScript
constant compiled into the image. The pure matcher lives in `libs/self-monitoring/src/allowlist.ts`.

---

## 1. Why a source file and not an environment variable

An env var can be widened at 03:00 by the person the noise is annoying, with no review, no diff and
no record. A checked-in constant requires a commit, a diff, a PR and a redeploy. That friction *is*
the requirement — FR-014 does not ask for a configurable list, it asks that adding a noisy alarm be
**deliberate**.

The alarm names are Terraform-owned (`deploy/aws/modules/logging/main.tf`,
`deploy/aws/modules/budget/main.tf`) and stable, so hard-coding them is not fragile. The
`noiseNote` field is mandatory and exists to force whoever adds an entry to write down its noise
characteristics before it can ship — which is FR-014's actual intent and SC-006's defence.

**The emergency stop is `SELFMON_ENABLED=false`**, not editing a list. If self-monitoring is
producing junk mid-incident, turn the whole thing off (one SSM value + redeploy) and fix the entry
properly afterwards.

## 2. Shape

```ts
export interface AllowedAlarm {
  /** Exact CloudWatch AlarmName, or the synthesized budget key `budget:<name>:<pct>`. */
  readonly match: string;
  /** Which 035 environment this alarm belongs to; 'all' for account-wide (budget). */
  readonly environment: 'dev' | 'prod' | 'all';
  /** Proposed severity for the seeded incident (`severity.proposed`, seq 1). */
  readonly severity: 'sev1' | 'sev2' | 'sev3' | 'sev4';
  /** MANDATORY. The noise characteristics considered before inclusion (FR-014). */
  readonly noiseNote: string;
}

export const SELF_MONITORING_ALARMS: readonly AllowedAlarm[] = Object.freeze([ /* §3 */ ]);
```

Matching is **exact string equality** on `AlarmName` (or the synthesized budget key). No globs, no
prefixes, no regex — a pattern is how "whatever arrives on the channel" sneaks back in.

## 3. Initial contents

| `match` | env | severity | Why it is in, and its noise profile |
|---|---|---|---|
| `landfall-dev-log-ingest-daily` | dev | `sev4` | The dogfooding target. Structurally quiet: 039 sets `period = 86400`, `evaluation_periods = 1`, so it can change state **at most once per day**. sev4 because dev is disposable. **Blocked on the OTel prerequisite** (§5). |
| `landfall-prod-log-ingest-daily` | prod | `sev3` | Same structure, real environment. 039's own research flagged this threshold as sitting at ~77% of the volume estimate and needing re-tuning after real measurement — so expect it to be the first entry to need attention. |
| `budget:landfall-combined:100` | all | `sev2` | The highest-value alert in the account. Also the one most likely to arrive when Landfall is already stopped (035's Budget Action stops compute at exactly this threshold) — included anyway because it costs nothing and covers the window before the action takes effect. |

## 4. Explicitly excluded, with reasons

| Alarm / source | Why not |
|---|---|
| **Budget @ 50% and @ 80%** | Informational, not actionable. Email-only. Opening an incident for "you have spent $100 of $200" is exactly the cry-wolf failure SC-006 forbids. |
| **`landfall-sns-delivery-failure`** (research.md Decision 12.2) | Excluded **by construction, not by policy**: it publishes to `landfall-selfmon-gap-alerts`, a separate topic with no HTTPS subscriber. It is structurally unable to reach this endpoint. Listing it here would be misleading. |
| **CloudWatch `INSUFFICIENT_DATA` transitions** (any alarm) | Not a failure. Treated as neither raise nor recover; recorded as `selfmon.alert.ignored`. |
| **Anything else that arrives on the topic** | Verified, then audited as `selfmon.alert.ignored` and dropped with 200. **Not silent** — a new alarm's existence is discoverable in the audit log without being disruptive. This is the default-deny posture (Principle II). |

## 5. Prerequisite before ANY log-derived alarm is enabled

Live `dev`'s core-api currently emits an OpenTelemetry exporter failure **with a full stack trace
roughly every 30 seconds** — about **5 MB/day** against dev's **34 MB/day** log-ingest alarm
threshold. That is ~15% of the alarm budget consumed by one broken exporter before the application
does anything.

Both `*-log-ingest-daily` entries are **gated** on:

1. The exporter is fixed (pointed at a working collector) or explicitly disabled
   (`OTEL_TRACES_EXPORTER=none`) with the reason recorded.
2. Daily ingest is re-measured over **24 clean hours**.
3. `daily_ingest_alarm_bytes` is re-tuned against the clean baseline
   (`deploy/aws/envs/{dev,prod}/main.tf`).

Shipping without this makes the feature's very first output a junk incident ("log ingest is high"
caused by "we are logging that we cannot export traces") — the SC-006 failure mode, on day one.
See research.md Decision 13 and tasks T008–T010.

## 6. Adding an alarm — the checklist

1. Confirm the alarm exists in Terraform and note its `period` / `evaluation_periods`. **How often
   can it change state at its theoretical maximum?** If that is more than a few times a day, it
   does not belong here yet.
2. Check its history: `aws cloudwatch describe-alarm-history --alarm-name <name>
   --history-item-type StateUpdate --max-records 50`. How often did it *actually* fire in the last
   month?
3. Write the `noiseNote`. If you cannot state the noise profile in one sentence, you do not know
   it yet.
4. Choose a severity that reflects **what a responder should drop** for it. `sev4` if the honest
   answer is "nothing".
5. Add the entry, add a unit-test case in `libs/self-monitoring/test/allowlist.spec.ts`, open a PR.
6. After a representative period, revisit against **SC-006**: *did the operator agree these were
   worth knowing about?* If not, remove it. Removal is as legitimate as addition.
