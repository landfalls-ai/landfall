# Research: Usage Analytics & Automated Drop-off Triage (038)

**Feature**: `038-usage-analytics-agent` | **Date**: 2026-07-31 | **Plan**: [plan.md](./plan.md)

Phase 0 output. Every decision below is either (a) a buy-vs-build evaluation required by
Constitution Principle I, or (b) one of the concretely-deferred decisions the spec's Assumptions
section explicitly punted to planning.

> **Agent-decided.** Nobody reviewed these before they were written. Decisions 1, 6, 7 and 9 in
> particular change either the security posture or the legal posture of the product and are
> called out again in `plan.md` under "Decisions needing human review".

---

## Decision 1 — Analytics collector: PostHog Cloud (~~EU~~ **US** region)

> ⚠️ **SUPERSEDED IN PART — operator decision, 2026-07-31.** The operator's existing PostHog
> account is on **US Cloud**, and they elected to use it rather than stand up an EU project.
> The wired configuration is therefore project `536427`, host `https://us.i.posthog.com`,
> token `phc_x8Rc…` (public write-only ingestion key). The EU rationale below is preserved
> because it is still the *right* answer on the merits — it simply is not what is deployed.
>
> **What this changes, and it is not cosmetic.** The EU choice existed to remove a **GDPR
> Chapter V international-transfer assessment** from the critical path for anonymous,
> EU-reachable visitors to the public marketing site. Sending that data to US Cloud puts that
> assessment **back in scope**. It also weakens one leg of Decision 6's consent posture, which
> cited the EU region as part of "the strongest data-minimization position available".
>
> **Consequences to carry into the FR-016 launch review** (counsel sign-off, DPA, privacy
> notice — all still hard blockers):
> 1. Counsel must now assess the transfer mechanism (PostHog's DPA + SCCs / Data Privacy
>    Framework status), not merely the consent question.
> 2. The privacy notice must disclose US processing, not just "an analytics processor".
> 3. The mitigations that made this defensible remain in force and matter more now, not less:
>    nothing is stored on any visitor's device, no autocapture, no session replay, IP is
>    denylisted, and only enumerated events are sent. The data reaching the US is pseudonymous
>    and minimal.
>
> **Reversibility**: moving to EU later is one env var (`posthog_host`) plus a new project token
> and an SPA rebuild — no code change. Historical events do not migrate between regions.

**Original decision (still the recommended target)**: PostHog Cloud, **EU region**
(`https://eu.i.posthog.com`), free tier (~1M events/month, 1-year event retention). One project
shared by both SPAs.

**Rationale**:

- **The vendor choice was made by the user before this spec** — self-hosting, Plausible, and Umami
  were all excluded up front. This decision therefore only settles the *region* and the *plan*.
- PostHog is the only free-tier option in the set that ships **funnel analysis with per-step
  conversion** as a first-class product (FR-003, FR-005). Plausible/Umami are page-analytics tools;
  reproducing per-step funnels on top of them would mean building the thing Principle I says not to
  build.
- **EU region** because the events include behavioural data about anonymous EU-reachable visitors
  to a public marketing site. Keeping the processing inside the EU removes a Chapter V
  international-transfer analysis from the critical path entirely. The free tier, the API surface,
  and the SDKs are identical between regions; the only cost is that the host URL must be set
  explicitly (the JS SDK defaults to US).
- Both SPAs must share **one project**, or the landing-page and in-app halves of the golden path
  land in separate datasets and FR-003 ("one continuous funnel") is unachievable.

**Alternatives considered**:

| Option | Why rejected |
|---|---|
| PostHog US region | Works identically, but makes the transfer question live for EU visitors for no benefit. **← This is what was actually deployed** (operator decision 2026-07-31 — an existing US account). The objection stands and is now a live obligation on the FR-016 review, not a rejected alternative. |
| Self-hosted PostHog | Excluded by the user. Would also need a container + Postgres + ClickHouse — impossible inside 035's $200 one-time budget and its single small EC2 instance. |
| Plausible / Umami (hosted) | No per-step funnel product on the free tier; would require building funnel computation ourselves (violates Principle I). |
| OpenTelemetry / `libs/observability` | Wrong tool. That is *operational* telemetry (spans, health, audit) about system behaviour. Product funnels need person-scoped, long-retention, session-joined behavioural events with a funnel query engine. Reusing it would mean building an analytics product inside an APM pipeline. **This feature deliberately does not touch `libs/observability`.** |

**Cost check (FR-011 / SC-005)**: PostHog free tier absorbs 1M events/month at $0. At the traffic
levels this product plausibly sees during the 035 evaluation window, the ceiling is not close.
No credit card, no auto-upgrade — PostHog's free tier stops ingesting rather than billing when the
allowance is exhausted, which is the behaviour we want (and which the spec's Edge Cases already
treat as "insufficient data", never as a false drop-off). **Zero new recurring spend.**

---

## Decision 2 — Scheduling mechanism for the recurring check: an operator-run local Claude Code loop

> **⚠️ OPERATOR DECISION (2026-07-31) — this reverses the agent's original choice.** The agent
> selected a scheduled GitHub Actions workflow and explicitly *rejected* a local loop on the
> grounds that it "depends on one laptop being awake… fine for an interactive build loop, not for
> a monitoring check". The operator overruled that and chose the local loop. The rejected
> reasoning is preserved verbatim in the alternatives table below, because the availability
> tradeoff it identifies is **real and now applies**.

**Decision**: The watcher runs as an **operator-run local Claude Code loop** on the operator's own
machine. Each cycle the loop invokes a **deterministic CLI** over the pure detection lib
(`libs/product-analytics`); if the verdict is `regression`, the loop files the templated issue
using the operator's **already-authenticated `gh` CLI**. It is **not** a GitHub Actions workflow,
and **not** a `@Cron` inside `core-api`.

**What this means concretely — the feature deploys nothing.** There is no workflow file, no
scheduled job, no new deployable, and no new runtime surface anywhere in the product. The repo
gains a normal Jest-tested library plus a CLI entrypoint; the scheduling lives entirely outside
the repo, in how the operator chooses to run it.

**Rationale**:

- **The credential argument still holds, and gets stronger.** The output of this job is *a GitHub
  issue in this repository*. The local loop uses the operator's existing `gh` authentication —
  so there is **no PAT to mint, no repo secret to store, no SSM entry, and nothing to rotate**.
  It never puts a long-lived GitHub write credential inside `core-api` (a multi-tenant,
  internet-facing service holding customer incident data), which was the decisive objection to
  the in-service option and remains so.
- **No new egress from the product.** `core-api` gains no outbound dependency on `github.com` or
  `posthog.com`. The only server-side change in this whole feature is one derived, read-only field
  on an existing endpoint (Decision 5).
- **Principle VI is no longer implicated at all.** The original Actions design was a documented
  deviation (a scheduled job outside the NestJS monorepo apps). With the local loop, *nothing is
  deployed and nothing is scheduled inside the product*, so there is no deviation to justify —
  the repo's contribution is an ordinary library and CLI, exactly like every other lib.
- **Cost: $0**, and it no longer consumes the shared GitHub Actions minute allowance.
- **Determinism is preserved** (FR-014 / SC-007). Claude supplies the cadence and the judgement
  about *when to bother the operator*; it does **not** compute or narrate the statistics. Every
  number in a filed issue comes from the deterministic detector, so re-running on unchanged data
  yields a byte-identical verdict. See Decision 11.

**Accepted tradeoff — stated plainly**: the check runs **only when the operator is running the
loop**. There is no guaranteed cadence, no run history, and no alert if the loop itself stops. A
regression that appears while the loop is not running is simply detected later. This materially
weakens SC-002's "without any human having to notice it first" — the operator must still notice
that *the watcher* is running, even if not that the *regression* happened. **This is accepted.**
Given the detector's ~15-day window and the reality that most steps will report
`insufficient-data` at current traffic (Decision 3), a missed day costs essentially nothing; the
design can be moved to a hosted schedule later with no change to the lib, because all the logic
already lives there.

**Alternatives considered**:

| Option | Why rejected |
|---|---|
| **Scheduled GitHub Actions workflow** (`cron: '0 6 * * *'`) — *the agent's original choice* | Rejected by the operator in favour of the local loop. Its genuine advantages, for the record: a guaranteed daily cadence independent of any laptop, an auto-minted job-scoped `GITHUB_TOKEN`, and visible run history. Remains the obvious migration target if the local loop proves unreliable — the detector CLI is the same either way, so switching is a workflow file and nothing else. |
| `@nestjs/schedule` `@Cron` in `core-api` (the in-repo precedent: `SloEvaluatorService`, feature 032, with a Redis single-flight lock) | Genuinely the established pattern, and the default assumption going in. Rejected on the credential argument: it would require a long-lived GitHub write credential inside a multi-tenant internet-facing service. Also stops running exactly when 035's Budget Action stops the EC2 instance. The precedent is not abandoned — `SloEvaluatorService` remains right for anything that runs *inside* the product for *tenants*; this runs *outside* the product for *the operator*. |
| A separate deployed NestJS worker service | A whole new deployable for one daily HTTP call. Violates the spirit of Principle I and adds cost inside a $200 budget. |

---

## Decision 3 — Regression thresholds: concrete numbers

**Decision**: A step transition is reported as a regression only when **every** gate below holds
**independently in each of two consecutive, non-overlapping 7-day windows**, measured against a
shared 28-day baseline.

### Windows (all UTC, complete days only — the current partial day is never included)

Let `T` = today 00:00 UTC.

| Name | Range | Length |
|---|---|---|
| `W1` (most recent) | `[T−7, T−1]` | 7 days |
| `W2` (prior) | `[T−14, T−8]` | 7 days |
| `BASELINE` | `[T−42, T−15]` | 28 days |

The baseline **does not overlap** either evaluation window, so a sustained regression cannot
contaminate the baseline it is measured against, and re-running the job on the same day yields
byte-identical windows (SC-007, determinism).

### Gates (ALL must hold, in BOTH `W1` and `W2`)

| # | Gate | Threshold | Why this number |
|---|---|---|---|
| G1 | **Minimum window volume** | ≥ **200** entries at the upstream step, per window | Below ~200 the binomial noise on a conversion rate swamps a 30% relative move. This is the FR-010 floor. |
| G2 | **Minimum baseline volume** | ≥ **800** upstream entries **and** ≥ **20** conversions in `BASELINE` | 800 = 4 × the window floor (the baseline is 4× as long). The ≥20-conversion rule stops a near-zero-conversion step from producing a meaningless baseline rate. |
| G3 | **Volume-anomaly guard** | window upstream entries ≥ **50%** of the baseline's per-7-day rate | A real outage crushes numerator *and* denominator. If traffic itself halved, this is a traffic event, not a conversion regression — verdict `volume-anomaly`, no issue. Directly answers the spec's "outage suppressing normal usage" edge case. |
| G4 | **Relative drop** | `rate_window ≤ 0.70 × rate_baseline` (≥ **30%** relative) | The magnitude that reads as "something broke", not "the mix shifted". |
| G5 | **Absolute drop** | `rate_baseline − rate_window ≥ 0.05` (≥ **5 percentage points**) | Paired with G4 deliberately. G4 alone fires on 4% → 2.7% (noise-shaped, nobody cares); G5 alone fires on 90% → 84% (large absolute, small relative, usually seasonal). Requiring both kills the two classic false-positive families. |
| G6 | **Statistical significance** | one-sided two-proportion **z ≥ 2.33** (p < 0.01) | The only gate that scales with volume: a step with 210 entries needs a bigger observed drop than one with 20,000. Pure arithmetic, no library, fully deterministic. |

### Verdict values (FR-010)

`ok` · `insufficient-data` (G1 or G2 failed) · `volume-anomaly` (G3 failed) · `regression`
(all gates passed). **An issue is filed only for `regression`, and only when both `W1` and `W2`
return `regression`.** `insufficient-data` and `volume-anomaly` are reported in the job log and
never escalate — this is the concrete mechanism behind FR-010 and the spec's "brand-new step"
edge case.

### Detection latency

A regression that starts on day 0 is confirmed on **day ~15** (it must fill `W2` and then `W1`).
That is the deliberate price of "sustained, not a blip" (US3 AS1).

### Configurability and the traffic reality

Every number above is a default in `DEFAULT_THRESHOLDS` and overridable via environment variables in the operator's local loop environment
(`LF_ANALYTICS_MIN_WINDOW_ENTRIES`, `…_MIN_BASELINE_ENTRIES`, `…_RELATIVE_DROP`,
`…_ABSOLUTE_DROP`, `…_Z`, `…_SUSTAINED_WINDOWS`).

**Stated plainly: at Landfall's current traffic, most or all steps will legitimately return
`insufficient-data` for a long time.** That is the designed, correct behaviour — a detector that
fires on 12 sessions is worse than no detector. The operator may lower `MIN_WINDOW_ENTRIES` (e.g.
to 50) during early evaluation, accepting a materially higher false-positive rate; that is a
documented, reversible knob, not a design change.

**Alternatives considered**: fixed absolute-only thresholds (fire on seasonality); a single window
(fires on blips — explicitly ruled out by US3 AS1); three windows (a 22-day detection latency, too
slow to be useful); EWMA/anomaly-detection models (non-deterministic, unexplainable in an issue
body, violates FR-014/SC-007 and the "human can verify without re-deriving" requirement FR-015).

---

## Decision 4 — Sustained-ness is computed statelessly, not with a counter

**Decision**: "Sustained across N checks" is evaluated by testing **N non-overlapping historical
windows within a single run**, not by persisting a consecutive-failure counter between runs.

**Rationale**: A counter needs durable state. Every place to put it is bad: a DB table means the
job needs AWS/DB credentials; a file on the operator's machine is lost on any machine change and
invisible to anyone else; committing a state file to `main` daily is commit noise on the branch
the merge pipeline watches. The stateless formulation is strictly better — it is *correct on the
first run*, immune to missed runs, immune to backfills, and trivially reproducible (SC-007).
**This property is what makes the operator-run local loop viable at all** (Decision 2): because
"sustained" is recomputed from history inside every single run, a loop that skips days — or is
off for a week — still produces exactly the right verdict the next time it runs. Nothing
accumulates, so nothing is lost. The only durable state this
feature has is **GitHub's own issue list**, which is exactly the state FR-009 needs anyway
(Decision 8).

---

## Decision 5 — Event identity & anonymization

**Decision**:

- **Signed-in people** are identified by a pseudonym
  `lf_<first 16 hex chars of HMAC-SHA256(ANALYTICS_ID_SALT, "user:" + userId)>`, computed
  **server-side in `core-api`** and returned as a new read-only `analyticsId` field on the existing
  `GET /me` response. The salt never leaves the server; the mapping is not reversible by PostHog.
- **Anonymous marketing visitors** get an **ephemeral per-visit** id `lfv_<32 random hex>`,
  generated in the browser via `crypto.getRandomValues`, held in memory only, and **never written
  to any device storage**.
- **The landing → app join** (US2 AS2, FR-003): every marketing CTA link is decorated with
  `?lf_v=<ephemeral id>`. The web app reads `lf_v` on first load, adopts it as its distinct id, and
  **strips it from the URL** via `history.replaceState` so it does not persist in history, bookmarks
  or referrers. On signup completion the app calls `identify(analyticsId)` while the current distinct
  id is still `lf_v`, which merges the pre-signup anonymous person into the pseudonymous one. One
  continuous funnel, no persistent identifier anywhere.

**Why truncate to 16 hex chars (64 bits)?** Readability in the PostHog UI. Collision probability
across 10⁵ users is ≈ 2.7 × 10⁻¹⁰ — irrelevant. Truncation also removes any theoretical length-
extension surface.

**Salt storage**: `ANALYTICS_ID_SALT`, a 32-byte random value, in **SSM Parameter Store
SecureString** at `/landfall/{env}/ANALYTICS_ID_SALT` (035 Decision 6's existing mechanism — added
to the `secrets` map in `envs/dev` and `envs/prod`, read through the existing least-privilege
instance role). **Rotating the salt re-pseudonymizes every user and breaks funnel continuity for
everyone who existed before the rotation** — it must be treated as a permanent per-environment
value, not a routinely-rotated secret. Documented in `quickstart.md`.

**Never transmitted** (enforced by a single allowlisting chokepoint, Decision 10): raw user /
organization / tenant / incident / artifact UUIDs; email addresses; display names or initials;
organization names or slugs; incident titles, numbers, descriptions or chat content; agent output;
artifact names or contents; full URLs (`$current_url` is denied and replaced by a normalized route
*pattern*, e.g. `/incidents/:id`); IP address (`$ip` denied).

**Alternatives considered**: sending the raw user UUID (violates FR-004 outright); a client-computed
hash (the salt would have to ship in the bundle, making it reversible by anyone — pointless); letting
PostHog auto-generate and cookie a `distinct_id` (contradicts the cookieless posture, Decision 6).

---

## Decision 6 — Privacy & consent posture: data minimization instead of consent collection

**Decision**: **No consent banner ships in v1.** Instead, the configuration is made strict enough
that the usual consent triggers do not arise:

| Setting | Value | Effect |
|---|---|---|
| `persistence` | `'memory'` (both SPAs) | **Nothing is written to cookies, localStorage, or sessionStorage on any device, ever.** |
| `autocapture` | `false` | Only explicitly enumerated events are sent. No blanket click/DOM capture. |
| `capture_pageview` | `false` | We emit our own normalized page event with a route *pattern*. |
| `disable_session_recording` | `true` | No session replay, no heatmaps, no DOM capture. |
| `property_denylist` | `['$ip','$current_url','$referrer','$initial_referrer','$initial_current_url']` | No IP, no raw URLs (which can carry ids), no raw referrer. |
| `person_profiles` | `'identified_only'` | Person profiles exist only for ids we explicitly set; they carry no attributes. |
| Region | ~~EU~~ **US** | ⚠️ **No longer true.** This row originally read "EU — no international-transfer analysis needed". The deployed configuration is US Cloud (Decision 1's superseded note), so a **Chapter V transfer assessment IS needed** and belongs to the FR-016 counsel review. Every other row in this table still holds, and they carry more weight now: the data crossing the Atlantic is pseudonymous, device-storage-free, IP-stripped, and limited to enumerated events. |

**Rationale**: The consent obligation under ePrivacy attaches primarily to *storing or accessing
information on a visitor's terminal equipment*. Storing nothing removes that trigger. What remains
is pseudonymous behavioural processing of a small, enumerated event set, in the EU, with no IP
retention — the strongest data-minimization position available short of not measuring at all. The
accepted cost is that returning visitors are not recognized (each visit is a new anonymous id), so
landing-page *visit* counts over-count unique people. That is recorded as an accepted limitation in
the spec's Edge Cases, not a defect.

**⚠️ THIS IS A LEGAL JUDGEMENT MADE BY AN AGENT, NOT BY COUNSEL.** It must be confirmed by a human
before launch. Specifically:

1. A **Data Processing Agreement** with PostHog and an updated **privacy notice** on
   `landfalls.ai` are operator obligations that this repo's code cannot satisfy. Neither is in
   scope here; both are listed as launch blockers in `quickstart.md`.
2. Any future move toward **persistent identifiers, autocapture, session replay, heatmaps, or a
   non-EU region** invalidates the reasoning above and requires a fresh review before shipping.
3. If counsel prefers an explicit consent banner regardless, the change is contained: a gate in
   `apps/marketing/src/analytics/client.ts` that defers `init()` until consent, plus the banner UI.
   The plan is designed so this is additive.

**Alternatives considered**: a standard cookie-consent banner (measurably lower data quality — a
50–70% consent rate silently biases every funnel — plus new UI on the marketing site and a consent
store to maintain; deferred, not rejected forever); no analytics on the public site at all (loses
the largest funnel stage, defeating US2).

---

## Decision 7 — Key placement: what is public, what is secret

**Decision**:

| Credential | Where it lives | Secret? |
|---|---|---|
| **PostHog project API key** (`phc_…`) | `VITE_POSTHOG_KEY` build-time env for both SPAs; declared as a **non-sensitive** Terraform variable + output in `envs/dev` and `envs/prod`; documented in the `deploy/aws/README.md` static-site build step next to the existing `VITE_API_BASE`. **Explicitly NOT in SSM.** | **No — inherently public.** |
| **PostHog host** (`https://eu.i.posthog.com`) | `VITE_POSTHOG_HOST`, same path | No |
| **`ANALYTICS_ID_SALT`** | SSM Parameter Store SecureString `/landfall/{env}/ANALYTICS_ID_SALT`, read only by `core-api` via the existing instance role | **Yes** |
| **PostHog personal API key** (read scope, for the watcher's Query API) | The operator's **local environment** (e.g. a shell export or local `.env` the loop reads) as `POSTHOG_READ_API_KEY`. Not in SSM, not in any bundle, not in `core-api`, not a repo secret. | **Yes** |
| **GitHub write access** | The operator's **already-authenticated `gh` CLI** on their own machine | No PAT to mint, nothing stored in the repo, nothing to rotate |

**On the client-side key being public — stated explicitly, as required**: the PostHog project API
key **ships inside the JavaScript bundle of both SPAs and is readable by anyone who views source.
This is inherent to any client-side analytics SDK and is by design in PostHog** — it is a
*write-only ingestion* key. It cannot read events, cannot run queries, cannot list users, and
cannot administer the project. The entire abuse surface is: a third party could POST junk events
into the project and burn free-tier quota. **This is accepted.** The available mitigation —
PostHog's per-project **authorized-domains / CORS allowlist**, restricting ingestion to
`landfalls.ai`, `app.landfalls.ai`, and `dev.landfalls.ai` — is documented as a setup step in
`quickstart.md` and should be enabled; it is a project-console setting, not code.

**Why the project key is deliberately kept out of SSM**: it is not a secret, and putting
non-secrets into the secret store erodes the meaning of everything else in there. 035's SSM
namespace holds things that must never be read by a browser; this value is read by every browser.

**Why the personal API key lives in the operator's local environment rather than SSM or a repo
secret**: its only consumer is the operator's own local loop. Reading it from SSM would require
handing that loop AWS credentials, and storing it as a repo secret would provision a credential
for a workflow that no longer exists — both are strictly more privilege for no gain
(Principle II). If the watcher is ever migrated to a hosted schedule (Decision 2's documented
migration path), this is the one line that changes.

---

## Decision 8 — Duplicate suppression (FR-009): a fingerprint marker in the issue body

**Decision**: Each detectable regression has a deterministic **fingerprint**
`funnelId:stepFrom>stepTo` (magnitude deliberately excluded — a regression that worsens is the
same regression). Every automated issue embeds it as a machine-readable marker in the body:

```html
<!-- lf-analytics-regression: golden-path:landing.cta_clicked>signup.completed -->
```

Before filing, the watcher lists open issues with the `analytics-regression` label and does an
**exact substring match** for the marker.

- **Open issue with that marker exists** → skip. No new issue, **no comment** (a daily "still
  broken" comment is the exact spam FR-009 exists to prevent; a periodic refresh comment was
  considered and deferred as a possible follow-up).
- **Closed issue with that marker, closed < 14 days ago** → skip (cooldown). Stops a
  closed-but-not-actually-fixed issue from being re-filed the next morning.
- **Otherwise** → file.

**Rationale**: GitHub's own issue list is the durable state, so there is no second store to keep
consistent (pairs with Decision 4 — the feature persists nothing of its own anywhere). An HTML
comment is invisible in rendered Markdown, survives edits to the human-readable prose above it,
and is exact-matchable — unlike title matching, which breaks the moment a human retitles the issue.

**Alternatives considered**: title-prefix matching (breaks on retitle); a dedicated label per
fingerprint (label explosion, and labels are shared repo state); an external state file (Decision 4).

---

## Decision 9 — Filed issues do NOT enter the autonomous build pipeline by default

**Decision**: Automated issues are labelled **`analytics-regression`** and **`automated`** only.
They are deliberately **not** labelled with the entry label that the repo's stage-1/stage-2
delivery pipeline consumes.

**Rationale**: This repo runs a 5-stage autonomous idea → validate → build → review → merge loop
driven by GitHub issue labels. Wiring an automated *detector* directly into an automated *builder*
creates a closed loop in which a statistical artifact could cause code to be written and merged
with no human in the loop — precisely what Constitution Principle V forbids, and squarely against
FR-008 (propose-only). Adding the pipeline's entry label is a **one-line, reversible opt-in** the
operator can flip once they trust the detector's precision; until then a human triages every
automated issue by hand.

---

## Decision 10 — Where the code lives: one Node-only lib + two small, self-contained SPA modules

**Decision**:

- `libs/product-analytics` — a **new, framework-free, Node-only** monorepo library holding the
  canonical event names, the golden-path funnel definition, the thresholds, the pure detection
  functions, the fingerprint, and the deterministic issue-body renderer. Jest unit tests, mirroring
  `libs/oncall` / `libs/scribe` exactly.
- `apps/web/src/analytics/` and `apps/marketing/src/analytics/` — two **small, self-contained**
  browser modules (~80 lines each) that wrap `posthog-js` and expose a single `track()` chokepoint
  which allowlists property keys before sending.
- Event-name constants are **intentionally duplicated** across the three locations, guarded by a
  Jest test in `libs/product-analytics/test/event-names.spec.ts` that reads all three files from
  disk and asserts the sets are identical.

**Rationale**: Neither Vite SPA imports a single `@landfall/*` workspace package today (`apps/web`
even keeps a hand-mirrored copy of the widget-contract types with a comment saying so). Introducing
workspace-lib resolution into the Vite builds would be a build-system change touching the 035
static-site deploy path — real risk, entirely outside this feature's value. The chosen shape trades
a few duplicated string constants for zero build risk, and the drift test makes the duplication
un-mergeable if it ever diverges. This follows the precedent already set in
`apps/web/src/widgets/types.ts`.

**Alternatives considered**: making `libs/product-analytics` browser-safe and importing it from both
SPAs (build risk above, and it would drag Node-only detection code toward the browser bundle);
a fourth "shared constants" package (same Vite resolution problem, plus another project to wire).

---

## Decision 11 — Reading funnel data: PostHog Query API with HogQL, not the funnel-insight API

**Decision**: The watcher reads counts via `POST /api/projects/:id/query/` with **HogQL**,
computing, per step transition and per window: the number of distinct persons who performed
`stepFrom`, and the number of those who performed `stepTo` within **72 hours** of their first
`stepFrom`. The 72-hour figure is the funnel conversion window and is a documented constant.

**Rationale**: HogQL returns raw counts, so the arithmetic that decides whether to file an issue
happens in *our* pure, unit-tested code — the same numbers that appear in the issue body (FR-015,
SC-007). Delegating to the funnel-insight endpoint would put an opaque, versioned, server-side
computation between the data and a claim a human is asked to trust, and would make the detection
untestable without network access. The read key is scoped to `query:read` on one project.

**Testing**: the PostHog client is behind a narrow `FunnelDataSource` port with a fixture-backed
fake, so the entire detection path is unit-tested with **no network calls in CI** — the same
posture 018/028 take for Slack/PagerDuty adapters.

---

## Decision 12 — `posthog-js` is the only new runtime dependency

**Decision**: Add `posthog-js` (MIT) to `apps/web` and `apps/marketing`. The watcher uses
`fetch` (Node 22 built-in) against PostHog's REST API and the `gh` CLI (already present on
GitHub-hosted runners and already used by `.specify/autopilot/board-sync.mjs`) for issue
operations — **no `@octokit/*` dependency, no PostHog Node SDK**.

**Rationale**: `posthog-js` is the official, maintained SDK and hand-rolling batching, retry, and
the identify/merge semantics would be a Principle I violation. On the watcher side, the surface is
two REST calls and two `gh` invocations; adding two SDKs for that is more dependency than value,
and `gh` is already the established way this repo talks to GitHub from automation.

---

## Summary: every "NEEDS CLARIFICATION" resolved

| Open question from spec / plan input | Resolved by |
|---|---|
| Concrete regression thresholds | Decision 3 |
| Scheduling mechanism | Decision 2 |
| Event schema + anonymization scheme, salt location | Decision 5 (+ `data-model.md`) |
| Duplicate-suppression mechanism | Decision 8 |
| PII / consent posture, what is never sent | Decisions 5, 6 |
| Where each key lives; is a public client key acceptable | Decision 7 |
| Analytics vendor region/plan; buy-vs-build evidence | Decision 1 |
| Where funnels are viewed | Decision 1 + spec Clarifications |
| Code placement given the SPAs' isolation | Decision 10 |
| How funnel data is read and tested without network | Decision 11 |
| New dependencies | Decision 12 |
