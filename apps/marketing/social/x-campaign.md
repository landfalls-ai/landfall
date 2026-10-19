# X campaign: 9 November to 18 December 2026

Six weeks on X from @landfallsai: the queue's posts in a fixed order, seven new posts, two
threads, four video posts that wait on their release gates, and a reply program that runs every
weekday. Written 2026-10-19 against the sites as deployed that day, the voice rules in
`x-post-queue.md`, the ad plan in `specs/20261019-site-alignment/plan.md` section 4, and the
platform research in section 2 below. The LinkedIn counterpart is `linkedin-campaign.md`.
`specs/20261006-landing-review/ad-test/check-codes.mjs` checks this file: every landfalls.ai link
is in the codebook, every post is 280 characters or fewer with a link counted as 23, and nothing
carries an em or en dash.

## 1. What it is for

- **The unit counted is a conversation,** not a signup. Paid social at this budget reaches
  significance on nothing (plan section 4), and X has no job-title targeting at all, so the campaign
  is organic and is judged by replies and direct messages from people in on-call, SRE, NOC, platform
  or engineering-management roles, and by qualified conversations under the H6 rubric
  (`specs/20261006-landing-review/ad-test/preregistration.md`: someone in such a role, at a company
  with a 24/7 rotation, whose incidents span more than one chat or bridge).
- **Who it speaks to:** the daily user first (the on-call engineer or SRE who already investigates
  with Claude Code, Codex or Cursor), the incident commander second, the person who signs third.
  X is where launches and reach happen for developers; depth happens in replies.
- **The one idea, in every post:** incidents fragment across channels and across every responder's
  own coding agent; Landfall is the one war room beside those channels where the whole crew works
  from the same live context; a finding an agent shares is staged until the room admits it; Landfall
  suggests fixes and never runs one. Three angles carry it, the same three the paid test runs:
  A channels scatter, B teammates' agents work in private, C a pasted hypothesis reads as fact.

## 2. How X works now, and the rules that follow

Checked 2026-10-19. Each line says whether it is measured, a platform statement, or a vendor claim.

- **Links.** On 29 July 2026 Musk answered Paul Graham that X had not penalized posts with links
  "for over a year", and on 28 July X's product chief told Zuckerberg links no longer need to go in
  replies (platform statements, no formal announcement). PPC Land's reading of the recommendation
  code X open-sourced on 20 January 2026 found no rule about URLs, and still measured 94% fewer views
  on linked posts in its sample: the model predicts replies, likes and reposts, and a click that leaves
  X is none of those (measured by a trade publication, sample not stated).
  https://ppc.land/x-drops-year-old-link-penalty-musk-tells-zuckerberg-on-platform/
  **Rule:** a link only where the link is the point (the docs page, the quickstart), in the body, as
  the queue already does; never in the first post of a thread; most posts carry no link at all.
- **Replies.** Every guide weights a reply, and above all a reply the author answers, far above a
  like (vendor claims; the exact weights are not in the published code).
  https://socialpilot.co/blog/twitter-algorithm **Rule:** answer every reply within the hour, and
  spend more of the week replying to other people than posting.
- **Length and video.** 280 characters on a standard account; Premium long posts are reported at
  4,000 characters and Premium+ at 25,000 (third-party guides; the X help page returned 403 to our
  fetch, so confirm in the composer). Standard video upload: 2 minutes 20 seconds, 512 MB (reported).
  Every cut in `demos/video-playbook/` is under 60 seconds, so no tier is needed for video.
  **Rule:** stay under 280 and use a thread for anything longer. Premium is optional: its one use is
  the edit button (the 13 August post's missing period).
- **Timing.** The audience is United States and Israel. Post at 14:30 UTC on weekdays (09:30 New
  York, 06:30 San Francisco, 16:30 Tel Aviv) and run the reply program in the same window.
- **Hashtags.** None. They add nothing on X for this audience and read as advertising.
- **Where developers are** (daily.dev, 2026, opinion from a vendor): X for launches and reach,
  Bluesky for discussion, Mastodon for open-source niches.
  https://daily.dev/blog/where-developer-twitter-went-x-bluesky-mastodon-2026/ No measured SRE
  audience figure exists for any of them. **Rule:** X is the one network in this campaign; a Bluesky
  mirror of the same text costs five minutes a post and can start in week 3 if the operator wants it,
  with no separate copy.

## 3. The account before 9 November

- **Bio** (140 characters, under the 160 limit): "One war room where the whole crew works from the
  same live context, with every responder's own coding agent. Suggests fixes, never runs one."
- **Profile link:**
  `https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-profile&utm_content=profile`
- **Pinned post:** queue post 0, posted on Monday 9 November and pinned the same hour.
- **Header image:** `apps/marketing/public/og-image.png` (1200x630) until a 1500x500 crop of the
  product screenshot is made.
- **Follow, from the account:** incident.io, Rootly, FireHydrant, PagerDuty, Datadog, Honeycomb,
  Grafana, SRE Weekly, DevOps'ish, Claude (Anthropic), OpenAI Developers, Cursor. Their threads are
  where the reply program finds people.
- **Clear the video gates** or plan without the videos (section 7).
- **The start rule.** The paid flight holds this queue until 8 November. If the flight has not
  launched by 26 October, the hold is void: start the whole calendar one week earlier and keep the
  order. The org1 posts keep their own dates in the codebook either way.

## 4. The calendar

Three posts a week, Tuesday to Thursday, plus the Monday pin in week 1 and a Friday in week 6.
Q means a post from `x-post-queue.md` by its number, N a new post from section 5, T a thread from
section 6, V a video post from section 7, org1 the three pre-registered organic posts in the queue.
A video slot says what goes out instead if that video's gates are still open.

| Week | Date | Post | Asset | Link |
| --- | --- | --- | --- | --- |
| 1 | Mon 9 Nov | Q0, pinned | none | none |
| 1 | Tue 10 Nov | org1-x-a | `a-img1-1200x1200.png` | codebook |
| 1 | Thu 12 Nov | org1-x-b | `b-img1-1200x1200.png` | codebook |
| 2 | Tue 17 Nov | org1-x-c, or Q1 if creative C is still held | `c-img1-1200x1200.png` | codebook |
| 2 | Wed 18 Nov | N1 why now | none | none |
| 2 | Thu 19 Nov | Q4 bring your own agent | `apps/docs/public/images/claude-code/mod-band.png` | docs |
| 3 | Mon 23 Nov | Q3 suggest only | none | none |
| 3 | Tue 24 Nov | T1 five agents | none | last post, codebook |
| 3 | Wed 25 Nov | Q1, or Q11 if Q1 went out on the 17th | none | none |
| 4 | Tue 1 Dec | N2 limits | `creatives/limits-doc-p1.png` | docs |
| 4 | Wed 2 Dec | Q2 meet Beacon | `apps/docs/public/images/widgets/info-panel.png` | none |
| 4 | Thu 3 Dec | V01, or Q8 AWS with zero keys | `v01` cut | codebook |
| 5 | Tue 8 Dec | T2 how a finding is admitted | none | last post, docs |
| 5 | Wed 9 Dec | Q6 self-hosted observability | `apps/docs/public/images/grafana/` (pick one) | docs |
| 5 | Thu 10 Dec | N3 llms.txt | none | docs |
| 6 | Tue 15 Dec | V03, or Q11 if it has not gone out | `v03` cut | codebook |
| 6 | Wed 16 Dec | Q5 the second brain | `apps/docs/public/images/second-brain/wiki-lesson.jpg` | none |
| 6 | Thu 17 Dec | Q9 the postmortem | none | none |
| 6 | Fri 18 Dec | N4 on-call shipped | none | docs |

Reserve, in this order, for a slot that frees up or for January: Q7 the brief from Claude, Q10 the
name, V02, V08. Thursday 26 November is Thanksgiving in the United States, so week 3 posts Monday to
Wednesday. No post on 24 or 25 December, and the next calendar starts Monday 4 January 2027.

Image notes: the docs pictures are already blurred for publishing (`specs/20261006-*` privacy pass).
A `.webp` docs picture is converted first (`sips -s format png in.webp --out out.png`). Every image
gets alt text, one sentence, written from the picture.

## 5. The new posts

### N1. Why now (Wed 18 Nov)

> 63% of developers rarely or never let an agent run unsupervised (Stack Overflow pulse survey, April 2026).
>
> Landfall is built the same way. Agents in the room suggest a fix with blast radius and undo. A person applies it. Landfall never runs a change.

### N2. Where the product stops (Tue 1 Dec)

> A product page should say where the product stops.
>
> Ours: Landfall never runs a change. No Slack or Teams message enters the room. Not a phone pager. Your agent's code and secrets stay on your machine.
>
> https://docs.landfalls.ai/limits

### N3. Docs for your agent (Thu 10 Dec)

> Our docs now ship an llms.txt, so the coding agent you point at them reads the whole map in one fetch.
>
> Setup is three commands. landfall install detects Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop and Windsurf.
>
> https://docs.landfalls.ai/llms.txt

### N4. On-call shipped (Fri 18 Dec)

> Shipped: on-call schedules, escalation policies and routing rules inside Landfall. When an alert opens a war room, Landfall pages whoever is on call by Slack message and email.
>
> Not a phone pager. Keep PagerDuty or Opsgenie; their alerts open the room.
>
> https://docs.landfalls.ai/integrations/native-oncall

Checked against the native on-call docs page on 2026-10-19: pages go by Slack message and the
person's account email, a phone number is stored but not called, and automatic escalation runs only
while an admin's standing approval covers the setup. If the operator prefers the longer truth, change
"Landfall pages" to "Landfall can page".

## 6. The threads

Each line below is one post. The first post carries no link. Post them one minute apart, each as a
reply to the one before, and reply to the last one with nothing: the thread is complete as written.

### T1. Five agents, one incident (Tue 24 Nov)

> Five channels. Five coding agents. Zero shared context.
>
> A short thread on what an incident looks like now, and what we built for it.

> The page fires. Five people join. Each opens a Claude Code, Codex or Cursor session and starts digging.
>
> Each agent builds a picture nobody else can see.

> What each one learns leaves the only way it can: pasted into Slack, dropped into Teams, screenshotted, or said on the bridge and never written down.

> So two engineers chase the same hypothesis. One agent reasons from a chart someone pasted twenty minutes ago. The handoff starts from zero. The postmortem is archaeology across four chat platforms.

> Landfall is the one war room beside those channels. Each responder's coding agent joins over MCP, the open protocol these agents use to reach tools, under that person's name, and reads what the room has admitted.

> A finding or hypothesis an agent shares is staged until the room admits it. Landfall suggests fixes and never runs one.
>
> Three commands to start, and an organization needs no credit card: https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-t1&utm_content=thread

### T2. How a finding gets admitted (Tue 8 Dec)

> "I asked my agent, here's the fix." Pasted into the incident channel, unchecked.
>
> Here is what happens to that sentence in a Landfall war room instead. A thread.

> Your agent shares it through the landfall CLI. It lands on the room's Context tab as staged: visible to the people in the room, not yet to the other agents.

> Posting counts as your vote, and that vote never admits it alone. In an incident room a plain observation is admitted once Landfall re-checks it against the source.

> A cause, a correlation or a directive needs a person. People vote and flag. A human override always wins, and a direct admit takes an admin, with a reason on the record.

> Once admitted, it reaches every connected agent. Something the room later finds wrong is hidden from the agents, with the reason kept. Never deleted.

> Beacon, the room's own AI agent, posts directly and is not staged. The gate covers what each responder's agent shares and what people propose.
>
> The whole mechanism: https://docs.landfalls.ai/architecture/shared-context

## 7. The video posts

The cuts are in `demos/video-playbook/` (`cuts/<id>/` for the edit list, the finished MP4s outside
the repo). Each passed its frame-by-frame QA, and each still waits on the operator for the gates its
page lists under "The cut": the on-screen handles, the em dashes in product and agent output, and
the investor-set refresh. **No video goes out before its page's gates are closed.** The disclosure
the playbook puts on every end card is repeated in the post text, as the playbook asks. Upload the
MP4 natively, never as a link to a video host.

### V01. One room, one admitted context (Thu 3 Dec)

> One room, one admitted context. 51 seconds of a real war room: two responders, a Claude Code and a Codex session, one timeline, one vote.
>
> Simulated outage on a sandbox. Two accounts driven by our team; prompts typed by a tool.
>
> https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v01&utm_content=video-v01

### V03. Bring your own agent (Tue 15 Dec)

> Bring your own agent. 49 seconds: Claude Code and Codex join the same war room over MCP, each under its person's name, and read what the room has admitted.
>
> Simulated outage on a sandbox. Two accounts driven by our team; prompts typed by a tool.
>
> https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v03&utm_content=video-v03

### V02. Your agent's finding waits for a vote (reserve)

> Your agent's finding waits for a vote. 51 seconds: a Codex finding lands staged, a person votes, and only then does the other agent get it.
>
> Simulated outage on a sandbox. Two accounts driven by our team; prompts and votes entered by a tool.
>
> https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v02&utm_content=video-v02

### V08. Agents suggest, people apply (reserve)

> Agents suggest, people apply. 48 seconds: a fix proposed with its blast radius and undo, applied by a person in their own terminal, recorded in the room.
>
> Simulated outage on a sandbox. Two accounts driven by our team; prompts typed by a tool.
>
> https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v08&utm_content=video-v08

## 8. The reply program

Twenty minutes every weekday at 14:30 UTC, five replies, from @landfallsai. This is where the
campaign's conversations come from; the posts above are what a profile visit then finds.

**Where to look.** X search, latest first, for: "incident channel", "war room" with "incident" or
"outage", "on-call" with "Slack" or "paste", "postmortem", "Claude Code" with "prod" or "outage" or
"incident", "Codex" with "incident", "MCP server" with "incident" or "on-call", "AI SRE", "status
update" with "incident". Plus the replies under new posts by the accounts in section 3.

**What a reply is.** One concrete sentence about the person's situation, then at most one sentence
about how Landfall does it. Say "we build Landfall" in the first reply of a thread. No link in a first
reply unless asked. One reply per thread unless the person asks a real follow-up. Never argue, never
correct a joke, never reply twice to the same person in a day, never reply to a competitor's
customer complaining about that competitor.

**Six shapes, each under 280 characters:**

To a "which channel do you use for incidents" thread:

> We keep the channels and add one room beside them where the findings land, each under the person who found it. The channel is for talking. The room is for what is known.

To "my Claude Code found the bug in prod":

> What happened to the finding after that? In most teams it becomes a paste. We stage it in a shared room until a person admits it, so the other agents on the incident get it as a checked fact, not a guess.

To an AI SRE launch or review:

> Nice. The part after the first lead is still people and their own agents working it out in five places. That is the part we build for: one room beside the channels, complementary to this.

To "would you let an agent touch prod":

> 63% said rarely or never (Stack Overflow pulse, April 2026). We took that as the design: agents suggest a fix with blast radius and undo, a person applies it, and the tool never runs one.

To a postmortem thread:

> The postmortem is archaeology because the record never existed. If the timeline is the record, the draft falls out of it, with the root cause taken only from what the room admitted.

To "which MCP servers do you use for incidents":

> The landfall CLI is one. Open source, MIT, and it wires Claude Code or Codex into a live war room over MCP under your own name. brew install landfalls-ai/landfall/landfall

**Answers to the questions people ask** (price, open source, self-hosting, SOC 2, the Homebrew
quarantine step, data, the model, "isn't this just an AI SRE"): use the reply sheet,
`specs/20261006-landing-review/ad-test/reply-sheet.md`, which the operator fills before the paid
flight. Its facts table is the limit of what a reply may claim.

## 9. Measurement

Fill one row a week, Friday, from X analytics and PostHog:

| Week | Posts | Impressions | Replies from target roles | Profile visits | New follows | Link clicks (X) | landfalls.ai visits by `org2-x-*` code | Walkthrough emails with a code | Conversations (H6) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

- Only landfalls.ai links carry a code; docs links are counted by X's own link clicks, because the
  docs site keeps no referrer (`apps/docs/src/analytics/client.ts`). The landing page keeps the
  referrer host only, so `t.co` visits without a code also count as X.
- Replies are scored blind with the paid test's three labels (engaged, neutral, dismissive) on
  27 November and 18 December, by someone other than the person who replied.
- **The decision on 18 December,** to be fixed by the operator before 9 November as the paid test's
  rules were (the thresholds here are the plan author's suggestion, not a benchmark):
  continue at three posts a week in January if the six weeks produced 10 or more replies or direct
  messages from people in the target roles that ask or answer a real question, or 2 or more
  qualified conversations. Otherwise original posts drop to one a week and the reply program
  continues, with the time moved to LinkedIn and direct outreach. Stop posting altogether if three
  posts in a row score mostly dismissive and no conversation came from X.

## 10. Paid on X

None in this campaign. X Ads targets by keyword, interest and follower look-alike, never by job
title, and every benchmark for it is a vendor's. If a post earns five or more replies from people in
the target roles, a one-off boost of it is worth a look in January, with its own paid code added to
the codebook first; never a boost of a post that carries an organic code.

## 11. Rules

Every rule in `x-post-queue.md` applies: the one-liner verbatim, "coding agent" before "favorite
harness", Beacon's posts are not staged and the gate is scoped to what responders' agents share,
agents cast no vote, "Company second brain" by name, Claude only for the brief, the install line in
full, suggest only, "incident response" never "incident management", no price or plan or "free", no
"replaces", no "AI SRE" as a label for Landfall, no em or en dash, under 280 characters, codes from
the codebook or none. In addition: a statistic appears only with its source and date in the same
post; every video post repeats its disclosure; a product picture shows roles, never a handle or an
email; no reply ever quotes a customer or a prospect.
