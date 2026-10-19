# Research record: landing page language, advertising approach, competitor messaging, docs as a growth channel

Date: 2026-10-19. Four web research passes, one per question, each run by a separate agent with
WebSearch and WebFetch and no access to the repo. The findings below are condensed; every claim keeps
its source and a label: **measured** (a named survey or study, or a primary page fetched that day),
**vendor** (self-reported by a company that sells in the area), **opinion** (practitioner advice or
the researcher's inference). Two statistics used in the new copy were re-checked in the session
against their sources (section 5).

Companion: `plan.md` in this directory turns these findings into decisions.

## 1. Landing-page language for developer tools

- **No controlled test of problem-first versus product-first headlines for developer tools is
  public.** Agency guides say problem framing suits early-awareness traffic and solution framing suits
  comparison-stage traffic, with no data. Developer-tool pages rarely have the traffic for
  micro-tests; make bold changes and test sequentially. Opinion.
  https://www.peal.dev/blog/landing-page-optimization-developer-tools-what-converts
- **The largest teardown (Evil Martians, 100+ developer-tool pages, 2025-07-08) reports patterns,
  not conversion rates:** centered heroes with a bold headline and a visual directly below; "no
  salesy BS"; a product screenshot for UI-heavy products and a code snippet for tools without a UI;
  logos right after the hero when they exist, one testimonial with a photo when they do not; a bare
  function list "doesn't sell well"; slogan-style copy is discouraged for new or niche tools, where
  clarity matters more; open source and GitHub are used as a trust signal and as a secondary CTA.
  Opinion, descriptive.
  https://evilmartians.com/chronicles/we-studied-100-devtool-landing-pages-here-is-what-actually-works-in-2025
- **Developers rank "AI integration" near the bottom of what makes them endorse a technology**
  (Stack Overflow 2025 survey, as quoted by an agency; not checked against the original). Trust in AI
  accuracy fell from 40% to 29%; 66% say AI output is "almost right, but not quite". Advice: lead with
  engineering quality and market the control surface (audit trails, overrides, boundaries) as a named
  feature. Measured for the survey, opinion for the positioning.
  https://www.catchyagency.com/post/ai-powered-is-not-a-value-prop-how-to-position-developer-tools-when-your-buyers-don-t-trust-ai
- **"AI" and "agents" appear in at least 8 of 12 admired developer-tool heroes fetched on
  2026-10-19** (Linear "for teams and agents", Vercel "Agentic Infrastructure", Grafana, Honeycomb
  "built for the AI era", Temporal, Tailscale, Cursor "your coding agent", Warp). The word is
  saturated; it differentiates nothing on its own. Resend's hero is a plain definition ("the email
  API for developers"); PostHog's is "your product's context layer". Most CTAs name an action or the
  cost ("Get started free", "Download for macOS", "Start connecting devices"), not a bare "Get
  started". Honeycomb, Linear and Vercel pair a sales CTA with a self-serve one. Tailscale is the only
  one with a superlative plus "replaces", the two things Landfall's rules forbid. Measured (primary
  fetches), pattern reading is opinion.
- **PostHog's handbook:** "Developers tend to distrust marketing." "Concrete nouns and real examples
  beat abstract claims every time." "Developers trust honesty more than polish," including about
  limitations. Opinion from a respected practitioner.
  https://posthog.com/handbook/brand/tone
- **CTA wording:** a tally of 110 SaaS pricing pages found "Start Free Trial" (29.1%) and "Get
  Started" (28.2%) about equally common; a count, not a conversion result. Demo request forms convert
  at 1 to 2% of visitors with 30 to 60% no-shows (vendor benchmark, 2026). No evidence either way on
  a "Book a walkthrough" mailto; the pattern across the sample is a self-serve primary with a sales
  secondary. Measured (count), vendor (demo forms), opinion (mailto).
  https://saasresearchlab.com/report/cta-analysis
  https://getperspective.ai/blog/the-end-of-the-demo-request-form-saas-conversion-benchmarks-2026
- **Words to avoid for developer audiences:** salesy language, generic function lists, "AI-powered"
  as the value proposition, speed and "smarter" claims, buzzwords, untested industry phrases,
  unqualified superlatives, "replaces". Opinion (Evil Martians, Catchy, PostHog).

### Terminology: "harness" versus "coding agent"

- Anthropic: "Claude Code is an agentic coding tool"; it speaks of "other coding agents" and uses
  "harness" only in one blog link title. Measured, primary. https://code.claude.com/docs/en/overview
- Cursor's own h1: "Cursor is your coding agent for building ambitious software." Measured, primary.
  https://cursor.com
- Stack Overflow's April 2026 pulse lists "coding agent tools" and, separately, "agent harnesses" as
  tool categories; its October 2026 retrospective does not use "harness" at all. Measured.
  https://stackoverflow.blog/2026/05/27/agents-on-a-leash-agentic-ai-remains-mostly-monitored-at-work/
  https://stackoverflow.blog/2026/10/01/a-look-back-before-we-look-forward-a-developer-survey-retrospective/
- JetBrains: "AI coding agents". Measured (via search summaries; the blog returns 403).
  https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
- "Harness" is real but polysemous in 2026: a 2026 paper lists three meanings (the whole product such
  as Claude Code or Codex CLI, an evaluation scaffold such as SWE-bench, an agent framework or SDK),
  and every engineer already knows "test harness". No evidence that on-call SREs read it as "my
  coding agent". No competitor uses it (section 3). Measured for the paper, opinion for the
  inference. https://arxiv.org/pdf/2606.10106 https://addyosmani.com/blog/agent-harness-engineering/
- Gap: r/sre, r/devops and Hacker News usage was not retrievable.

## 2. Advertising and acquisition for a pre-seed developer tool

Reliability warning from the pass: public evidence for this niche is thin and mostly vendor-authored.
Verified primary sources: the DevOps'ish rate card, PostHog's handbook, LinkedIn's help pages,
Anthropic's directory FAQ, Firebrand's Reddit B2B guide (2026-08-05). Not found at all: Pointer's and
Last Week in AWS's prices (404), SRE Weekly's price (by email only), TLDR's current rate card, any
Draft.dev or SlashData survey on ads, any dated founder statement on where incident.io, Rootly, Cleric
or Resolve got their first customers, any Israel-specific NOC or SRE community data beyond one meetup.

- **Reddit:** CPC quoted at $0.50 to $4.00 (median about $1.25); B2B or technical CTR 0.2 to 0.5% by
  one source, up to 1.2% by another; no Reddit-published B2B benchmark. Cost-per-signup claims
  ($38 per MQL on r/devops and r/sysadmin for an unnamed observability startup, against $267 on
  LinkedIn) are anonymous. Reddit's 2026 B2B guidance (via Firebrand) favours conversation placements
  (ads inside comment threads) and keyword or conversation targeting; automated "Max" campaigns need
  conversion volume a pre-seed company does not have. daily.dev (which sells the alternative) says
  Postmark got 12.8 times more signups from daily.dev than from Reddit. All vendor.
  https://benly.ai/learn/reddit-ads/reddit-ads-cost-benchmarks
  https://www.stackmatix.com/blog/reddit-ads-tech-startups-roi
  https://www.firebrand.marketing/2026/08/reddit-ads-best-practices-for-b2b-in-2026/
  https://business.daily.dev/resources/where-to-advertise-your-dev-tool/
- **LinkedIn:** Dreamdata's 2026 report (data Aug 2024 to Jul 2025, published 2026-03-10) gives an
  average CPC of EUR 5.98 and a 272-day buyer journey; other guides quote $5 to $14, with seniority
  raising it. LinkedIn requires at least 300 members per audience and suggests 50,000 for results;
  an Israel-only SRE or NOC audience may not clear the floor. Measured (Dreamdata, LinkedIn help),
  vendor (the rest). https://dreamdata.io/blog/linkedin-ads-benchmarks
  https://www.linkedin.com/help/lms/answer/a423690
- **Google Search:** no data for incident keywords; generic B2B SaaS search CPC quoted at $15 to $35
  or more. Keyword Planner is the only real source. Vendor.
- **Newsletters:** DevOps'ish, the one verified rate card: $750 a week (a 4-week minimum noted
  elsewhere), 7,000+ subscribers, 46% open rate, 10% click rate, past sponsors Datadog and
  Honeycomb. Niche developer newsletters run about $100 to $2,000 a placement; TLDR-scale $3,500 to
  $15,000 or more a send. Measured (DevOps'ish), vendor (ranges). https://devopsish.com/sponsor/
- **Hacker News:** free and high variance; the median Show HN scores 2 points, 50 points is the top
  6%; a front page claims 5,000 to 30,000 visitors in a day; waitlist pages and AI-written comments
  are penalised; a solo founder's post was removed within minutes in April 2026 for low-trust votes.
  Top-decile Show HN repos were a median 17 days old in 2026 (430 launches analysed). Vendor and
  secondary.
  https://business.daily.dev/resources/hacker-news-marketing-developer-tools-show-hn-launch-day-sustained-coverage/
  https://dev.to/pennyforgehq/show-hn-launches-now-run-on-repos-created-days-before-posting-it-used-to-be-months-3i90
- **Product Hunt:** no longer a shortcut; the buyer is not browsing it. Vendor, opinion.
- **Conferences:** DevOpsDays tiers run about EUR 1,000 to 7,000, sell no booths or pitches and
  share no attendee lists; major conferences $5,000 to $50,000 or more. Measured (sponsor pages).
  https://devopsdays.org/events/2026-vilnius/sponsor/
- **What works instead of ads:** PostHog's handbook lists "paid ads" under what it does not do;
  word of mouth, tutorials, docs and a self-serve site are the engine (measured, but PostHog is a
  high-volume product with a free tier). Stack Overflow 2025: technical documentation is the top
  learning resource at 68%; 75% prefer asking a person over trusting uncertain AI output (measured;
  not a survey of ad trust). "Developers distrust ads" has no current survey behind it; the only one
  found is from 2013. https://posthog.com/handbook/how-we-get-users
  https://stackoverflow.co/company/press/archive/stack-overflow-2025-developer-survey/
- **MCP directories:** Anthropic's Connectors Directory takes a review form on any plan and wants a
  test account with dummy data if login is required; Glama auto-indexes from GitHub; mcp.so and
  Smithery take submissions; the official registry is registry.modelcontextprotocol.io. No directory
  publishes install or traffic data. Measured (Anthropic FAQ), secondary (the rest).
  https://support.claude.com/en/articles/11596036-anthropic-mcp-directory-faq
- **How incident and observability startups got first customers:** founder networks, open-source
  tooling first, design-partner pilots with one respected logo. incident.io's founders met at Monzo
  and open-sourced Slack incident tooling first; early customers' executives were seed investors.
  Resolve.ai says it worked with design partners and gave 100+ demos. FireHydrant grew out of the
  CEO's incident-management course. Secondary; no dated primary founder statements found.
  https://incident.io/blog/weve-raised-from-index-point-nine-and-angels
  https://resolve.ai/blog/post-resolve-is-live-whats-next
- **Creative:** on Reddit, plain technical explanations and real screenshots are said to beat
  polished visuals; conversation placements and benefit-first calls to action; Show HN wants a working
  demo or repo, not a waitlist. Vendor, opinion.
- **Israel:** a "devops in israel" meetup (DoiT) pointing at a Facebook group, Operations Israel;
  DevOpsDays Tel Aviv. Nothing on Telegram groups or Geektime. Opinion: LinkedIn is reasonable for
  founder conversations only if Campaign Manager forecasts several thousand matching members.
- **Measurement without pixels:** UTMs are lost to ad blockers, copied links and last-click
  defaults; at about $1,850 no channel reaches significance, so treat the test as qualitative, count
  a pilot conversation rather than a click, and add a "how did you hear about Landfall" field at
  signup. Vendor and opinion. https://www.cometly.com/post/utm-tracking-limitations

## 3. Competitor messaging, fetched 2026-10-19

Verbatim hero lines (WebFetch summaries; wording can differ slightly from the live DOM):

| Vendor | H1 | Category word | Trust claim | Pricing |
| --- | --- | --- | --- | --- |
| incident.io | "With great product, comes great reliability" | "software reliability platform" | "Humans and agents, working in lockstep" | link, no figures |
| incident.io AI SRE | "AI SRE that investigates incidents like your most tenured engineer" | "AI SRE" | the only change is a PR you review and merge | calculator, no figures |
| Rootly | "AI for on-call and incident response." | "AI-native incident management platform" (title) | "every change requires explicit human sign-off" (AI SRE page) | link, "1/2 the price" of PagerDuty |
| FireHydrant (Freshworks) | "All-in-One Alerting, On-Call, and Incident Management" | incident management | "Resolve incidents up to 90% faster" | link |
| PagerDuty | "Move fast and MAKE SURE it works." | "The AI-First Operations Platform" | "AI agents automate the toil" | none |
| Opsgenie | "Migrate Opsgenie with no downtime" | end of support 2027-04-05 | | |
| Datadog Bits | "Bits Investigation" | "always-on SRE agent" | "autonomous alert investigations" | link |
| Resolve.ai | "AI SRE" | "AI SRE" | "Goes on-call on your behalf and autonomously resolves incidents" | none |
| Cleric | "Prevent incidents" | Gartner "AI for SRE" | read-only by default, fix PRs need approval | free trial |
| Traversal | "The AI SRE for the enterprise" | "AI SRE" | "autonomously diagnoses and fixes", "act unprompted" | get pricing |
| Wild Moose | "From firefighting to fewer fires with agentic AI" | "AI SRE agents" | integrations read-only | none |
| Keep | "The Open-Source AIOps Platform" | "AIOps" (joining Elastic per banner) | | open source |
| Grafana IRM | "On-call and incident response built into your Grafana Cloud stack" | "IRM" | | public: $0 and $20 a user |
| Spike.sh | "Spike calls your team when things go wrong." | on-call | "Connect Spike to Claude, Cursor, or any MCP-compatible tool" | trial |

- **Dominant words:** "AI SRE", "autonomous", "resolve faster", MTTR percentages (70%, 80%, 90%),
  "on-call", "incident management", "platform", "agents". "Context" appears only as a feature
  adjective (Rootly "all the context", PagerDuty "Context Over Cleverness", Datadog "Context Graph").
- **Nobody leads with:** "war room" as a shared space; "every responder's own coding agent" named
  as Claude Code, Codex or Cursor; staging or admitting what an agent claims (vendors gate what an
  agent may do, never what it may claim); "shared context" as a product noun; "learns across
  incidents"; "managers read status without interrupting"; "complements your AI SRE".
- **Coding agents in competitor copy:** Rootly ("editors like Cursor, Windsurf, and Claude"), Spike
  ("Claude, Cursor, or any MCP-compatible tool") and PagerDuty (logos) treat MCP as a way to drive
  their own platform from an IDE. Resolve ("giving the production context to coding agents") and
  Cleric ("Your coding agents plan, write, and review code") treat them as upstream or downstream
  tools, never as co-responders. No competitor uses "harness".
- **Autonomy camps:** "acts for you" (Resolve, Traversal, Datadog, Komodor) versus "gated" (Rootly,
  incident.io, Cleric, Wild Moose), and the gate never makes the headline.
- **Landscape 2026:** Opsgenie support ends 2027-04-05; FireHydrant into Freshworks (closed early
  January 2026); Resolve.ai $125M Series A at $1B (2026-09-16, per search metadata); incident.io's
  last round $62M Series B (April 2025); Keep "joining forces with Elastic" (banner); Hyground EUR 3M
  pre-seed (March 2026). Unverified: Rootly 2026 funding, Traversal's round size, Parity's page
  (empty fetch), Komodor's homepage (403).
- **Do not echo:** "autonomously resolves", "goes on-call on your behalf", "acts unprompted"; "calls
  your team when things go wrong" or any paging promise; "resolve incidents X% faster", MTTR
  percentages, "AI SRE" as the category.
- **Claims nobody makes that fit Landfall:** every responder's own coding agent joins the same room
  with one shared context; what an agent finds is staged until the room admits it; suggest only as
  the headline, next to "works alongside your AI SRE"; a second brain that learns after every
  incident; managers read status without interrupting.

## 4. Docs as a growth channel

- **Docs traffic is now mostly agents.** Mintlify: agents were 66% of measured traffic on Mintlify
  docs in July 2026 (15.2% in January), about 78% in October so far. Vendor; agents with a browser
  user agent are counted as humans. https://mintlify.com/blog/state-of-docs-traffic
- **Index pages that work lead with a task entry, then a catalog.** Resend: tagline, llms.txt
  pointer, prerequisites, a quickstart grid, no time claims. Temporal: Quickstart first, no time
  claims. Sentry: summary, "append .md to any URL", an "Instructions for AI Coding Assistants"
  block, catalogs grouped by category (notifications and incidents, source control, issue tracking),
  and "Security, Legal, & PII" as a top-level section. Measured (primary fetches 2026-10-19).
  https://resend.com/docs/introduction https://docs.temporal.io/ https://docs.sentry.io/
- **"Under N minutes" claims are not what the best sites do;** no evidence either way. Opinion.
- **Developers still go to documentation first:** 68% (Stack Overflow 2025); 44% learned with AI
  tools, up from 37%; 45% name "almost right, but not quite" answers as their top frustration.
  Measured. https://stackoverflow.blog/2025/07/29/developers-remain-willing-but-reluctant-to-use-ai-the-2025-developer-survey-results-are-here/
- **llms.txt:** 36,120 sites served one in May 2026 (8.8 times June 2025), but Ahrefs' server logs
  (137,000 domains) show 97% of the files got zero requests, and AI retrieval bots made 1.1% of the
  requests that did arrive; SE Ranking found no correlation with citation frequency; Google says it
  does not use it. The one measured benefit is for coding agents working inside a site: Mintlify's
  benchmark (2,400 runs, 20 sites, Claude Code and Codex) found 2.23 404s per retrieval with HTML,
  1.42 with Markdown, 0.11 with Markdown plus llms.txt. Direct `.md` requests rose from 25.1% to
  54.4% of machine-route volume between February and July 2026. Secondary (Ahrefs via ppc.land),
  vendor (Mintlify), secondary (Google via techwyse).
  https://ppc.land/llms-txt-adoption-rises-8-8x-but-97-of-files-get-zero-ai-requests/
  https://www.techwyse.com/news/ai-search/google-john-mueller-llms-txt-speculative-webmcp-ai-agents
- **Docs MCP servers are used mostly for search** (Mintlify: 1.42M tool calls, 56.57% search). Stripe
  exposes `search_stripe_documentation`; Sentry advertises mcp.sentry.dev. Vendor, primary.
  https://docs.stripe.com/mcp
- **AI citations:** AirOps claims sequential heading structure raises citation odds 2.8 times and
  83% of citations came from pages updated within 12 months; comparison pages were 84 of the 100
  most-cited URLs in a 380,000-answer B2B study. Vendor and agency; nothing docs-specific.
  https://www.airops.com/blog/aeo-answer-engine-optimization
- **Meta descriptions:** Google replaced the hand-written description in 62.78% of cases (Ahrefs,
  2020, 20,000 keywords); no 2026 update; descriptions still feed llms.txt entries. Measured, old.
  https://ahrefs.com/blog/meta-description-study/
- **Voice (Google and Microsoft style guides, fetched 2026-10-19):** "you", active voice, present
  tense, task-first headings, no "simply", "it's easy" or "quickly" in procedures, no "please note",
  descriptive link text, don't pre-announce features; lead with what matters, be brief, start with a
  verb. Primary. https://developers.google.com/style/highlights
  https://learn.microsoft.com/en-us/style-guide/top-10-tips-style-voice
- **Docs as the product's honest contract:** Tailscale's security page states what it cannot do and
  what metadata it does receive, in plain language; Fly.io's and Sentry's entry pages are indexes
  that link out. No measured evidence that a plain limits page moves SRE or security buyers; the
  examples are the case. Primary (Tailscale), opinion (effect). https://tailscale.com/security
- **Connect-to-your-agent pages:** Stripe leads with one command (`stripe agent setup`) that detects
  and configures each agent, then one heading per client (Cursor, Claude Code, Claude Desktop, Codex,
  ChatGPT, VS Code, other) with the exact command or JSON and one-click links where the client has
  them, then auth and admin controls, then a prompt-injection warning. Claude Code's docs give one
  heading per transport with a copy-paste command; Cursor leads with one-click install. Primary.
  https://docs.stripe.com/mcp https://code.claude.com/docs/en/mcp https://cursor.com/docs/mcp

## 5. Statistics re-checked in the session

- **Stack Overflow, April 2026 Pulse Survey** (1,100 developers and working professionals, late April
  2026, published 2026-05-27): "59% use agents at work at any frequency, compared to 31% in the
  2025 Developer Survey"; daily use 37% (14% in 2025); "63% of technologists still rarely or never
  let agents run entirely on autopilot"; "Most (60%) of survey respondents block agents from making
  unapproved system changes". Fetched 2026-10-19.
  https://stackoverflow.blog/2026/05/27/agents-on-a-leash-agentic-ai-remains-mostly-monitored-at-work/
- **JetBrains, Developer Ecosystem Survey 2026** (15,000+ professional developers, May to July 2026,
  blog post August 2026): about 39% of professional developers use Claude Code at work, up from 18%
  in JetBrains' January 2026 survey; 90% use AI coding agents at work at least weekly, 68% daily.
  The blog returns 403 to fetch tools; confirmed through JetBrains' own search snippet and
  I-Programmer and Gigazine write-ups on 2026-10-19.
  https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
