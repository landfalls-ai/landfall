# Quickstart

> **REGION NOTE (2026-07-31).** These examples use `https://us.i.posthog.com` because the deployed
> project is PostHog **US Cloud** (`536427`), not the EU region research.md Decision 1 specifies.
> That is an operator decision, recorded in Decision 1's superseded note. It adds a GDPR Chapter V
> transfer assessment to the FR-016 launch blockers (see spec.md FR-016(d)). Switching to EU later
> is one env var plus a new project token and an SPA rebuild.: Usage Analytics & Automated Drop-off Triage (038)

**Feature**: `038-usage-analytics-agent` | **Plan**: [plan.md](./plan.md)

How to stand this up, verify each slice locally, and what must be true before it goes live.

---

## 0. Launch blockers (do these before shipping, not after)

| # | Blocker | Owner |
|---|---|---|
| 1 | **A human confirms the privacy/consent posture** (research.md Decision 6). It was decided by an agent, not by counsel. | Operator |
| 2 | **Data Processing Agreement with PostHog** signed. Cannot be satisfied by code in this repo. | Operator |
| 3 | **Privacy notice on `landfalls.ai`** updated to name the processor, the purpose, the EU region, and the retention period. | Operator |
| 4 | **A real PostHog Cloud EU account** exists with one project. Nothing works without it. | Operator |
| 5 | **PostHog authorized-domains allowlist** enabled for `landfalls.ai`, `app.landfalls.ai`, `dev.landfalls.ai` — the only mitigation for the inherently-public client key. | Operator |
| 6 | **`ANALYTICS_ID_SALT`** generated per environment and stored in SSM. Treat as permanent — rotating it severs funnel continuity for every existing user. | Operator |

---

## 1. One-time provider setup

### PostHog

1. Create an account on **PostHog Cloud EU** (`https://eu.posthog.com`) — free tier, no card.
2. Create one project. Both SPAs share it, or the golden path splits into two datasets.
3. Copy the **project API key** (`phc_…`) → this becomes `VITE_POSTHOG_KEY`. **This value is
   public** — it ships in both SPA bundles and is readable by anyone viewing source. That is by
   design (write-only ingestion; it cannot read, query, or administer). Do not treat it as a secret
   and do not put it in SSM.
4. Project settings → **Authorized domains**: add the three hosts above (blocker 5).
5. Create a **personal API key** scoped to `query:read` on this project only → export as
   repository secret `POSTHOG_READ_API_KEY`. **This one is secret.**
6. Note the numeric project id → export as `POSTHOG_PROJECT_ID` in the same local environment.

### GitHub

**Correction (implementation pass, 2026-07-31):** the ORIGINAL text here (`gh secret
set POSTHOG_READ_API_KEY`, `gh variable set POSTHOG_PROJECT_ID`) was a leftover
from the agent's first, since-reversed GitHub-Actions design. It directly
contradicted research.md Decision 7, which places both values in the
**operator's own local environment** — never a repo secret/variable, since
that would provision a credential for a workflow that no longer exists. Fixed
below. Only the two labels are an actual `gh`/repo action.

```bash
# Labels — a real, one-time repo action.
gh label create analytics-regression --repo pickjonathan/landfall \
  --description "Filed automatically by the 038 funnel watcher" --color D93F0B
gh label create automated --repo pickjonathan/landfall \
  --description "Opened by automation, not a human" --color BFD4F2

# POSTHOG_READ_API_KEY / POSTHOG_PROJECT_ID are NOT repo secrets — export them
# in your OWN local shell (or a local .env the loop reads), e.g. in your
# shell profile or a gitignored .env.local:
export POSTHOG_READ_API_KEY=phx_your_personal_query_read_key
export POSTHOG_PROJECT_ID=12345
```

No PAT is needed. The loop files issues using your own already-authenticated `gh` CLI — verify with `gh auth status`.

### The salt

```bash
openssl rand -hex 32     # → the ANALYTICS_ID_SALT value
```

Add it to the `secrets` map in `deploy/aws/envs/dev/terraform.tfvars` and
`deploy/aws/envs/prod/terraform.tfvars`; `terraform apply` writes it to
`/landfall/{env}/ANALYTICS_ID_SALT` as a SecureString via 035's existing secrets module. No new
Terraform module and no new IAM — the instance role already reads that whole namespace.

---

## 2. Local development

```bash
# core-api — without the salt, GET /me simply omits analyticsId and the client stays anonymous
export ANALYTICS_ID_SALT=$(openssl rand -hex 32)
pnpm nx serve core-api

# SPAs — omit the key entirely to disable analytics (init() no-ops, track() no-ops)
export VITE_POSTHOG_KEY=phc_your_dev_key
export VITE_POSTHOG_HOST=https://us.i.posthog.com
pnpm nx serve web
pnpm nx serve marketing
```

**Both SPAs must run correctly with no PostHog configuration at all.** That is the default in CI and
for any contributor who has never heard of this feature.

---

## 3. Verifying each slice

### Slice A — Foundation

```bash
pnpm nx run product-analytics:test        # thresholds, windows, z-test, detect, fingerprint, issue, redact
curl -s -H "Authorization: Bearer $TOKEN" localhost:3001/me | jq
# expect: "analyticsId": "lf_<16 hex>"  — and no raw user id anywhere in the response
```

Confirm the same account yields the same `analyticsId` across restarts, and that a different account
yields a different one.

### Slice B — In-app funnel (US1)

1. Run the golden journeys against a dev PostHog project: sign up → create org → complete
   onboarding → create an incident → approve an agent action → send an invite.
2. Run one journey that **stops midway** (abandon at onboarding).
3. In PostHog → Insights → Funnels, build `golden-path` over the steps in data-model.md §3.
4. **Expected**: per-step conversion between every consecutive pair, with a visible drop at the
   abandoned step (US1 AS2, AS3).
5. Save the funnel to a shared dashboard — that dashboard *is* the FR-005 deliverable.
6. In devtools → Network, inspect an outgoing event: confirm **no UUID, no email, no org name**,
   and that `$ip`/`$current_url` are absent.

### Slice C — Landing funnel (US2)

1. Load the marketing site, scroll through the sections, click a CTA.
2. **Cookieless check (SC-006)** — in the console, after the visit:
   ```js
   document.cookie              // ""
   localStorage.length          // 0
   sessionStorage.length        // 0
   ```
   Any non-zero result is a hard failure of FR-013.
3. Confirm the CTA navigated to `…?lf_v=lfv_<32 hex>` and that the app **stripped the parameter
   from the address bar** on load.
4. Complete signup; confirm in PostHog that the pre-signup and post-signup events resolve to **one
   person**, so `landing.viewed → agent_action.approved` is one continuous funnel (US2 AS2).
5. Do a visit that never converts; confirm it appears as a landing-stage drop-off (US2 AS3).

### Slice D — Watcher (US3)

```bash
# Against fixtures — no network, no PostHog, no GitHub
pnpm nx run product-analytics:test

# Against real data, filing nothing
POSTHOG_READ_API_KEY=… POSTHOG_PROJECT_ID=… \
  pnpm nx run product-analytics:watch -- --dry-run

# Real run, on demand
pnpm nx run product-analytics:watch -- --dry-run   # evaluate now, print verdict, file nothing
```

Verify with the fixtures:

| Fixture | Expected |
|---|---|
| `regressed` | Exactly one issue; body carries both windows, the baseline, magnitude, z, thresholds |
| `regressed` + an open matching issue | **Zero** issues (FR-009) |
| `regressed` + a matching issue closed 3 days ago | Zero issues (14-day cooldown) |
| `low-volume` | `insufficient-data`, zero issues (FR-010) |
| `outage` (upstream volume halved) | `volume-anomaly`, zero issues |
| `recovered` | Zero issues; no close or comment is even callable (US3 AS3, FR-008) |
| any, run twice | Byte-identical verdicts and bodies (SC-007) |

---

## 4. Deploying

Static SPAs are built and uploaded by hand (035's runbook). The build-time env is the **only** place
the PostHog key enters:

```bash
VITE_API_BASE=https://api-dev.landfalls.ai \
VITE_SANDBOX_BASE=https://sandbox-dev.landfalls.ai \
VITE_POSTHOG_KEY=phc_… \
VITE_POSTHOG_HOST=https://us.i.posthog.com \
  pnpm nx build web
aws s3 sync apps/web/dist s3://landfall-dev-web --delete
aws cloudfront create-invalidation --distribution-id <id> --paths '/*'
```

**Omitting `VITE_POSTHOG_KEY` silently ships a build with analytics disabled** — the same class of
footgun 035 already documents for `VITE_API_BASE` (research.md Decision 14, finding 9). The
`deploy/aws/README.md` static-site step is updated to list all four variables together.

`apps/marketing` is deployed **only in `prod`** (`envs/dev` has no landing page), and `envs/prod`
has not been applied yet. Landing-page instrumentation is therefore fully buildable and locally
verifiable now, but produces no production data until `prod` is applied.

---

## 5. Operating the watcher — an operator-run LOCAL Claude Code loop

**Correction (implementation pass, 2026-07-31):** this section originally described a
GitHub-Actions-style hosted schedule ("runs daily at 06:00 UTC"). That was the
agent's ORIGINAL proposal, explicitly REVERSED by the operator (research.md
Decision 2) in favor of a local loop. **No workflow file exists in this repo
and none should be created.** Rewritten below to match what was actually built.

The watcher is a normal Jest-tested library (`libs/product-analytics`) plus a
thin CLI entrypoint (`libs/product-analytics/scripts/watch.ts`, wired as the
`product-analytics:watch` Nx target). Nothing schedules it — YOU run it, as
often as you like, by starting a Claude Code `/loop` against it:

```bash
# One-off, by hand — evaluate now, print verdicts, file nothing:
POSTHOG_READ_API_KEY=$POSTHOG_READ_API_KEY POSTHOG_PROJECT_ID=$POSTHOG_PROJECT_ID \
  pnpm nx run product-analytics:watch -- --dry-run

# The recurring form — a Claude Code loop, e.g. once a day while you're
# actively evaluating the feature:
/loop 24h POSTHOG_READ_API_KEY=$POSTHOG_READ_API_KEY POSTHOG_PROJECT_ID=$POSTHOG_PROJECT_ID pnpm nx run product-analytics:watch
```

On each iteration the CLI: computes `W1`/`W2`/`BASELINE` from `now`, fetches
counts from PostHog's Query API, runs the deterministic detector, prints one
`VERDICT <from>><to> <verdict>` line per transition (machine-readable — a loop
or a human can grep it), and for any `regression` verdict not already tracked
by an open/recently-closed issue, files it via your own already-authenticated
`gh` CLI and prints `FILED <fingerprint> #<number> <url>`.

Loop-friendly by construction (research.md Decision 2, contracts/watcher-issue.md):

- **Missing `POSTHOG_READ_API_KEY`/`POSTHOG_PROJECT_ID` → logs and exits 0**,
  never non-zero, so an unconfigured iteration never turns the loop red.
- **A real PostHog data-source failure exits non-zero** and files nothing —
  the loop should surface that to you rather than silently retry-and-forget.
- **Stateless** (research.md Decision 4): a loop that skips a day, is off for
  a week, or runs twice concurrently still produces exactly the right verdict
  the next time it runs. Nothing accumulates, so nothing is lost.

Practical notes:

- **A regression that begins today is confirmed in ~15 days** — that latency
  is the deliberate price of "sustained, not a blip" (needs to fill `W2` then `W1`).
- **Expect `insufficient-data` for a long time.** At current traffic, most or every
  transition will legitimately fall below the 200-entries-per-window floor.
  That is correct behaviour, not a bug: a detector that fires on 12 sessions
  is worse than none. If you want earlier signal during evaluation, set
  `LF_ANALYTICS_MIN_WINDOW_ENTRIES=50` in your local shell and accept a
  materially higher false-positive rate. Reversible.
- **Triage every issue by hand.** They deliberately do **not** carry the entry label
  that this repo's autonomous build pipeline consumes (research.md Decision 9) —
  an automated detector must not be able to trigger an automated build.
  Adding that label later is a one-line, reversible opt-in once you trust
  the detector's precision.
- **The watcher never closes anything.** Even after a metric recovers, a human closes
  the issue (US3 AS3) — `IssueTracker` (ports.ts) structurally has no update/
  comment/close method at all. A closed fingerprint is then on a 14-day
  cooldown before it can re-file.
- **The accepted tradeoff:** the check runs only while you're running the loop. There is
  no guaranteed cadence, no run history, and no alert if the loop itself
  stops. Given the detector's ~15-day window, a missed day costs essentially
  nothing. Migrating to a hosted GitHub Actions schedule later is a workflow
  file and nothing else — the CLI/lib don't change.

---

## 6. Rollback

Every part is independently reversible with no data migration:

| To disable | Do |
|---|---|
| The watcher | Stop running the local loop, or remove `POSTHOG_READ_API_KEY` from your environment (the CLI then logs and exits 0) |
| All collection | Rebuild both SPAs without `VITE_POSTHOG_KEY` |
| Just the landing page | Rebuild `marketing` without the key; `web` is unaffected |
| Pseudonymous identity | Unset `ANALYTICS_ID_SALT`; `GET /me` omits `analyticsId` and clients fall back to anonymous |

Nothing to migrate, nothing to unwind — this feature adds no schema, no table, and no event type.

---

## 7. Implementation pass notes (2026-07-31)

Recorded per T060/T061. This pass implemented and locally verified Slices A–D
(`libs/product-analytics` + `apps/web`/`apps/marketing` instrumentation + the
watcher CLI) entirely offline, per its operating constraints:

- **No PostHog account was created and no `terraform apply` was run** — both
  are explicitly out of scope for an implementing agent (T003/T004 remain
  `[OPS]`, unchecked). Consequently **there is no saved funnel/dashboard URL
  to record here yet** (T030, also `[OPS]`) — once a human completes T003/T004
  and stands up the `golden-path` funnel per §1/Slice B above, its URL belongs
  in this section.
- **Two stale GitHub-Actions-era passages were found and fixed in this file**
  during the T061 walkthrough: §1's GitHub block was minting a repo
  secret/variable for `POSTHOG_READ_API_KEY`/`POSTHOG_PROJECT_ID` (directly
  contradicting research.md Decision 7, which places both in the operator's
  local environment only), and §5/§6 described a daily 06:00 UTC hosted
  schedule and a `schedule:` trigger to remove — both leftovers from the
  agent's original design that the operator explicitly reversed (research.md
  Decision 2). Both are corrected in place above with an inline note.
  `contracts/watcher-issue.md` §6 ("Workflow contract") is ALSO stale in the
  same way — a YAML `on: schedule:` block — but contracts are left as
  point-in-time design records rather than edited after the fact; the
  authoritative behavior is research.md Decision 2 + this file + the actual
  code (`libs/product-analytics/scripts/watch.ts`, `project.json`'s `watch`
  target). No `.github/workflows/*` file exists anywhere in this feature.
- **Slices A/B/C/D were all verified against Jest fixtures and unit tests**
  (98 tests in `product-analytics`, 36 in `web`, 14 in `marketing`, 6 in
  `core-api`, all passing) plus real `vite build` runs for both SPAs and a
  real `nx build core-api` — not against a live PostHog project, since one
  does not exist yet. The manual PostHog-console steps in §3 Slice B/C (build
  the funnel, inspect outgoing events in devtools) still need a human with a
  real project to execute end-to-end.
- **No other deviations from research.md/data-model.md/the contracts were
  needed.** Two number choices were the implementer's own where the source
  documents didn't fully pin them down: `relativeDrop`/`absoluteDrop` on
  `DetectResult` report the WORSE (larger-magnitude) of the two windows,
  while `z` reports the WEAKER (smaller, more conservative) of the two —
  this exactly reproduces contracts/watcher-issue.md §5's own worked example
  numbers (relative -44.8%→-44.7% at full precision, absolute -6.5pp, z≈4.9,
  all matching the W1/W2/baseline figures given there) and is documented
  inline in `libs/product-analytics/src/detect.ts`.
