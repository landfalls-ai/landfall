# Paid social test, first wave (poc1)

A 21-day paid social test of Landfall's message, run with no ad pixels, from 19 October to
8 November 2026, for USD 1,848 in ad spend. The operator approved the plan on 2026-10-06 along
with every recommendation of the landing review (`../README.md`). Nothing has launched yet.

It answers three questions with rules written down before launch (`preregistration.md`):

1. Does the channels-first fragmentation message, in any of its three framings, earn Reddit
   clicks from SRE, platform, on-call and sysadmin or network practitioners at or above the B2B
   planning range?
2. Which framing wins: channels scatter (A), teammates' agents working in private (B), or a
   pasted agent hypothesis read as fact (C)?
3. Do paid visitors act on landfalls.ai, and does the self-serve path complete for those who
   start it?

A fourth, qualitative read asks whether LinkedIn in Israel produces conversations the founder
can follow up locally. No ad and no page in the test mentions a price.

## What is in this folder

| File | What it is | Owner |
| --- | --- | --- |
| `README.md` | This page: the test, the dates, the budget split, the ads and the links | Claude |
| `utm-codebook.md` | Every paid and organic code, its exact URL, and the validation rule | Claude |
| `preregistration.md` | Hypotheses H1 to H6 with thresholds, the H2 rule and its simulated power, the decision rules and the tracking gate | Claude |
| `reply-sheet.md` | Draft replies for Reddit comments. The operator approves it and fills the OPERATOR blanks before launch | Claude drafts, operator approves |
| `launch-checklist.md` | The operator's steps, in order, from ad accounts to the final readout | Operator |
| `baseline.md` | The GitHub baseline for `landfalls-ai/landfall-cli` on 2026-10-06 | Claude |
| `check-codes.mjs` | Checks every URL in the codebook against the validation rule; run it before building a campaign | Claude |
| `sim/` | The two power simulations behind the H2 rule, and their output | Claude |
| `creatives/` | The three 1200x1200 images, one per angle | Claude renders, operator approves |
| `screenshots/` | The docs pages whose claims were scoped for the test (the docs index, How a war room works, Shared context, the manager connector), built and served locally on 2026-10-06 | Claude |

## Dates

| When | What |
| --- | --- |
| 7 to 9 Oct | Claude: the 30-day baseline export and the PRs (analytics fix, campaign codes through signup, landing claims, CTA ids, member limit). Operator: ad accounts, with no pixel or Insight Tag; the Reddit Ads Manager questions in `launch-checklist.md` |
| 10 to 12 Oct | Claude: the three images, this kit, the GitHub baseline. Operator: approve the copy, images, privacy text and reply sheet; the manual Reddit read; the observed signup test with 3 to 5 people |
| 13 Oct | End-to-end checks with the test code (`utm-codebook.md`), and the "Landfall: paid POC" dashboard goes live |
| 14 Oct | Build every campaign paused and submit it for review. Keep a 72-hour buffer for the new Reddit account |
| 15 Oct | Slip line. If any blocking prerequisite is still open, launch moves to 26 Oct and every later date moves a week |
| 19 Oct (day 1) | Launch the five Reddit ad groups and the LinkedIn Israel ad set. Comment duty starts |
| 23 Oct (day 5) | Delivery and tracking check. No edits |
| 28 Oct (day 10) | Leading indicators and the first blind comment score. No budget moves |
| 1 Nov (day 14) | Interim look only. Week 3 (2 to 8 Nov) includes the 3 Nov US election and is shown separately |
| 8 Nov (day 21) | Flight ends. The operator exports the final CSVs and the second comment export |
| 9 to 20 Nov | The three organic posts under org1 codes (`apps/marketing/social/x-post-queue.md`) |
| 10 Nov | Preliminary readout: H1, H2 and H3 final; H4, H5 and H6 interim |
| 15 Nov | The 7-day activation window for the last paid orgs closes |
| 16 Nov | Final readout. Apply the decision rules |

## Budget split

| Channel | Ad group or set | Per day | Days | Total |
| --- | --- | --- | --- | --- |
| Reddit, United States | SRE/platform cluster, angle A (`poc1-rd-sre-a`) | $18 | 21 | $378 |
| Reddit, United States | SRE/platform cluster, angle B (`poc1-rd-sre-b`) | $18 | 21 | $378 |
| Reddit, United States | SRE/platform cluster, angle C (`poc1-rd-sre-c`) | $18 | 21 | $378 |
| Reddit, United States | Sysadmin/network cluster, angle A (`poc1-rd-sys-a`) | $12 | 21 | $252 |
| Reddit, United States | Sysadmin/network cluster, angle C (`poc1-rd-sys-c`) | $12 | 21 | $252 |
| LinkedIn, Israel | One ad set, creatives A, B and C rotated evenly (`poc1-li-il-a/b/c`) | $10 | 21 | $210 lifetime |
| Organic, after the flight | X and the LinkedIn Company Page (`org1-*`) | $0 | 12 | $0 |
| **Total** | | **$88** | | **$1,848** |

Reddit is $78 a day in all ($1,638). The SRE/platform cluster is r/sre, r/devops,
r/ExperiencedDevs and r/kubernetes; the sysadmin/network cluster is r/sysadmin and r/networking,
and angle B does not run there. Budgets stay even for all 21 days, with no reallocation, and
nothing is edited in the first 7 days. LinkedIn runs on a lifetime budget, so a day's overdelivery
cannot exceed the cap. Not funded in this wave: a LinkedIn US manager read (about $2,150 for a real
read), X Ads, Meta, YouTube, EthicalAds (held for a second wave) and Show HN (held until a demo
room can be joined without an account).

Geography: Reddit in the United States only, LinkedIn in Israel only. The UK, the EEA and
Switzerland are excluded until counsel clears campaign-code measurement there or a consent path
exists.

## The ads

Every ad points to `https://landfalls.ai/` with its campaign code and no anchor, so the angles are
compared on one page. Every image carries the same bottom strip: "Landfall: one war room beside
your channels. It suggests fixes and never runs one. landfalls.ai", plus "Real product. Simulated
outage on a sandbox." Traffic objective on Reddit, Website visits on LinkedIn, comments on.

| Ad | Angle | Headline | Body |
| --- | --- | --- | --- |
| RD-A | A | A thread here, a huddle there, five DMs and the bridge. Keep them all. Landfall is the one room where the findings land. | Landfall is a war room that sits beside the chat and the bridge you already use. Responders, and the Claude Code or Codex sessions they run, post findings to one room, each attributed to a person. Managers read status there instead of asking for an update. It suggests fixes and never runs one. Small, early team: the founder answers in the comments. |
| RD-B | B | Four responders, four Claude Code and Codex sessions, one outage. Landfall puts them in one room, so each can see what the others already ruled out. | Install the open-source CLI with Homebrew, open the room link, and your own agent joins the war room over MCP, attributed to you. What it finds goes to the room instead of being pasted into chat, and what the room has admitted comes back to it. You stay in your terminal. The CLI is MIT licensed; the room is a hosted service. It suggests fixes and never runs one. |
| RD-C | C | "I asked my agent, here's the fix." Pasted into the incident channel, unchecked. In Landfall, your agent's hypothesis waits for a person to admit it. | In Landfall, a responder's agent stages a finding instead of broadcasting it. A cause or a correlation waits until a person in the room admits it, and the other agents only get it after that. A plain observation is admitted once Landfall re-checks it against the source. Agents suggest fixes; a person applies them outside Landfall. |
| LI-A | A | Incidents scatter across channels. Findings shouldn't. | A Slack thread, a Teams card, five DMs and the bridge. The finding that matters is in one of them. Keep your channels. Add one room where it lands. |
| LI-B | B | Your teammates' agents can't see each other's work. | Four responders, four Claude Code and Codex sessions, one incident. Nobody sees what the others ruled out. Landfall puts each one in the same room. |
| LI-C | C | A pasted guess reads as fact. Let the room admit it first. | "I asked my agent, here's the fix." Pasted into the incident channel, unchecked. In Landfall, your agent's hypothesis waits until a person admits it. |

The copy follows the voice rules in `apps/marketing/social/x-post-queue.md`: the gate is described
for what a harness shares, never for every finding and never for Beacon; people vote; only Claude
Code and Codex are named. Reddit's field limits are unverified, so confirm them in Ads Manager
(`launch-checklist.md`). The four-responder lines in B need the member limit gone (decision D4
below); if that change has not shipped by launch, use LI-A's and LI-C's framing for B or hold B.

## Decisions this test depends on (operator, 2026-10-06)

- **No ad pixels** (D5). No LinkedIn Insight Tag, Reddit Pixel, Meta pixel, X pixel or Conversions
  API, and no reverse proxy for PostHog. Measurement stays cookieless PostHog plus the codes stored
  at signup.
- **Gate claims are scoped, the product is not changed** (D1). The ads say "your agent's
  hypothesis", never "every finding". Beacon's own findings skip the gate and no copy implies
  otherwise.
- **Walkthrough** (D6). "Book a walkthrough" stays a mailto to jhonny@landfalls.ai. When a valid
  code is present its subject reads, for example, "Landfall walkthrough (poc1-rd-sre-a)", so a
  walkthrough email can be counted by code.
- **No member limit on new organizations** (D4), so a four-responder room does not stop at an
  invitation wall.
- **Company second brain** is the memory feature's only name (D2), and the manager brief names
  Claude only (D12).

## Links

- The landing review and the pricing removal: `../README.md`.
- The landing page: `apps/marketing/src/App.tsx`; its analytics: `apps/marketing/src/analytics/`.
- The privacy notice the test must match: `apps/docs/src/pages/Privacy.tsx`
  (https://docs.landfalls.ai/privacy).
- Campaign codes through signup: `apps/web` (registration) and `apps/core-api` (stored with the
  user, stamped on `signup.completed` and `org.created`; allowlists in
  `libs/product-analytics/src/server-events.ts`).
- The "Landfall: paid POC" PostHog dashboard definition:
  `libs/product-analytics/scripts/create-dashboards.mjs`.
- The organic posts and the voice rules: `apps/marketing/social/x-post-queue.md`.
- The investor positioning the copy must not contradict: `pitch/README.md`.
