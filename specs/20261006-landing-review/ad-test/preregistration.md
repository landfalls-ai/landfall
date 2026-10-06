# Pre-registration

Written and committed on 2026-10-06, before any campaign is built. Every hypothesis, threshold and
decision rule below is fixed now. The rules are applied mechanically at the readouts (10 and
16 November 2026), and any deviation is written down here, dated, with its reason. The
"Landfall: paid POC" PostHog dashboard (decision M7) carries a summary of these rules in its
description and points here.

Codes and URLs: `utm-codebook.md`. Paid means `utm_medium=paid_social` and one of the eight paid
codes, matched exactly.

## Definitions

- **Platform clicks.** Reddit: the Ads Manager metric that counts clicks to the destination URL,
  confirmed in Ads Manager before launch and written here (`launch-checklist.md`, step 2).
  LinkedIn: "Landing page clicks", never "Clicks", which include social actions.
- **n_eff.** The reported reach for that ad group. If Reddit reports no reach, impressions / 2.
  Dividing by frequency is a conservative design effect for repeated impressions to the same
  people.
- **Observed paid landing.** A `landing.viewed` event with a paid code. Ad blockers hide some, so
  platform clicks are the denominator for CTR and `landing.viewed` is the denominator for page
  rates.
- **CTA families** (ids as shipped by the landing PR, decision M4):
  - self-serve: `nav_signup`, `menu_signup`, `hero_primary`, `mid_cta`, `footer_cta`;
  - walkthrough: `hero_walkthrough`, `footer_walkthrough`;
  - CLI and GitHub: `cli_repo`, `byoa_github`, `footer_github`;
  - reported, not judged: `nav_signin`, `menu_signin`, `nav_docs`, `byoa_quickstart`,
    `status_connector`, `footer_contact`.
  If a shipped id differs from this list, map it by its destination and record the mapping here
  before day 1.
- **Sections** (decision M3): `hero`, `problem`, `byoa`, `vetting`, `voyage`, `memory`, `status`,
  `features`, `builtfor`, `cta`, each registered when it crosses the middle band of the screen.
- **Paid signup and paid org.** Server-side `signup.completed` and `org.created` carrying a paid
  code, stored with the account at registration (decision M5). Ad blockers cannot hide them.
- **Activation.** `incident.created` with `is_demo=false` within 7 days of a paid org.
- **Qualified conversation (H6 rubric).** Someone in an on-call, NOC, SRE or platform role, at a
  company with a 24/7 rotation, whose incidents span more than one chat or bridge. Logged by hand
  by the founder, with the code it came from (walkthrough subject, paid org, or a reply to
  follow-up).
- **Intervals.** CTRs get a 95% interval on n_eff. Page rates get a Wilson 95% interval with the
  counts, never a bare percentage.

## Hypotheses

### H1. The message resonates on Reddit

All three angles are framings of the fragmentation message; pooled, they earn clicks at or above
the top of the B2B SaaS and tech planning range.

- Metric: pooled Reddit CTR over all five ad groups (platform clicks / n_eff), with a 95% interval.
  Secondary: a blind three-label comment score (engaged, neutral, dismissive). Angle A's own CTR is
  reported against the same bands as the read on the canonical line.
- Success: pooled CTR of 0.5% or more over the full flight (the top of AdBacklog's 0.2-0.5% range,
  an agency planning range of low confidence), and dismissive comments under half of scored
  comments when 10 or more are scored.
- Kill: pooled CTR below 0.2%, or dismissive comments making up two thirds or more of 15 or more
  scored comments.
- In band: a CTR from 0.2% to 0.5% claims no resonance either way and has its own decision row.

### H2. One framing beats the others among SRE and platform practitioners

- Metric: the SRE/platform cluster only, A, B and C at $18 a day each with identical targeting,
  read at day 21. Each pair of angles gets a two-sided two-proportion z-test on platform clicks over
  n_eff, significant when |z| > 2.394 (alpha 0.05/3). The sysadmin/network cluster (A against C)
  gets a two-arm test at alpha 0.05, reported separately. Per-angle CTA counts are reported as
  counts only, never as a tiebreak.
- **Winner.** One angle meets all four conditions:
  1. it is significantly above both other angles;
  2. its observed CTR is at least 1.25 times each of theirs;
  3. if it is A or C, it is not significantly reversed in the sysadmin/network cluster;
  4. its `landing.viewed` per platform click is at least half the other angles' mean, a guard
     against accidental taps.
- **Loser.** One angle is significantly below both others. It is dropped from any second wave.
- **No call.** Neither. At this sample, wording is not the lever, and the canonical channels line
  stays the lead.

#### Simulated power of the H2 rule

2,000 runs per cell, seed 7, `sim/h2_power.py` (output: `sim/h2_power.out`). Each angle gets $378
($18 a day for 21 days), so the impressions per angle are $378 / CPM x 1,000. DE is the design
effect: n_eff = impressions / DE. The simulation applies conditions 1 and 2 of the winner rule;
conditions 3 and 4 can only make a call rarer.

Probability the rule names the right winner, true CTRs 0.25% / 0.25% / 0.50% (a 2x gap):

| CPM | Impressions per angle | DE 1 | DE 2 | DE 3 |
| --- | --- | --- | --- | --- |
| $3 | 126,000 | 100% | 100% | 100% |
| $6 | 63,000 | 100% | 99.6% | 94% |
| $9 | 42,000 | 100% | 94% | 77.6% |
| $12 | 31,500 | 99.8% | 82.2% | 59.5% |

Probability it names a false winner when all three angles are equal (0.30% each):

| CPM | DE 1 | DE 2 | DE 3 |
| --- | --- | --- | --- |
| $3 | 0% | 0.1% | 0.2% |
| $6 | 0.3% | 0.2% | 0.2% |
| $9 | 0.3% | 0.2% | 0.4% |
| $12 | 0.4% | 0.2% | 0.3% |

The weak spots, stated before launch. A 1.5x gap (0.30 / 0.30 / 0.45%) and a 2x gap in a low-CTR
world (0.10 / 0.10 / 0.20%) are found far less often:

| CPM | 1.5x, DE 1 | 1.5x, DE 2 | 1.5x, DE 3 | low 2x, DE 1 | low 2x, DE 2 | low 2x, DE 3 |
| --- | --- | --- | --- | --- | --- | --- |
| $3 | 99.4% | 95.7% | 80.6% | 100% | 98.5% | 86.5% |
| $6 | 96% | 63.1% | 37% | 97.4% | 71.9% | 44.1% |
| $9 | 80.1% | 40.5% | 20.1% | 86.3% | 43.9% | 24.3% |
| $12 | 62.8% | 25.1% | 13% | 69.5% | 30.1% | 15.2% |

So at design effect 2 and $6 to $12 CPM, a 1.5x gap is found 25% to 63% of the time and a low-CTR
2x gap 30% to 72%. If the framings differ only modestly, "no call" is the likely result. The full
grid, including a graded 0.25 / 0.375 / 0.50% world and a 3x world, is in `sim/h2_power.out`.

Sysadmin/network cluster, A against C at $12 a day each ($252 per angle), true CTRs 0.25% and
0.50%, two-sided alpha 0.05 (`sim/sysadmin_two_arm.py`, seed 3, 2,000 runs):

| CPM | DE 1 | DE 2 | DE 3 |
| --- | --- | --- | --- |
| $3 | 100% | 100% | 100% |
| $6 | 100% | 99% | 94% |
| $9 | 100% | 94% | 79% |
| $12 | 99% | 86% | 69% |

### H3. Paid visitors act on the page

- Metric: the pooled share of observed paid landings (Reddit plus LinkedIn) that go on to a
  self-serve `landing.cta_clicked`, with a Wilson 95% interval. Walkthrough and CLI/GitHub families
  are reported separately.
- Success: 5% or more on at least 200 observed paid landings. Benchmarks: Unbounce's 2024 report
  (dated), SaaS median 3.8%, data and infrastructure 3.3%. At the central scenario an observed 5% on
  about 285 landings has an interval of about 3% to 8%.
- Kill: below 2% on at least 200 observed paid landings.
- Average: 2% to 5%, its own decision row.
- Not evaluable: under 200 observed paid landings. Only counts are reported. The scenario grid
  below shows this in 4 of 16 cells at 50% capture and 8 of 16 at 30%.

### H4. The self-serve path completes

The absolute number of orgs is reported, not judged.

- Metric: the server-side step rate from paid `signup.completed` to paid `org.created`. Also
  tracked: activation within 7 days of each paid org. Paid `org.created` is reported as a count
  with a Wilson interval. The browser-side step from `signup.started` to `signup.completed` is
  descriptive only.
- Success: at least 50% of paid `signup.completed` reach `org.created`, on 10 or more paid
  completions, and at least one paid org opens a non-demo incident within 7 days.
- Kill: under 50% on 10 or more completions. Fix signup or onboarding before any new spend.
- Fewer than 10 completions: no verdict, only a description. Zero paid orgs is not a kill: at the
  Postmark case's 0.12% Reddit account-creation rate, about 570 clicks give a probability of zero
  orgs of about 0.50, and about 0.18 at 0.3%.

### H5. LinkedIn Israel produces conversations to follow up

- Metric: founder-qualified conversations (H6 rubric) attributed to `poc1-li-il-*` codes, from
  walkthrough emails carrying the code, paid orgs created with it, and replies to founder
  follow-up. Landing-page CTR is reported against Kiin's 0.37% median for single-image ads on
  Website visits; it decides nothing.
- Success: 2 or more qualified conversations from LinkedIn Israel by 2026-11-15.
- Kill: none and no paid orgs from LinkedIn Israel by 2026-11-15. Then drop paid LinkedIn in Israel
  and reach the same people by direct founder outreach.

### H6. The test produces design-partner conversations

- Metric: founder-qualified conversations from any paid code, logged by hand against the rubric.
- Success: 3 or more for the $1,848 spend, about $616 each, inside the guardrail of $650 per
  qualified conversation. The guardrail is the plan author's recommendation, not an external
  benchmark; the operator adopts or changes it before launch (`launch-checklist.md`).
- Kill: none by the end of the activation window (2026-11-15). Then paid social is not a
  design-partner channel at this stage.

## The tracking gate (any day)

Pause every ad until it is fixed if any of these is seen:

- a paid code shows platform clicks but zero `landing.viewed`;
- a PostHog payload carries any ad click id (`gclid`, `gbraid`, `wbraid`, `fbclid`, `li_fat_id`,
  `rdt_cid`, `ttclid`, `twclid`, `msclkid`, `dclid`, `igshid`, `gclsrc`), `$session_entry_*`,
  `$initial_*`, `$current_url`, `$referrer`, `$referring_domain`, `$raw_user_agent`, or a full
  landing URL;
- a `utm_*` value in a payload breaks the validation rule in `utm-codebook.md`;
- a paid `signup.completed` or `org.created` arrives without the code the visit carried, in the
  13 October end-to-end checks.

## Deviations from the draft plan, recorded before launch

- **Tracking gate.** The draft paused on any `utm_content` in a payload and kept a three-key
  allowlist. The approved analytics change (decision M2) allowlists `utm_content` and `utm_term`,
  validated, so a valid `utm_content` is expected and is not a gate breach.
- **H3's self-serve family.** The draft counted `hero_primary`, `nav_signup` and `footer_cta`. The
  CTA ids approved in decision M4 give the mobile menu its own `menu_signup` (it shared
  `nav_signup` before) and add `mid_cta` for the new mid-page button (decision D10), so both join
  the family. M4 lists both as self-serve actions; if either ships pointing anywhere but signup,
  move it to "reported, not judged" before day 1.
- **The CLI and GitHub family.** The draft named `cli_repo`, `nav_github` and `footer_github`. M4
  has no `nav_github` and adds `byoa_github` (the harness section's GitHub button), so the family is
  `cli_repo`, `byoa_github` and `footer_github`.

## Decision rules

1. **Days 1 to 7: no edits.** An ad group may be paused only for policy or brand harm (removed by
   Reddit, or a thread that is mostly dismissive and heavily downvoted), and the pause is logged.
   Budgets stay even through day 21; day 14 is a look, not a decision.
2. **Angle (H2), day 21.**
   - Winner: that framing leads every second-wave creative. If it is B or C, propose to the
     operator that the landing hero lead with that pain, with the channels-first line kept as the
     umbrella. Positioning is the operator's call.
   - Loser: drop that framing.
   - No call: keep the canonical channels line as the lead and stop testing wording at this budget.
   - A winner that reverses significantly in the sysadmin/network cluster is reported as
     audience-dependent, not as a winner.
3. **Message above band (pooled CTR 0.5% or more) and page good (5% or more), provided H4 is not
   killed:** run a $3,000 to $5,000 second wave on the winning or best framing, with 15-second video
   cuts in 1:1 and 4:5; Reddit, plus a LinkedIn US read funded at about $2,150 if a buyer CTR read
   is wanted; a $1,000 EthicalAds DevOps buy restricted to the United States and Canada as a
   cookieless contextual control; and the winning claim leading the hero.
4. **Message above band, page average (2% to 5%):** the message works and the page is ordinary.
   Rebuild the hero and vetting sections around the best framing as a docs-style proof section,
   then rerun only that framing on Reddit for about $400 before any second wave.
5. **Message above band, page fails (under 2%):** stop paid spend. Rebuild the landing page around
   the best framing as a docs-style proof page, then rerun only that framing on Reddit for about
   $300 before scaling.
6. **Message in band (0.2% to 0.5%), page good:** the page converts but the message is ordinary.
   Run one $300 Reddit round pitting two new practitioner hooks (the "Any update?" status
   interrupt; "already ruled out") against the best current framing. No second wave until a hook
   clears 0.5%.
7. **Message in band, page average (the most likely cell):** no traction signal either way. Stop
   paid for 30 days and run practitioner interviews using the best framing's language and the
   comment themes. Reopen paid only with a sharper hook from those interviews, as a $300 Reddit
   round. Follow up every qualified H6 conversation regardless.
8. **Message in band, page fails:** the page is the bottleneck. Fix the page first, then rerun the
   best framing on Reddit for about $300.
9. **Message below band (under 0.2%), page good or average:** creative or targeting is failing.
   Run the $300 new-hooks round on Reddit before adding any channel.
10. **Message below band, and the page fails or cannot be evaluated:** stop paid social and go back
    to practitioner interviews. Do not change positioning on paid data alone.
11. **H3 not evaluable (under 200 observed paid landings):** decide on the CTR band, the angle rule
    and comments only, and report page counts descriptively. If the message is above band, rerun
    the best framing on Reddit for about $300 to get the page sample. If it is in or below band,
    follow rule 7 or rule 10.
12. **Signup (H4):** if under 50% of paid `signup.completed` reach `org.created` on 10 or more
    completions, or the observed offline signup test failed, fix signup or onboarding before any new
    spend, whatever the message read. With fewer than 10 completions there is no verdict, and zero
    paid orgs alone never triggers this rule.
13. **Orgs created but no non-demo incident within 7 days:** an activation problem in the product,
    not an ad problem. Pause paid until it is fixed.
14. **Angle B's own outcome is the CLI and GitHub family.** If B wins on CTR but its CLI clicks and
    release downloads stay at the baseline (`baseline.md`), read B as curiosity, not intent, before
    leading with it.
15. **LinkedIn Israel (H5):** 2 or more qualified conversations keep it in the second wave at $10 to
    $15 a day. No conversations and no orgs drop it in favor of direct founder outreach. Its CTR
    alone decides nothing.
16. **Conversations (H6):** 3 or more qualified conversations at $650 or less each is a traction
    signal that justifies a second wave even when CTR is in band. Zero means paid social is not a
    design-partner channel at this stage.
17. **Never** decide on CPC alone. Never compare CPM or CPC from the election week (days 15 to 21)
    with earlier weeks. Never count an org without a paid code as paid, and never count org1 or test
    traffic as paid. Never add an Opsgenie keyword or variant to this test.
18. **The tracking gate above** overrides every other rule on any day.

## Scenario grid (Reddit, $1,638)

Each cell: platform clicks, the implied CPC, then observed landings at 50% / 30% capture.

| CPM (impressions) | CTR 0.15% | CTR 0.2% | CTR 0.3% | CTR 0.5% |
| --- | --- | --- | --- | --- |
| $3 (546k) | 819 ($2.00), 410 / 246 | 1,092 ($1.50), 546 / 328 | 1,638 ($1.00), 819 / 491 | 2,730 ($0.60), 1,365 / 819 |
| $6 (273k) | 410 ($4.00), 205 / 123 | 546 ($3.00), 273 / 164 | 819 ($2.00), 410 / 246 | 1,365 ($1.20), 682 / 410 |
| $9 (182k) | 273 ($6.00), 136 / 82 | 364 ($4.50), 182 / 109 | 546 ($3.00), 273 / 164 | 910 ($1.80), 455 / 273 |
| $12 (136.5k) | 205 ($8.00), 102 / 61 | 273 ($6.00), 136 / 82 | 410 ($4.00), 205 / 123 | 682 ($2.40), 341 / 205 |

LinkedIn Israel adds about 25 to 30 landing-page clicks. With it, H3 can be evaluated (200 or more
observed landings) in 12 of 16 cells at 50% capture and 8 of 16 at 30%.

## Known limits, accepted before launch

- Platform optimizers show different creatives to different sub-audiences, and the same people
  can see all three angles. A win means "wins under platform delivery with cross-exposure", not a
  clean causal effect.
- Developers block trackers heavily, so `landing.viewed` undercounts. Ratios inside PostHog stay
  valid as long as blocking does not differ by angle.
- A visitor who registers on a later day, on another device or from a link without codes is
  counted as unpaid. That undercount is reported.
- Reddit's CTR, CPC and CPM ranges are agency planning ranges, and the LinkedIn Israel CPM rests on
  a sample of 11.
