# Method: Reading Shadow-Mode Friction

**Status**: verified. The query shape below was checked against the actual
runtime path the log line takes (`shadow-report.ts` → `StructuredLogger` →
`main.ts`'s app-wide logger), not assumed from `shadow-report.ts` alone — see
§1's callout, a correction to this document's own earlier draft. The worked
example in §3 is the real, unedited output of the shipped
`shadowExclusions`/`shadowReportRecord` functions against a small fixture,
not invented numbers.

This method turns a release's worth of `admission.shadow.would-exclude` log
lines into an answer to: **would turning the admission gate on for real have
punished investigators, and if so, which bar caused it?**

---

## 1. Where the data lives, and the one non-obvious thing about its shape

Every would-be exclusion is one JSON line, emitted by
`logShadowExclusions()` (`apps/core-api/src/vetting/shadow-report.ts`) at
three call sites — `diagnosis.service.ts` (boundary `diagnosis` and
`diagnosis-opening`), `chat-reaction.service.ts` (`chat-reaction`), and
`incidents.controller.ts` (`edge-timeline`) — via each service's own
`Logger` from `@nestjs/common`.

**The correction this document makes to its own earlier draft**: that
`Logger` is not console output. `apps/core-api/src/main.ts` boots the whole
app with `logger: createLogger('core-api')`
(`libs/observability/src/logging/structured-logger.ts`), which is a global
override — every `new Logger(X)` call in the process, this one included,
routes through `StructuredLogger`. Feature 039's own contract
(`specs/039-budget-observability-logs/contracts/log-groups.md` §3) lists the
CloudWatch-discoverable top-level fields for `StructuredLogger` output:
`level`, `message`, `context`, `timestamp`, `traceId`, `spanId`, `details.*`.

`logShadowExclusions` calls `logger.log(JSON.stringify(rec))` — a **string**.
`StructuredLogger.emit()`'s `stringifyMessage()` leaves an already-string
message untouched, so the shadow record's fields (`event`, `slug`,
`incidentId`, `boundary`, `viewerKind`, `count`, `seqs`, `byClass`,
`missing`) land **nested inside the outer `message` field as escaped JSON
text** — they are NOT promoted to their own top-level CloudWatch fields. A
real emitted line looks like this (verified by constructing one from the
shipped functions, then wrapping it exactly as `StructuredLogger` would):

```json
{"level":"log","message":"{\"event\":\"admission.shadow.would-exclude\",\"slug\":\"acme\",\"incidentId\":\"inc-42\",\"boundary\":\"diagnosis\",\"viewerKind\":\"agent\",\"count\":3,\"seqs\":[0,3,4],\"byClass\":{\"causal\":2,\"correlation\":1},\"missing\":{\"corroborators\":3,\"memberCorroborator\":2,\"humanInChain\":2,\"verification\":3}}","context":"DiagnosisService","timestamp":"2026-08-31T12:00:00.000Z"}
```

**This changes how you query it**: `filter event = "..."` (treating `event`
as a first-class field) does not work — `event` does not exist as a
top-level field. Every filter below matches against `@message`'s raw text
instead, escaped quotes included, which works regardless because CloudWatch
Logs Insights `like`/`filter` operate on the raw stored string.

## 2. The query

CloudWatch Logs Insights, against `/landfall/{environment}/core-api`
(039's naming convention) — or, for local/dev verification without
CloudWatch, the equivalent `docker compose logs core-api | grep` shown
after each Insights query.

**Q1 — fetch every would-be exclusion for one org over the release window:**

```
fields @timestamp, @message
| filter @message like /"event":"admission.shadow.would-exclude"/
| filter @message like /"slug":"acme"/
| sort @timestamp asc
```

Local/dev equivalent:
```sh
docker compose logs core-api --since 2026-08-24T00:00:00Z \
  | grep 'admission.shadow.would-exclude' \
  | grep '"slug":"acme"'
```

**Q2 — total would-be-exclusion count and the seq list, via `parse` on the scalar `count` field:**

```
fields @timestamp, @message
| filter @message like /"event":"admission.shadow.would-exclude"/
| filter @message like /"slug":"acme"/
| parse @message '\"count\":*,\"seqs\"' as excludeCount
| stats sum(excludeCount) as totalWouldExclude, count(*) as linesEmitted
```

`excludeCount` is per-line (per agent turn/boundary invocation), not
per-claim — a claim held back across several turns emits several lines, each
counted here. That is intentional: it is "how much friction was felt," not
"how many distinct claims were affected." For a **distinct-claim** count,
Q1's raw lines must be de-duplicated by `(incidentId, seq)` pairs outside
Insights (export Q1's results and dedupe), since `seqs` is an array and
Insights' `parse` cannot cleanly destructure a variable-length array.

**Q3 — the `byClass` and `missing` breakdowns: export, don't aggregate in Insights.**

Both `byClass` and `missing` are variable-key JSON objects (the keys are
claim classes / bar-shortfall names, not fixed across every line the same
way `count` is a fixed scalar). CloudWatch Logs Insights' `parse` command is
glob-based and cannot cleanly enumerate an object's keys. The honest,
working method: run Q1, export the matching lines (Insights' "Export
results" or `aws logs start-query`/`get-query-results` via the CLI), then
either open them in a spreadheet/`jq` and sum each `byClass.*`/`missing.*`
key across lines, or use the one-liner below against an exported line
file:

```sh
jq -r '.message | fromjson | [.byClass, .missing]' exported-lines.jsonl \
  | jq -s 'reduce .[] as $x ({byClass:{}, missing:{}};
      .byClass += ($x[0] // {} | with_entries(.value += (.byClass[.key] // 0))) ,
      .missing += ($x[1] // {} | with_entries(.value += (.missing[.key] // 0))))'
```

(Simpler in practice: paste the exported `message` values into any
spreadsheet tool that can parse JSON columns and sum by key — the point is
that Insights alone cannot do this last step, and pretending otherwise would
give a worked method that silently fails on the one part operators actually
need.)

## 3. Distinguishing "zero friction" from "shadow never ran" (Edge Case)

**Zero matching lines from Q1 is ambiguous on its own** — it means either
"shadow ran and found nothing to exclude" or "this org was never in
`shadow`/`on` mode for the window, or had no incidents at all." Cross-check
before reporting a friction verdict:

```
GET /o/:slug/admission-policy
```
— confirm `enabledAt` predates the window being measured (if `enabledAt` is
absent or the org's `mode` was `off` for the whole window, shadow never ran —
report "not measured," never "zero friction").

```
GET /o/:slug/incidents?...
```
— (or the equivalent incident-count query for the window) confirms the org
actually had activity. Zero would-be-exclusion lines **and** nonzero
incident/claim activity **and** `enabledAt` predating the window together is
what a genuine "zero friction" verdict requires — any one of the three
missing means "not measured," not "measured and clean."

## 4. Worked example (real output, not invented — SC-003's reproducibility fixture)

Fixture: an incident room with five claims staged over `shadow-mode.spec.ts`'s
existing actors (`bot` = an agent author, `dana`/`ravi` = human members), run
through the shipped `shadowExclusions`/`shadowReportRecord` functions
directly (not through the HTTP stack — this is a pure projection, so the
numbers below are exactly reproducible by any second operator who runs the
same five claims through the same functions):

- seq 0 — `causal`, staged by the agent, never corroborated.
- seq 1 — `observation`, staged by Dana, corroborated by Ravi (**crosses its
  bar — not excluded**, absent from the output below).
- seq 3 — `correlation`, staged by the agent, never corroborated.
- seq 4 — `causal`, staged by Dana (human author), never corroborated.

Resulting record (`shadowReportRecord`, boundary `diagnosis`, org `acme`,
incident `inc-42`):

```json
{
  "event": "admission.shadow.would-exclude",
  "slug": "acme",
  "incidentId": "inc-42",
  "boundary": "diagnosis",
  "viewerKind": "agent",
  "count": 3,
  "seqs": [0, 3, 4],
  "byClass": { "causal": 2, "correlation": 1 },
  "missing": { "corroborators": 3, "memberCorroborator": 2, "humanInChain": 2, "verification": 3 }
}
```

**The friction sentence this produces** (the format Q2/Q3 above build toward
for a real release):

> 3 would-be exclusions across 1 incident this window (2 `causal`, 1
> `correlation`). Every one was short on `corroborators` (3/3) and would also
> have needed a platform `verification` (3/3) to substitute for one — 2 of 3
> were additionally short a `memberCorroborator`. No claim was blocked purely
> on `humanInChain` alone; the two that were short a human were also short
> everything else.

Two operators handed the same five-claim fixture and this method arrive at
the same `count: 3`, the same `byClass`/`missing` breakdown, and the same
sentence — SC-003's actual test.

## 5. Connecting a finding to an action (FR-004)

If one `missing.*` key dominates for the `incident` kind — in the worked
example above, `corroborators` and `verification` are tied at 3/3, so both
are candidates — the remediation path is the existing tighten-only per-kind
override:

```
PATCH /o/:slug/admission-policy
{ "kinds": { "incident": { "bars": { "<class>": { "corroborators": <n> } } } } }
```

**The ceiling, verified against a real rejection** (see
`admission-gate-runbook.md` §4 for the full request/response): this can only
move a kind's bar **toward or past the shipped default** (tighten), never
loosen below it, and a request that would cross `PRODUCT_FLOOR`
(`libs/vetting/src/kinds.ts`) is rejected with `422` and a named violation
per field — nothing is silently clamped or partially applied. If the friction
data suggests a bar needs to be *loosened* below the shipped default, that is
not something this override can do — it is a product-floor decision, out of
an individual operator's reach by design, and out of this method's scope to
work around.

## What this method explicitly does not cover

- A dashboard, alert, or automated threshold — this is a manual, operator-run
  method (FR-008: no production code change). Continuous friction monitoring
  is a follow-up feature, not this one.
- Making the actual shadow → on decision — this method informs it;
  `admission-gate-runbook.md` executes it once made.
