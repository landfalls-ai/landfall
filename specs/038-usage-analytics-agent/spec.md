# Feature Specification: Usage Analytics & Automated Drop-off Triage

**Feature Branch**: `038-usage-analytics-agent`
**Created**: 2026-07-31
**Status**: Draft
**Input**: User description: "I would like to implement analytics so I will know exactly all the usage of the application itself but I also want analytics on the landing page. What I would like to understand is the funnels that are being used and the points at which people drop out. If I have this data, I will be able to create an agent that will continuously watch the metrics and then open bugs or suggestions to fix the application." Follow-up decisions: stays inside the existing free-tier-only budget (no new recurring spend beyond 035's $200 one-time AWS eval budget); analytics collection is PostHog Cloud (SaaS free tier, ~1M events/mo, no self-hosting); the watcher agent files findings as GitHub issues in this repo (propose-only, no auto-merge/auto-fix).

## User Scenarios & Testing *(mandatory)*

Landfall today has no visibility into how the product is actually used or where prospective/new users disengage. There is operational tracing (OpenTelemetry, `libs/observability`) for *system* health, but nothing that answers product questions: which features get exercised, how far a new user gets through onboarding before giving up, or whether the public marketing site (`apps/marketing` — the only landing surface actually deployed, per 035) converts visitors into signups. This feature adds product-usage analytics across both the authenticated app and the public marketing site, defines the key "golden path" funnels explicit enough to show exactly where people drop off, and closes the loop with an agent that watches those funnels continuously and files a reviewable GitHub issue the moment it sees a meaningful, sustained drop-off or regression — so problems surface before a human goes looking for them.

Everything here is observational and propose-only: analytics events never carry cross-tenant or raw-identifier data (Principle II — no raw UUIDs, consistent with the rest of the platform), and the watcher agent only ever opens an issue for a human to triage; it never modifies code, configuration, or product behavior itself.

### User Story 1 - See exactly how the in-app product is used and where users drop off (Priority: P1)

As a product owner, I want to see which features and flows are actually exercised in the live app, and at which step of each key journey (onboarding wizard, first incident created, first agent action approved, team invite) users most commonly stop — so I know where to invest without guessing.

**Why this priority**: This is the core ask — without in-app funnel visibility there is nothing for a watcher agent to watch, and no way to prioritize product work by evidence instead of opinion.

**Independent Test**: Instrument the app's key journeys, run a normal session through each journey (including one that's abandoned partway), and confirm the resulting analytics data shows a per-step funnel with a visible drop-off at the abandoned step.

**Acceptance Scenarios**:

1. **Given** a user in an organization, **When** they perform a tracked action (e.g. complete the onboarding wizard, create an incident, approve an agent action, send an invite), **Then** an anonymized, tenant-scoped-but-not-tenant-identifying usage event is recorded for that step.
2. **Given** a defined golden-path funnel (e.g. signup → first org created → first incident → first agent action approved), **When** a product owner reviews it, **Then** they can see the conversion rate between every consecutive pair of steps, not just the overall start-to-finish rate.
3. **Given** a user starts a funnel but never completes a later step, **When** enough time has passed to consider the funnel abandoned, **Then** that user's furthest reached step is attributable in aggregate drop-off reporting.

---

### User Story 2 - See where visitors drop off on the public landing page before signing up (Priority: P1)

As a growth/product owner, I want to see how visitors move through the public marketing site and where they leave before ever creating an account — so pre-signup drop-off (the largest funnel stage) is visible, not just in-app behavior.

**Why this priority**: Most drop-off in any product happens before signup; without landing-page visibility the funnel data is missing its largest stage and the golden path (landing-page visit → signup) can't be measured end-to-end.

**Independent Test**: Instrument the marketing site's key CTAs/sections, simulate a visit that never converts, and confirm the drop-off is visible as a distinct pre-signup funnel stage feeding into the same golden path as User Story 1.

**Acceptance Scenarios**:

1. **Given** a visitor lands on the public marketing site, **When** they view the page or interact with a primary call-to-action, **Then** an anonymized visit/engagement event is recorded without requiring an account.
2. **Given** the landing-page funnel and the in-app funnel from User Story 1, **When** a product owner reviews the combined golden path, **Then** landing-page visit through first agent action approved is visible as one continuous funnel, not two disconnected data sets.
3. **Given** a visitor who leaves the landing page without proceeding to signup during that visit, **When** drop-off is reported, **Then** they are counted as a drop-off at the landing-page stage, distinguishable from someone who signed up but abandoned in-app.

---

### User Story 3 - Get proactively notified of meaningful drop-off or regressions via an issue, not by polling a dashboard (Priority: P2)

As a product owner, I want an agent to continuously watch the funnel data from User Stories 1 and 2 and open a GitHub issue describing the problem and a suggested fix whenever it detects a meaningful, sustained drop in conversion at some step — so I find out about regressions without having to remember to check a dashboard.

**Why this priority**: Depends on Stories 1 and 2 existing first (there's nothing to watch otherwise); it's the "close the loop" capability that turns raw analytics into action, which is the second half of the original ask.

> **Terminology**: "the watcher agent" throughout this spec means an automated, recurring check that
> acts without being asked — **not** a language-model agent. Per the Clarifications and FR-014, no
> model call sits in the detection or filing path; it is a deterministic rule evaluation. The
> feature's branch name (`038-usage-analytics-agent`) predates that decision.

**Independent Test**: Seed funnel data with a clear, sustained conversion drop at one step (e.g. via a synthetic/backfilled data run), let the watcher agent's check run, and confirm exactly one GitHub issue is opened describing which step regressed, by how much, and a suggested fix — with no code or configuration changed as a side effect.

**Acceptance Scenarios**:

1. **Given** a funnel step's conversion rate drops sharply and persists (not a single noisy blip), **When** the watcher agent's next check runs, **Then** it opens a GitHub issue naming the affected funnel/step, the size and duration of the drop, and a suggested next step for a human to investigate.
2. **Given** an issue has already been opened for a still-unresolved regression, **When** the watcher agent runs again before the issue is closed, **Then** it does not open a duplicate issue for the same regression.
3. **Given** a funnel step's conversion rate recovers back to baseline, **When** the watcher agent runs, **Then** it does not open a new issue, and any prior open issue for that regression is left for a human to close (the agent never auto-closes based on a single recovered check).
4. **Given** the watcher agent detects a regression, **When** it files the issue, **Then** the issue is clearly labeled as automated (e.g. a distinct label) and contains enough evidence (the metric, the comparison window, the magnitude) for a human to verify the claim without re-deriving it themselves.

---

### Edge Cases

- What happens when a visitor's browser blocks client-side analytics (ad blocker / tracking protection)? Funnel counts under-report rather than error; this is a known, accepted limitation, not a system failure.
- How does the system avoid the watcher agent mistaking a real incident's traffic pattern (e.g. an outage suppressing normal usage) for a product drop-off worth filing? Detection must compare against a rolling baseline long enough to avoid conflating short-lived incidents with sustained funnel regressions.
- What happens if PostHog (the analytics collector) is unreachable or the free-tier event quota is exhausted for the period? Analytics collection degrades (events dropped/queued, not blocking the underlying user action), and the watcher agent treats a gap in data as "insufficient data," never as a false drop-off.
- What happens if the GitHub API/CLI is unavailable or rate-limited when the watcher agent tries to file an issue? The detected regression is retried on the next scheduled check rather than lost silently.
- How is duplicate/spam issue filing prevented across multiple consecutive regression detections of the same underlying problem? The agent must recognize an already-open automated issue for the same funnel/step and skip re-filing.
- What happens for a brand-new funnel step or feature with too little traffic to compute a statistically meaningful baseline yet? It is excluded from drop-off detection until it accumulates enough volume, rather than producing noisy false positives.
- What happens to a visitor who returns to the landing page days later on the same device? Because nothing is stored on their device (FR-013), the return is counted as a new anonymous visit rather than a continuation. Landing-page visit counts therefore over-count unique people; this is an accepted, documented consequence of the cookieless posture, not a defect.
- What happens if the golden path itself is edited (a step renamed, added, or removed)? The affected step's baseline is treated as reset — it re-enters the "insufficient data" state until it accumulates enough volume again, so a definition change can never itself be reported as a regression.

## Clarifications

### Session 2026-07-31

> **All five answers below were originally decided by the implementing agent.** They have since
> been **reviewed by the operator on 2026-07-31**. Outcome:
>
> - **All five below: CONFIRMED as written**, including the consent posture — with one condition
>   attached. **Counsel sign-off, a PostHog DPA, and a privacy-notice update are HARD LAUNCH
>   BLOCKERS.** The feature may be built in full, but must not process real traffic until a human
>   qualified to make the legal call has confirmed the posture. See the Privacy & Consent Posture
>   assumption and FR-016.
> - **Also confirmed**: the regression thresholds ship strict as designed (accepting that most
>   steps will honestly report `insufficient-data` for a long time at current traffic), and filed
>   issues continue to **withhold** the autonomous build pipeline's entry label.
> - **One planning decision was CHANGED**: the recurring check runs as an **operator-run local
>   Claude Code loop**, not the GitHub Actions workflow the agent designed. Nothing is deployed or
>   scheduled inside the product. The detector itself stays deterministic — the loop invokes a
>   CLI over the tested lib and never computes or narrates the statistics. Accepted cost: the
>   check runs only while the operator runs the loop. See research.md Decision 2.

- Q: Where does a product owner actually *look* at the funnels (FR-005) — PostHog's own hosted UI, or a Landfall-built in-app analytics screen? → A: **PostHog's own hosted UI** (saved Funnel insights on a shared dashboard). No bespoke analytics UI is built in `apps/web`. *Rationale: Constitution Principle I (buy/adopt over build) — funnel visualization is exactly the commodity capability the collector already provides; building a second one would be pure duplicated effort and a second surface to secure.* **[AGENT-DECIDED — pending human review]**
- Q: Is the watcher (US3) an LLM agent that reasons about the data, or a deterministic detector that emits a templated issue? → A: **Deterministic detector + templated issue body.** No model call sits in the detection or filing path; the "suggested fix" is a rule-derived, evidence-linked next step. Deeper reasoning is deliberately delegated downstream to the repo's existing issue-triage pipeline, which already applies an LLM to newly filed issues. *Rationale: keeps the check free (no inference spend, honoring FR-011), deterministic, unit-testable as a regression eval (Principle VII), and non-hallucinating about numbers a human will act on.* **[AGENT-DECIDED — pending human review]**
- Q: If no raw identifiers may be sent (FR-004), what stitches a single person's events into one funnel — and across the landing-page → app boundary (US2 AS2)? → A: **A pseudonymous, non-reversible, salted-hash identifier derived server-side from the internal user id**, plus an **ephemeral anonymous visitor id on the landing page that is handed to the app on CTA click and merged with the pseudonymous identifier at signup.** No raw UUID, email, organization name, or tenant id is ever transmitted. *Rationale: satisfies FR-004 and SC-003 literally while still yielding one continuous funnel; the salt never leaves the server, so the mapping is not reversible by the analytics processor.* **[AGENT-DECIDED — pending human review]**
- Q: What is the consent/cookie posture for the public marketing site, which is the one surface serving people who have no account and have agreed to nothing? → A: **Cookieless by default — no identifier is written to the visitor's device, no autocapture, no session/heatmap recording, IP not retained, EU data region.** Therefore **no consent banner ships in v1**. The tradeoff accepted is that returning-visitor recognition is lost (each visit is a fresh anonymous id). *Rationale: not storing anything on a visitor's terminal equipment avoids the consent trigger entirely and is stricter than a banner would be in practice; it also keeps the marketing site's UX unchanged.* **This is the one item with genuine legal exposure and MUST be confirmed by a human (and, before any move to persistent identifiers, autocapture, or session replay, by counsel) — see FR-013 and the Privacy & Consent Posture assumption.** **[AGENT-DECIDED — pending human review]**
- Q: Is drop-off evaluated globally across all organizations, or per organization? → A: **Globally aggregated only.** Per-organization or per-tenant funnels are explicitly out of scope. *Rationale: per-tenant funnels would both re-introduce tenant-identifying data (contradicting FR-004) and produce volumes far too small for a meaningful baseline, guaranteeing false positives; this is Landfall-the-operator's own product telemetry, not a customer-facing analytics feature.* **[AGENT-DECIDED — pending human review]**

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST record anonymized usage events for the app's key journeys, at minimum: onboarding wizard progress, incident creation, agent-action approval, and team invite.
- **FR-002**: System MUST record anonymized visit/engagement events on the public marketing site without requiring an account.
- **FR-003**: System MUST define at least one end-to-end "golden path" funnel spanning landing-page visit through first agent action approved, with per-step (not just overall) conversion visibility.
- **FR-004**: System MUST NOT include cross-tenant-identifying or raw internal identifiers (e.g. raw UUIDs, email addresses, organization names, tenant ids) in any analytics event, consistent with the platform's existing identity guardrail. Where a per-person identifier is needed to stitch a funnel, it MUST be a pseudonymous, non-reversible value that the analytics processor cannot map back to a Landfall account.
- **FR-005**: System MUST make funnel/drop-off data reviewable by a product owner in the analytics provider's own hosted UI (saved funnel views on a shared dashboard), without requiring direct database or log access, and without building a bespoke in-app analytics screen.
- **FR-006**: System MUST run a recurring, automated check of funnel/conversion data for meaningful, sustained drop-offs or regressions.
- **FR-007**: When a meaningful, sustained regression is detected, the system MUST open a GitHub issue in this repository describing the affected step, the evidence for the regression, and a suggested next step for a human to investigate.
- **FR-008**: The system MUST NOT modify application code, configuration, or behavior as part of detection or issue-filing — it is propose-only; a human reviews and acts on the issue.
- **FR-009**: System MUST avoid filing a duplicate issue for a regression that already has an open, unresolved automated issue.
- **FR-010**: System MUST distinguish "insufficient data to evaluate" from "confirmed regression" and MUST NOT file an issue in the former case.
- **FR-011**: Analytics collection MUST operate within the existing free-tier budget constraint (no new recurring spend introduced by this feature).
- **FR-012**: Funnels and drop-off detection MUST be computed over globally aggregated data across all organizations. The system MUST NOT produce per-organization or per-tenant funnel views.
- **FR-013**: The public marketing site MUST NOT write any analytics identifier to the visitor's device, MUST NOT capture interactions indiscriminately (no blanket autocapture), and MUST NOT record sessions, replays, or heatmaps. Only the explicitly enumerated events in the funnel definition may be sent.
- **FR-014**: Regression detection and issue filing MUST be deterministic and reproducible — the same input data MUST always produce the same detection verdict and the same issue content, with no language-model call in the detection or filing path.
- **FR-015**: Every automatically filed issue MUST be attributed to automation and carry the evidence used (metric, comparison window, magnitude, sample sizes) so a human can verify the claim without re-deriving it.
- **FR-016**: Analytics collection MUST NOT process real end-user traffic until four operator obligations are discharged: (a) counsel has confirmed the consent/data-minimization posture, (b) a data processing agreement with the analytics provider is in place, (c) the public privacy notice has been updated to reflect the processing **including that it occurs in the United States**, and (d) **counsel has assessed the international-transfer mechanism** (Chapter V) for EU-reachable visitors. These are **hard launch blockers**, not documentation tasks — the feature may be built and locally verified before they are met, but not switched on for real visitors. Obligation (d) exists because the deployed collector is PostHog **US Cloud**, not the EU region the design specified; see research.md Decision 1's superseded note. Moving to an EU project would discharge (d) and is a one-env-var change.

### Key Entities

- **Funnel Definition**: A named, ordered sequence of steps (e.g. landing-page visit → signup → first org created → first incident → first agent action approved) used to compute per-step conversion.
- **Usage/Engagement Event**: A single anonymized, timestamped record that a user or visitor reached a specific tracked step, with no cross-tenant or raw-identifier data attached.
- **Drop-off Detection**: A computed comparison of a funnel step's current conversion rate against its own rolling baseline, used to decide whether a regression is meaningful and sustained enough to act on.
- **Automated Issue Record**: The filed GitHub issue itself, carrying a machine-readable marker that identifies which regression it was filed for. It is not a separate stored record — the issue tracker is the only place this state lives, and it is what the system reads to recognize that a regression has already been reported and to avoid filing a duplicate.
- **Pseudonymous Actor Reference**: The non-reversible, salted-hash stand-in for a signed-in person used to stitch their steps into one funnel; and, on the public site, the ephemeral anonymous visitor reference that exists only for the duration of a visit and is handed to the app on CTA click so the pre-signup and post-signup halves of the golden path join up.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A product owner can see per-step conversion for the full landing-page-to-first-agent-action golden path in one place, without querying raw logs or databases.
- **SC-002**: A sustained, meaningful drop-off (e.g. a large, multi-check relative regression at a funnel step) results in a GitHub issue being opened without any human having to notice it first.
- **SC-003**: No analytics event contains cross-tenant-identifying or raw internal identifier data, verified by review of the event schema.
- **SC-004**: The watcher agent produces at most one open issue per distinct unresolved regression — no duplicate issue spam for the same underlying problem.
- **SC-005**: Analytics collection introduces no new recurring cost beyond the existing free-tier allowance.
- **SC-006**: A visit to the public marketing site writes zero analytics identifiers to the visitor's device (verifiable by inspecting cookies and local/session storage after a visit), and sends only events named in the funnel definition.
- **SC-007**: Re-running the drop-off check over an unchanged data window produces an identical verdict and identical issue content every time (deterministic detection).
- **SC-008**: No real end-user traffic is processed before counsel sign-off, the provider DPA, the privacy-notice update, and the Chapter V transfer assessment are all complete (FR-016).

## Assumptions

- "Landing page" refers to `apps/marketing`, the only public marketing/landing surface actually deployed today (per 035's Terraform); `apps/landing` is a dormant, undeployed app and is out of scope.
- A single, platform-wide analytics collector configuration is sufficient (this is Landfall-the-operator's own product telemetry, not a per-tenant customer integration like the existing Slack/PagerDuty egress features) — it does not need per-tenant credential gating the way customer-facing integrations do.
- The free tier of the chosen SaaS analytics collector (~1M events/month) is assumed sufficient for current traffic volume; revisiting this assumption is out of scope for this spec.
- **The recurring watcher check runs as an operator-run local Claude Code loop** (operator decision, 2026-07-31 — research.md Decision 2). The repo contributes a tested library plus a CLI; **no workflow, scheduled job, or deployable is added anywhere**. Accepted consequence: the check runs only while the operator runs the loop — there is no guaranteed cadence, no run history, and no alert if the loop stops, which partially weakens SC-002. This is mitigated by the detector being stateless (it recomputes "sustained" from history on every run, so skipped days cost nothing) and is reversible: moving to a hosted schedule later changes the invocation, not the lib.
- GitHub issue filing uses this repository's existing GitHub remote and available automation credentials; no new external ticketing system is introduced. Filed issues are expected to flow into the repo's existing issue-triage/delivery pipeline like any human-filed issue.
- "Meaningful, sustained" regression thresholds (magnitude, duration/number of consecutive checks) are a planning-level decision to be defined with concrete numbers during `/speckit.plan`, not fixed in this spec.
- **Region (operator decision, 2026-07-31)**: the deployed collector is PostHog **US Cloud** (project `536427`, `https://us.i.posthog.com`), not the EU region the design specified. The operator had an existing US account and chose to use it. This is recorded as a deliberate, reversible deviation in research.md Decision 1 — reversible because switching regions is one env var plus a new project token and an SPA rebuild, with no code change (historical events do not migrate). **It is not cost-free**: the EU choice existed precisely to keep a GDPR Chapter V international-transfer assessment off the critical path, and that assessment is now in scope (FR-016(d)). The compensating minimizations are unchanged and matter more as a result — nothing on any visitor's device, no autocapture, no session replay, IP denylisted, enumerated events only.
- **Privacy & consent posture (needs human confirmation)**: this feature sends end-user behavioral data to an external processor, **in the United States**. The posture adopted (see Clarifications) is *data minimization instead of consent collection* — nothing is stored on a visitor's device, no blanket autocapture, no session replay, no IP retention, EU data region — on the basis that this avoids the consent trigger for the public site and keeps the processed data pseudonymous. **This is a legal/compliance judgement made by an agent, not by counsel.** The operator reviewed and accepted the technical posture on 2026-07-31 **but made counsel sign-off a hard launch blocker** (FR-016). It MUST be confirmed by a human qualified to make the legal call before any real traffic is processed, and re-examined by counsel before any change toward persistent identifiers, autocapture, session replay, or a non-EU data region. A processor agreement (DPA) with the analytics provider and a privacy-notice update are assumed to be operator responsibilities outside this repo's code changes.
- The marketing site is currently deployed only in the `prod` AWS environment (`envs/dev` deliberately has no landing page), and `envs/prod` has not been applied yet. Landing-page instrumentation is therefore buildable and locally verifiable now, but only observable in production once `prod` is applied.
