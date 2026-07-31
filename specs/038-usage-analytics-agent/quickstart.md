# Quickstart: Usage Analytics & Automated Drop-off Triage (038)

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

```bash
gh secret set POSTHOG_READ_API_KEY --repo pickjonathan/landfall
gh variable set POSTHOG_PROJECT_ID --repo pickjonathan/landfall --body '12345'
gh label create analytics-regression --repo pickjonathan/landfall \
  --description "Filed automatically by the 038 funnel watcher" --color D93F0B
gh label create automated --repo pickjonathan/landfall \
  --description "Opened by automation, not a human" --color BFD4F2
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
export VITE_POSTHOG_HOST=https://eu.i.posthog.com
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
VITE_POSTHOG_HOST=https://eu.i.posthog.com \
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

## 5. Operating the watcher

- **Runs daily at 06:00 UTC.** A regression that begins today is confirmed in ~15 days — that
  latency is the deliberate price of "sustained, not a blip".
- **Expect `insufficient-data` for a long time.** At current traffic, most or every transition will
  legitimately fall below the 200-entries-per-window floor. That is correct behaviour, not a bug: a
  detector that fires on 12 sessions is worse than none. If you want earlier signal during
  evaluation, set `LF_ANALYTICS_MIN_WINDOW_ENTRIES=50` in your local loop environment and accept a
  materially higher false-positive rate. Reversible.
- **Triage every issue by hand.** They deliberately do **not** carry the entry label that this
  repo's autonomous build pipeline consumes (research.md Decision 9) — an automated detector must
  not be able to trigger an automated build. Adding that label later is a one-line, reversible
  opt-in once you trust the detector's precision.
- **The watcher never closes anything.** Even after a metric recovers, a human closes the issue
  (US3 AS3). A closed fingerprint is then on a 14-day cooldown before it can re-file.

---

## 6. Rollback

Every part is independently reversible with no data migration:

| To disable | Do |
|---|---|
| The watcher | Delete or comment out the `schedule:` trigger, or remove `POSTHOG_READ_API_KEY` (the job then logs and exits 0) |
| All collection | Rebuild both SPAs without `VITE_POSTHOG_KEY` |
| Just the landing page | Rebuild `marketing` without the key; `web` is unaffected |
| Pseudonymous identity | Unset `ANALYTICS_ID_SALT`; `GET /me` omits `analyticsId` and clients fall back to anonymous |

Nothing to migrate, nothing to unwind — this feature adds no schema, no table, and no event type.
