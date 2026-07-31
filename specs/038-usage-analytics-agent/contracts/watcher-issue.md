# Contract: Watcher — Funnel Read, Detection, and Automated Issue

**Feature**: `038-usage-analytics-agent` | **Runs as**: an operator-run local Claude Code loop invoking the `product-analytics` detector CLI (research.md Decision 2)

Covers the three interfaces the watcher touches: how it reads funnel counts, the ports it is built
on (so the whole thing is testable without network), and the exact shape of the issue it files.

---

## 1. Ports (test seams)

```ts
export interface FunnelDataSource {
  fetchStepCounts(input: {
    funnelId: string;
    transitions: StepTransition[];
    windows: MeasurementWindow[];
    conversionWindowHours: number;
  }): Promise<StepCounts[]>;
}

export interface IssueTracker {
  listAutomated(state: 'open' | 'closed'):
    Promise<Array<{ number: number; body: string; closedAt?: string }>>;
  create(input: { title: string; body: string; labels: string[] }):
    Promise<{ number: number; url: string }>;
}
```

`runWatch({ source, tracker, thresholds, now, logger })` is a pure orchestration over these. Both
ports have fixture-backed fakes in `test/fixtures/`, so **every detection and filing path is unit-
tested with no network access in CI** — the same posture features 018 and 028 take for their
Slack/PagerDuty adapters.

`IssueTracker` has **no `update`, `comment`, or `close` method.** That is deliberate: FR-008 and
US3 AS3 forbid the watcher touching an issue after creation, and the absence of the method makes
that violation impossible rather than merely discouraged.

---

## 2. Reading funnel counts (PostHog Query API)

`POST {POSTHOG_HOST}/api/projects/{POSTHOG_PROJECT_ID}/query/`
Header: `Authorization: Bearer {POSTHOG_READ_API_KEY}` (personal key, `query:read` scope only).

One HogQL query per transition per window, shaped as:

```sql
-- entries: distinct persons who did `from` inside the window
-- conversions: of those, how many did `to` within {conversionWindowHours} of their FIRST `from`
SELECT
  count(DISTINCT e.person_id)                                        AS entries,
  countIf(DISTINCT e.person_id, c.first_to IS NOT NULL
          AND c.first_to <= e.first_from + INTERVAL {hours} HOUR)    AS conversions
FROM (...)                                                            -- first `from` per person in window
LEFT JOIN (...) c USING (person_id)                                   -- first `to` per person at/after that
```

*(Exact HogQL is an implementation detail; the contract is the returned `{ entries, conversions }`
per `(transition, window)`.)*

**Failure modes** (spec Edge Cases, FR-010):

| Condition | Behaviour |
|---|---|
| Non-2xx, timeout, or malformed response | Log, exit **non-zero** so the run is visibly red. **File nothing.** Retried by the next daily run. |
| Query returns zero rows / zero entries | Verdict `insufficient-data`. Never a regression. |
| Free-tier quota exhausted (a data gap) | Falls out as `insufficient-data` via the volume gates — never a false drop-off. |

Read-only: the watcher never writes to PostHog.

---

## 3. Detection

Pure. `detectStep(counts, thresholds) → Verdict` (data-model.md §9). All six gates
(research.md Decision 3) must pass **independently in both `W1` and `W2`** for `verdict ===
'regression'`.

**Determinism contract (FR-014 / SC-007)**: given the same `StepCounts[]`, the same `thresholds`,
and the same `now`, `runWatch` produces byte-identical verdicts and byte-identical issue bodies.
There is no language-model call, no randomness, no wall-clock read outside the injected `now`, and
no dependence on prior runs. `detect.spec.ts` asserts this by running twice and deep-comparing.

---

## 4. Duplicate suppression (FR-009)

**Fingerprint**: `${funnelId}:${from}>${to}` — magnitude deliberately excluded, so a regression that
deepens is still the same regression.

**Marker** (invisible when rendered, exact-matchable, survives human edits to the prose):

```html
<!-- lf-analytics-regression: golden-path:landing.cta_clicked>signup.completed -->
```

**Decision order** before filing:

1. `listAutomated('open')` — a body containing the marker → **skip**, no issue, **no comment**.
2. `listAutomated('closed')` — a body containing the marker closed less than `reFileCooldownDays`
   (14) ago → **skip**.
3. Otherwise → `create(...)`.

Concurrency: two simultaneous runs could both pass the check and file twice. Accepted — the cron
fires once daily, and `concurrency: { group: analytics-watch, cancel-in-progress: false }` on the
single-operator local loop makes overlap effectively impossible (one machine, one loop, one iteration at a time).

---

## 5. The automated issue

**Labels**: `analytics-regression`, `automated`.
**Deliberately absent**: the entry label consumed by this repo's autonomous build pipeline
(research.md Decision 9) — a human triages every one of these.

**Title**: `Funnel regression: {from} → {to} (−{relativeDropPct}%)`

**Body** (deterministic template, FR-015 — every number a human might want to check is inline):

```markdown
<!-- lf-analytics-regression: golden-path:landing.cta_clicked>signup.completed -->

**Automated detection — no human noticed this first.** Filed by the 038 funnel watcher.
This issue proposes only; nothing has been changed.

## What regressed

Funnel `golden-path`, step transition **`landing.cta_clicked` → `signup.completed`**.

| Window | Range (UTC) | Entries | Conversions | Rate |
|---|---|---|---|---|
| W1 (most recent 7d) | 2026-07-24 → 2026-07-30 | 1,204 | 96 | **7.97%** |
| W2 (prior 7d)       | 2026-07-17 → 2026-07-23 | 1,131 | 101 | **8.93%** |
| Baseline (28d)      | 2026-06-19 → 2026-07-16 | 4,880 | 704 | **14.43%** |

- Relative drop: **−44.8%** (threshold: ≥ 30%)
- Absolute drop: **−6.5 pp** (threshold: ≥ 5.0 pp)
- Significance: z = **4.91** (threshold: ≥ 2.33, p < 0.01)
- Sustained across **2** consecutive non-overlapping 7-day windows.

## Why this is not noise

- Both windows independently passed every gate.
- Upstream volume held (W1 entries are 98.7% of the baseline's per-7-day rate; the
  volume-anomaly guard trips below 50%), so this is a conversion change, not a traffic change.
- The baseline window does not overlap either evaluation window.

## Suggested next step

Someone landed on the app from a landing-page CTA and did not finish signing up.
Check, in order: the signup route reached by the CTA, recent changes to the registration
form or its validation, and any auth/session errors in that period.

## How to verify

Re-run the check: `pnpm nx run product-analytics:watch -- --dry-run`
Or open the `golden-path` funnel in PostHog and set the date range to the windows above.

<sub>Thresholds: rel ≥ 30% · abs ≥ 5.0pp · z ≥ 2.33 · min 200 entries/window ·
min 800 baseline entries · 2 sustained windows · 72h conversion window.
Detection is deterministic — same data in, same issue out.</sub>
```

The "Suggested next step" is **rule-derived from which transition regressed**, not generated. Each
of the 6 transitions has a fixed, human-written hint in `issue.ts`. No model call (FR-014).

---

## 6. Workflow contract — SUPERSEDED, kept as a point-in-time design record

> **⚠️ STALE.** The YAML below was this contract's ORIGINAL design (a scheduled
> GitHub Actions workflow) before the operator's Decision 2 (research.md)
> reversed it in favor of an operator-run LOCAL Claude Code loop. **No
> `.github/workflows/*` file exists in this feature and none should be
> created.** The guard behavior described below (missing
> `POSTHOG_READ_API_KEY` → log + exit 0; `--dry-run` support) is exactly what
> was implemented — just invoked by the operator's own loop instead of a
> `schedule:` trigger. See `quickstart.md` §5 for the actual invocation and
> the CLI at `libs/product-analytics/scripts/watch.ts` (wired as the
> `product-analytics:watch` Nx target) for the real entrypoint. Left in place
> rather than deleted, since it's still useful as documentation of what a
> future hosted-schedule migration would look like (the CLI itself doesn't
> change — only how it's invoked).

```yaml
name: analytics-watch
on:
  schedule: [{ cron: '0 6 * * *' }]     # daily 06:00 UTC — NOT how this actually runs; see note above
  # invoked directly by the operator's loop; --dry-run supported for a manual check
concurrency: { group: analytics-watch, cancel-in-progress: false }
permissions:
  issues: write                          # the ONLY write permission
  contents: read
```

- Guarded like `deploy.yml`: if `POSTHOG_READ_API_KEY` is absent the job **logs and exits 0**, so an
  unconfigured repo is never red.
- `--dry-run` prints the verdicts and the rendered issue body and files nothing.
- Runtime ≈ 1–2 minutes/run (~30–60 min/month of the free 2,000). Moot in the local-loop
  form actually shipped — it consumes no CI minutes at all (FR-011/SC-005).

## 7. Verification checklist

| Requirement | Check |
|---|---|
| FR-006 | Workflow has a `schedule` trigger |
| FR-007 | Fixture with a seeded sustained regression → exactly one `create()` with correct evidence |
| FR-008 | `IssueTracker` exposes no mutate/close method; repo working tree unchanged after a run |
| FR-009 | Second run against the same fixture with the issue open → zero `create()` calls |
| FR-010 | Low-volume fixture → `insufficient-data`, zero `create()` calls |
| FR-014 / SC-007 | Two runs over identical input → identical verdicts and identical bodies |
| FR-015 | Rendered body contains both windows, the baseline, magnitude, z, and all thresholds |
| US3 AS3 | Recovery fixture → no new issue; no close/comment call is even possible |
| Edge case | Query-API failure fixture → non-zero exit, zero `create()` calls |
