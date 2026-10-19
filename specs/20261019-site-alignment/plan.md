# Landing page and docs site: alignment with the project goals, the language, and the advertising approach

Date: 2026-10-19. Asked for: a complete overview of the landing page (`apps/marketing`,
landfalls.ai) and the docs site (`apps/docs`, docs.landfalls.ai) against the project goals, online
research on the best advertising approach and the best language for both sites, a plan, and the
updates. The research record with every source is `research.md` beside this file. Screenshots of
production before the change and of this branch after it are under `screenshots/`.

The project goals this is measured against are `PROJECT_GOALS.md` (the five fragmentation planes,
"not an AI SRE", who it is for) and the positioning lines in `pitch/README.md` (the shared context
layer for live incidents; pain in the buyer's order, channels first; answer in the product's order;
never "replaces"; suggest only; the gate scoped to what a responder's agent shares).

## 1. Where the two sites stood on 2026-10-19

**Aligned, and kept.** The channels-first one-liner on every surface; the problem-first hero; the
admission gate described only as wide as it is (a coding agent's findings and hypotheses are staged,
Beacon's are not); suggest only stated as a feature and in the stage copy; "complementary to your AI
SRE" once; the audience line (on-call, SRE, NOC and SOC teams and the managers pulled in); no price,
no plan, no "free"; Claude named alone for the manager brief; the Company second brain described as
learning by itself; real product screenshots rather than illustrations; the build gates that fail on
an em dash, a missing section id or an empty picture frame.

**Drifted, and fixed in this change.**

- **The responder's tool was named "harness" wherever a stranger reads first:** the h1 ("Five
  harnesses"), the canonical one-liner (meta description, share cards, JSON-LD, the docs index, the
  README), the nav label. The term is Landfall's own; the audience's vendors say "coding agent"
  (Anthropic "agentic coding tool", Cursor "your coding agent", Stack Overflow "coding agent tools",
  JetBrains "AI coding agents"), no competitor uses "harness", and every engineer already reads it as
  "test harness". See decision D1.
- **"Landfall is not a pager"** sat on the landing page while the same page's feature grid said
  "Run on-call inside Landfall, no other tool needed" (native on-call shipped 2026-10-17, routing and
  automatic paging 2026-10-18). Both were true in their own sense; together they read as a
  contradiction. See D4.
- **The docs index led with concepts, not the task.** The admired developer docs (Resend, Temporal,
  Sentry) lead with the quickstart and the install line and put the catalog after it.
- **Twenty-eight integration pages in one flat sidebar list,** where Sentry's and Stripe's docs group
  theirs by what they are for.
- **No page said plainly what Landfall does not do.** The facts were spread across eight pages.
- **No llms.txt.** A coding agent reading the docs on a responder's behalf had only HTML to crawl.
- **A time claim nobody timed** ("about five minutes") on the quickstart, and five "simply"s.

**Missing, and deliberately not added.** Logos and testimonials (there is no customer to quote; the
field story is anonymized and stays so); MTTR percentages (the category's proof currency, and a claim
Landfall should not make); a price (undecided).

## 2. What the research says, in ten lines

1. No controlled test of headline formulas for developer tools is public; the largest teardown (Evil
   Martians, 100+ pages) reports patterns: clarity over slogans, a real product screenshot for a
   UI-heavy product, open source as a trust signal and a secondary CTA, "no salesy BS".
2. "AI" is in at least 8 of 12 admired developer-tool heroes; it differentiates nothing, and
   developers rank "AI integration" near the bottom of what earns endorsement.
3. Developers monitor their agents: 63% rarely or never let one run unsupervised and 60% block
   unapproved system changes (Stack Overflow, April 2026 pulse, n=1,100). The control surface is a
   feature to market, not a limitation to hide.
4. Nobody in the incident-response and AI-SRE market leads with a war room as a shared space, with
   every responder's own coding agent named, with staging what an agent claims (they gate what it may
   do), with "shared context" as a noun, or with "complements your AI SRE". Everyone leads with "AI
   SRE", "autonomous", "resolve faster" and an MTTR percentage.
5. The audience's vendors say "coding agent"; no competitor says "harness".
6. For a pre-seed developer tool the channels with evidence behind them are founder-led outreach,
   open-source distribution and directory listings, one or two newsletter sponsorships with a
   published rate card, and a Show HN once a no-account demo exists. Paid social for this audience
   has only vendor-reported numbers, and about $1,850 cannot reach significance on any of them.
7. Docs traffic is now mostly agents (Mintlify, July 2026: 66%); llms.txt helps an agent working
   inside a site (0.11 broken retrievals per task against 2.23) and does nothing for rankings.
8. Admired docs indexes lead with the task and the install line, group integrations by purpose, and
   state limits plainly (Tailscale's security page is the model).
9. Voice: "you", active voice, present tense, task-first headings, no "simply", "easy" or "quickly"
   in procedures, no pre-announced features, concrete nouns.
10. CTAs on admired sites name an action or the cost; a self-serve primary with a sales secondary is
    the pattern. There is no measured case for or against a "Book a walkthrough" mailto.

## 3. Decisions

Each is marked by what backs it. "Measured" means a named survey, a study or a primary page fetched
on 2026-10-19; "opinion" means practitioner advice or an inference.

**D1. "Coding agent" first; "favorite harness" stays as Landfall's own term, introduced after it.**
Reverses one wording rule from 2026-08-25 ("say favorite harness, never coding agent") for the
places a stranger reads cold: the h1, the one-liner (and so every meta description, share card and
JSON-LD block, the README, the docs index description), the nav label, the stage and feature copy.
The term survives everywhere it is glossed: "Landfall calls it your favorite harness" in the
bring-your-own-agent section, the docs glossary, the quickstart (whose install step must say
"harness", because the CLI's own prompts do), and every docs page that already glosses it on first
mention. Measured (the vendors' own words, the competitor audit, the polysemy paper); the effect on
conversion is an inference. To revert: one `git revert` of this change's first commit, or replace
"own coding agent" with "favorite harness" in the eight places `apps/marketing/src/config.ts` lists.

**D2. Hero: problem first, the category in plain words, the agents named.** The h1 keeps its shape
("Five channels. Five coding agents. Zero shared context."). The lead names Claude Code, Codex and
Cursor, says "under their name", keeps the staged sentence, and adds "Landfall suggests fixes and
never runs one", because the control surface is the one claim nobody else leads with (findings 3 and
4). Opinion, consistent with the pattern reading.

**D3. The control surface is a headline feature, with a citation.** "Why now" adds the Stack
Overflow pulse figure next to the JetBrains figure, each with its source and date in the sentence.
Both were re-checked in the session (research.md, section 5). Measured.

**D4. "Not a phone pager", reconciled with native on-call.** The "Next to what you run" column now
says: not an AI SRE and not a phone pager; keep PagerDuty, incident.io or Opsgenie and let their
alerts open the room, or run on-call inside Landfall, which pages by Slack and email; no Slack or
Teams message enters the room; no Zoom or Meet. Every clause was checked against the native on-call
docs page (phone numbers are stored but not called; no SMS or push). Measured against the product.

**D5. CTAs unchanged.** "Create your organization" is specific, which the pattern favours; the
walkthrough mailto stays in the secondary slot. The research's "free-sounding" CTA advice is not
taken: the voice rule since 2026-10-06 is never the word "free" about the product, and "No credit
card" already sits under the buttons. Opinion either way.

**D6. Docs: task-first index, grouped integrations, a limits page, llms.txt, voice sweep.**
The index now opens with the install block and the quickstart card, then How a war room works, then
the new page "What Landfall does and does not do" (`/limits`), then the agent pages and the catalogs.
The Integrations section of the sidebar is grouped (cloud and telemetry; agents you run; paging and
on-call; chat, voice and updates; code and tickets; security; AI assistants; architecture and
status); prev/next follows the new order inside that section only, and no URL changed. `llms.txt`
is generated from `nav.ts` at build time, with the same loud failure as the sitemap, and the footer
points agents at it. "About five minutes" is gone from the quickstart (nobody timed it) and the five
"simply"s are gone. Measured for llms.txt and the index pattern, opinion for the rest.

**D7. The one-liner's second sentence stays.** "Landfall is the one war room where the whole crew
works from the same live context" names the category plainly and claims no gate it cannot keep.
Only the first sentence changed (D1).

**D8. Not done in this change, on purpose.** See section 6.

## 4. The advertising approach

Ranked by the evidence behind each move for this exact situation: pre-seed, one founder, no paid
customers, a free sign-up, no published price, a hosted product with an open-source CLI. Costs are
from the sources in `research.md`; "signal" is what the move can tell you, not a forecast.

1. **Founder-led outreach to people who feel the pain** (the incident.io and Resolve pattern:
   founder networks, design-partner pilots, one respected logo). Cost: time. Signal: qualified
   conversations, the unit the pre-registration already counts. Time to signal: two to four weeks.
   The strategy review's "six first meetings a week" and the tier-2 list stand. This is the only
   move with a case study behind it.
2. **List the CLI and the hosted connector in the MCP directories:** Anthropic's Connectors
   Directory (a review form, any plan, a test account with dummy data), the official registry
   (`server.json`, DNS-verified namespace), Glama (auto-indexed from GitHub), Smithery, mcp.so.
   Cost: none. Signal: installs by directory, if each listing gets its own instrumented join URL.
   The annotation requirement is already met. The public demo room the strategy review asks for
   first (a zero-org join) is still the blocker for the Claude directory's reviewer.
3. **One newsletter with a published rate card:** DevOps'ish at $750 a week (7,000+ subscribers,
   46% open, 10% click; past sponsors Datadog and Honeycomb), with a campaign code of its own.
   Signal: a few hundred clicks and the page CTA rate on them. Time to signal: one to two weeks.
   SRE Weekly prices by email only; ask.
4. **Show HN, once, after the demo room exists** ("an open-source CLI that puts Claude Code and
   Cursor in the same incident war room"). Cost: none. Median post: 2 points; a working demo
   without an account is the one thing every source agrees on. Not before.
5. **The planned Reddit test, kept small and read as qualitative.** Conversation placement (ads in
   comment threads) and subreddit targeting, the plain-text creatives already made, no "Max"
   automation. At $18 a day per angle the pre-registered thresholds (pooled CTR 0.5% success, 0.2%
   kill) still apply; the read is clicks and replies, not signups.

**Change in the planned flight.** The LinkedIn Israel line ($210 at engineering-manager seniority)
has the weakest case: CPC rises with seniority, LinkedIn needs 300 members per audience and
suggests 50,000, and no Israel SRE or NOC audience figure exists. Check the Campaign Manager
forecast first; if it shows under a few thousand matching members, spend the $210 on direct messages
and the two Tel Aviv meetups instead (DevOpsDays TLV; the DoiT "devops in israel" group).

**Avoid:** LinkedIn at seniority without a forecast; conference sponsorship this year (DevOpsDays
sells no booth, no pitch and no attendee list; EUR 1,000 to 7,000); Product Hunt; Google Search on
"incident management software" (the funded competitors own it, and the intent is the pager
category).

**Measurement without pixels.** Keep the campaign codes and server-side signup events. Two things
only the product can add, both outside this change: a required "how did you hear about Landfall"
field at sign-up (free text, stored with the account), and a campaign-code field for the founder's
conversation log. About $1,850 reaches significance on nothing; count conversations.

**The creative rules, unchanged:** no price, no "replaces", no "AI SRE", no MTTR percentage, no em
dash; the plain product screenshot; the install line.

## 5. The language, consolidated

The voice rules live in `apps/marketing/social/x-post-queue.md` and apply to both sites and every
ad. This section records what changed and why; it does not replace that file.

- **The one-liner, verbatim:** "Incidents fragment across Slack, Teams, Zoom, DMs and every
  responder's own coding agent. Landfall is the one war room where the whole crew works from the
  same live context." Copied, in this change, to every place `apps/marketing/src/config.ts` lists.
- **The category, in plain words:** the shared context layer for live incidents.
- **The responder's tool:** "coding agent" first (named: Claude Code, Codex, Cursor), "favorite
  harness" introduced after it as Landfall's word. "AI agents" stays the room crew (Beacon and
  every connected agent). Beacon is "the room's AI agent".
- **The control surface, said as a feature:** suggests and never runs a change; a finding or
  hypothesis a coding agent shares is staged until the room admits it; the author's vote never
  admits alone; a human override always wins; hidden, not deleted.
- **Stats only with the source and date in the sentence,** and only ones re-checked against the
  source: JetBrains (August 2026) and Stack Overflow (April 2026 pulse). Vendor MTTR figures never.
- **Words that stay out:** replaces, AI-native, AI SRE (as a label for Landfall), autonomous,
  agentic, specialists, runbook, best, revolutionary, AI-powered, free, simply, easy, quickly,
  "coming soon".
- **Docs voice:** you, active, present tense, task-first headings, what it does not do said plainly,
  positioning only on the index and the concepts page.

## 6. Not in this change, in order of value

1. **The public demo room** (a zero-org join replaying the CloudFront 5xx scenario): the gate for
   the Claude directory listing, Show HN and every ad's landing path. Product work, not copy.
2. **A "Landfall next to incident.io's MCP server" page** (and Rootly's): comparison pages are the
   most-cited page type in AI answers (84 of the top 100 URLs in one B2B study), and the strategy
   review already asked for them with a "use both" CTA. Needs a careful claims pass against each
   competitor's live docs; not a copy change.
3. **Each docs page served as Markdown** (`.md` suffix, as Sentry and Temporal do): the machine route
   that grew from 25% to 54% of agent traffic in six months. Needs an HTML-to-Markdown step in the
   prerender; no dependency for it is in the repo.
4. **A "Connect your agent" page with one heading per client** (Stripe's `stripe agent setup`
   pattern): the quickstart's table already covers it; a separate page earns its place once there
   are deep links to show.
5. **The "how did you hear about Landfall" field** at sign-up (section 4).
6. **Grouping the Triggering section** the way Integrations is grouped now.
7. **A re-rendered share image** if the operator wants the new one-liner in the pixels; today's
   image says "Incidents fragment across channels. One war room where every finding lands.", which
   contradicts nothing.
8. **The open operator items from the 6 October review:** PostHog "Discard client IP data", the
   ad accounts, the C creative, the end-to-end `poc1-test` run.

## 7. What this change ships, and how it was checked

- `apps/marketing`: the hero, the problem, bring-your-own-agent, shared-context, where-you-work,
  stage, feature, why-now and next-to-what-you-run copy; the nav labels; the one-liner in
  `config.ts` and the nine strings in `index.html` that carry it.
- `apps/web/index.html` and `README.md`: the one-liner.
- `apps/docs`: the index (lead, install block, task-first "Start here", the limits card), the new
  `/limits` page, grouped Integrations in `nav.ts` and the sidebar, `scripts/gen-llms.mjs` and the
  footer line, the quickstart lead, the concepts glossary entry, five "simply"s.
- `apps/marketing/social/x-post-queue.md`: the one-liner and the terminology rule.
- Checks: `pnpm nx run-many -t typecheck lint test -p marketing docs`, both builds (the prerender
  gates run there), a local serve of both built sites captured at desktop and phone widths
  (`screenshots/after-*.png`), and a grep of the built HTML for "favorite harness" outside a gloss,
  for em dashes, and for "not a pager".

## 8. Owned by the operator

- Whether D1 stands (the wording rule of 2026-08-25 is reversed for cold reads only; the revert is
  one commit).
- The planned flight's LinkedIn line (section 4).
- The demo room, the directory listings and the newsletter buy, in that order.
