# LinkedIn campaign: 9 November to 18 December 2026

Six weeks on LinkedIn: twelve posts from the founder's own profile, two document posts (the PDFs
in `creatives/`), the Company Page's three pre-registered organic posts plus five more, a daily
comment program and a direct-message program. Written 2026-10-19 against the sites as deployed that
day, the voice rules in `x-post-queue.md`, the ad plan in `specs/20261019-site-alignment/plan.md`
section 4, and the platform research in section 2 below. The X counterpart is `x-campaign.md`.
`specs/20261006-landing-review/ad-test/check-codes.mjs` checks this file: every landfalls.ai link
is in the codebook and nothing carries an em or en dash.

## 1. Why LinkedIn, and not the others

- **The person who signs is here.** The VP Engineering, Head of Platform, Director of Engineering
  and SRE lead the video playbook writes for (`demos/video-playbook/research/roles.md`) read
  LinkedIn and do not read r/sre. Founder-led outreach is the one acquisition move with a case
  study behind it (plan section 4, rank 1), and LinkedIn is where it runs: the founder's network,
  the Israeli engineering community (DevOpsDays Tel Aviv, the DoiT "devops in israel" group) and
  the investors in `pitch/` all sit in the same feed.
- **Reddit is a test venue, not a campaign venue.** r/sre and r/devops remove promotion, and the paid
  test already reads Reddit qualitatively. Bluesky and Mastodon have no measured SRE audience
  (`x-campaign.md` section 2). Hacker News gets one Show HN after the public demo room exists, and
  nothing before (plan section 4, rank 4).
- **The format that reaches furthest on LinkedIn is one we can make honestly:** a document post,
  which is a PDF of plain slides. Landfall's story is a list of plain statements, and a limits page
  is a document by nature.

## 2. How LinkedIn works now, and the rules that follow

Checked 2026-10-19. LinkedIn publishes none of this; every figure is a third party's, and the sources
disagree on links, so each line says what it rests on.

- **Formats** (AuthoredUp's 2026 benchmark, 3 million personal-profile posts from March 2025 to
  February 2026, as reported by Expandi on 20 May 2026): documents 1.39x reach and 1.30x engagement
  against the average post; images 1.20x and 1.33x; text 1.07x and 0.78x; video 0.86x and 0.93x;
  articles 0.69x and 0.44x; reshares 0.29x and 0.22x. Personal profiles run about 2 to 3%
  engagement, Company Pages about 1 to 2%. https://expandi.io/blog/linkedin-algorithm/
  **Rules:** two documents and the rest text or a single image; the founder's profile is the
  primary voice; the Company Page posts its own copies natively and never reshares.
- **External links.** Expandi puts a link in the body at about 60% less reach (no source given);
  a Substack piece says the penalty is gone; LinkedIn says nothing. **Rule:** the link goes in the
  first comment, posted within a minute, with its campaign code. One exception as a look, not a
  decision: L6 carries its link in the body, and its impressions are compared with L4 and L8.
- **The first 90 minutes.** About 70% of a post's reach is decided in the first 60 to 90 minutes
  (vendor claim, unsourced). **Rule:** post only when the founder can answer comments for the next
  hour, and reply to each within 15 minutes.
- **Documents.** A PDF, up to 100 MB and 300 pages, every page the same size; 1080x1350 (4:5)
  shows largest on a phone; 5 to 12 pages perform best (contentin.io, 8 June 2026; trymypost; both
  vendors). https://contentin.io/blog/linkedin-post-specs/ **Rule:** both documents are 1080x1350
  and under 12 pages.
- **Reach is down** about 50% year on year across the platform (Just Connecting's 2025 report, 1.8
  million posts, via Expandi). **Rule:** expect small numbers and count conversations, not
  impressions.
- **Cadence.** Vendors recommend three to five posts a week. The founder has one hour a day for
  this at most. **Rule:** two founder posts a week, Monday and Wednesday, and never a post that
  exists to keep a schedule.
- **Timing.** The Israeli workweek is Sunday to Thursday and the American one Monday to Friday, so
  Monday to Wednesday reach both. Post at 08:30 Tel Aviv (06:30 UTC): Israel and Europe see it in
  the morning, and it is still fresh when New York wakes. Week 3's Wednesday post goes out at 16:00
  Tel Aviv instead, as a look at the American morning.
- **Hashtags.** None, or three at most. Vendors cap them at three; this campaign uses none.

## 3. Two voices, and the decision only the operator can take

1. **The founder's profile** is the campaign's primary voice. Every post below is written in the
   first person. This means posting under the founder's real name, which is a different exposure
   from the `jhonny@landfalls.ai` contact the sites publish and from the identity rule the public
   repositories follow. That is the operator's decision, and nothing in this file assumes it either
   way. If the answer is no, the Company Page runs the full calendar alone, with each post's "I"
   rewritten as "we", and the expected engagement rate roughly halves (section 2).
2. **The Landfall Company Page** posts the three pre-registered org1 posts (`x-post-queue.md`, the
   dates in the codebook), the two documents a week after the founder, the cleared videos, and the
   on-call release.

Before 9 November: the founder's headline reads "Building Landfall: one war room for live
incidents, beside the channels you keep", the About section opens with the one-liner verbatim, and
the Company Page's About is the one-liner plus the limits sentence ("Landfall suggests fixes and
never runs one."). The Page's website field carries no campaign code.

## 4. The calendar

L is a founder post from section 5, P a Company Page post from section 6, D a document from
`creatives/`, org1 a pre-registered post in `x-post-queue.md`. A video slot says what goes out
instead if that video's gates are still open (`demos/video-playbook/videos/<id>.md`, "The cut").

| Week | Date | Voice | Post | Asset | First comment |
| --- | --- | --- | --- | --- | --- |
| 1 | Mon 9 Nov | founder | L1 where the finding lived | none | codebook `org2-li-l1` |
| 1 | Tue 10 Nov | Page | org1-li-a | `a-img1-1200x1200.png` | link in body (pre-registered) |
| 1 | Wed 11 Nov | founder | L2 the problem on eight pages | D2 `five-agents-doc.pdf` | codebook `org2-li-l2` |
| 1 | Thu 12 Nov | Page | org1-li-b | `b-img1-1200x1200.png` | link in body (pre-registered) |
| 2 | Mon 16 Nov | founder | L3 the pasted guess | none | codebook `org2-li-l3` |
| 2 | Tue 17 Nov | Page | org1-li-c, or nothing if creative C is still held | `c-img1-1200x1200.png` | link in body (pre-registered) |
| 2 | Wed 18 Nov | founder | L4 two numbers | none | codebook `org2-li-l4` |
| 2 | Thu 19 Nov | Page | P1 the problem on eight pages | D2 | codebook `org2-li-pd2` |
| 3 | Mon 23 Nov | founder | L5 what Landfall does not do | D1 `limits-doc.pdf` | docs.landfalls.ai/limits |
| 3 | Wed 25 Nov, 16:00 Tel Aviv | founder | L6 will this touch production | none | link in body, codebook `org2-li-l6` |
| 4 | Mon 30 Nov | founder | L7 the video, or the image | `v01` cut, or `a-img1-1200x1200.png` | codebook `org2-li-l7v` or `org2-li-l7i` |
| 4 | Tue 1 Dec | Page | P2 what Landfall does not do | D1 | docs.landfalls.ai/limits |
| 4 | Wed 2 Dec | founder | L8 any update | none | codebook `org2-li-l8` |
| 4 | Thu 3 Dec | Page | P3 one room, one admitted context, if cleared | `v01` cut | codebook `org2-li-pv01` |
| 5 | Mon 7 Dec | founder | L9 three commands | `apps/docs/public/images/claude-code/mod-band.png` | docs.landfalls.ai/getting-started |
| 5 | Wed 9 Dec | founder | L10 the postmortem | none | codebook `org2-li-l10` |
| 5 | Thu 10 Dec | Page | P4 bring your own agent, if cleared | `v03` cut | codebook `org2-li-pv03` |
| 6 | Mon 14 Dec | founder | L11 next to your AI SRE | none | codebook `org2-li-l11` |
| 6 | Wed 16 Dec | founder | L12 the ask | none | codebook `org2-li-l12` |
| 6 | Thu 17 Dec | Page | P5 on-call shipped | none | docs.landfalls.ai/integrations/native-oncall |

No post from 21 December to 3 January. The next calendar starts Monday 4 January 2027.

## 5. The founder's posts

Each post: the first line is the hook and stands alone above "see more" (keep it under 140
characters); no link in the body except L6; the first comment is written here and posted within a
minute. An `OPERATOR:` line is a personal fact only the founder can state; fill it or delete it
before posting, never leave it in.

### L1. Where the finding lived (Mon 9 Nov)

> Where did the finding that ended your last incident live?
>
> Ask the room and you get five answers. A Slack thread. A Teams card. A Zoom bridge nobody wrote down. A DM. A screenshot.
>
> Now add the newest place: a private Claude Code or Codex session on every responder's laptop. Each one builds a picture nobody else can see, and what it learns leaves as a paste.
>
> Keep your channels. They are not the problem. The problem is that the incident's real state lives nowhere.
>
> Landfall is the one war room beside the channels you keep. People, their coding agents and Beacon, the room's AI agent, work from the same live timeline. A finding an agent shares is staged until the room admits it. Landfall suggests fixes and never runs one.
>
> OPERATOR: one sentence on where this started for you (the NOC and SOC shifts), or delete this line.
>
> If your incidents span more than one chat or bridge, tell me how you keep one picture today. I am collecting the answers.

First comment:

> What Landfall is, on one page: https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l1&utm_content=text

### L2. The problem on eight pages (Wed 11 Nov, document D2)

> Five channels. Five coding agents. Zero shared context.
>
> I put the problem we are building for on eight pages, because it is easier to see than to argue.
>
> The short version: the page fires, five people join, and each opens their own Claude Code, Codex or Cursor session. Each agent builds a picture nobody else can see, and what it learns leaves as a paste. Two engineers chase the same hypothesis. The handoff starts from zero.
>
> Landfall is the one war room beside the channels you keep. Each responder's coding agent joins over MCP, under that person's name, and a finding it shares is staged until the room admits it. Agents suggest. People apply.
>
> Swipe through and tell me which page is wrong. I would rather hear it now.

First comment:

> The room itself: https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l2&utm_content=doc-agents

### L3. The pasted guess (Mon 16 Nov)

> "I asked my agent, here's the fix."
>
> That sentence lands in an incident channel somewhere every hour now. It is pasted, unchecked, and everyone on the incident takes it in at once, humans and agents alike. The next agent reasons from it as if it were a fact.
>
> It is not a fact. It is one agent's hypothesis, built from whatever that one person had open.
>
> The bridge rule that works is "post your interpretation, not raw AI output". We made that the default for agents. In a Landfall war room, a finding or hypothesis your coding agent shares is staged. People vote and flag. Posting counts as your vote, and it never admits the item alone. A plain observation is admitted once Landfall re-checks it against the source; a cause or a correlation needs a person. The other agents get it only then. Something the room later finds wrong is hidden from them, with the reason kept.
>
> A guess is not a fact until the room says so.

First comment:

> How the gate works, in full: https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l3&utm_content=text

### L4. Two numbers (Wed 18 Nov)

> Two numbers from this year explain how we built Landfall.
>
> 39% of professional developers now use Claude Code at work, up from 18% in January (JetBrains Developer Ecosystem, August 2026). More responders arrive at every incident with their own agent, and each one investigates alone.
>
> 63% rarely or never let an agent run unsupervised (Stack Overflow pulse survey, April 2026). People want the agent's work, and they want to stay in command of it.
>
> So: every responder's coding agent joins one war room, under that person's name, and what it finds is staged until the room admits it. Beacon, the room's own AI agent, investigates in the open and names the source behind each finding. Agents suggest a fix with blast radius and undo. A person applies it in their own tools. Landfall never runs a change. Not after a yes, not ever.
>
> Trust is the top barrier to letting agents act. We did not design around that. We designed for it.

First comment:

> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l4&utm_content=text

### L5. What Landfall does not do (Mon 23 Nov, document D1)

> Here is what Landfall does not do.
>
> Ten pages, checked line by line against the product, because the fastest way to lose an SRE lead or a security reviewer is to let them find the limits themselves.
>
> Landfall never approves or runs a change. No Slack or Teams message enters the room; updates go out only once an admin turns sending on, and a person approves each one. It is not a phone pager. Beacon's posts are not staged; your coding agent's findings are. The CLI runs on macOS and Linux, and your code and secrets stay on your machine unless you share them. The manager connector is read only. There is no Zoom or Meet integration.
>
> The same page lives on the docs site, and when the product changes, the page changes in the same pull request.
>
> If one of these limits is the one that stops you, tell me which. That is the roadmap conversation I want.

First comment:

> The page: https://docs.landfalls.ai/limits

### L6. Will this touch production (Wed 25 Nov, 16:00 Tel Aviv, link in the body)

> "Will this thing touch production?"
>
> It is the first question from whoever signs for a new tool in the incident path, and it deserves a plain answer. No.
>
> Landfall has no executor and no approve button for one. When an agent in the room has a fix in mind, Beacon or a responder's own Claude Code or Codex session, it records a suggestion with what it would touch and how to undo it. A person applies it in their own tools and records in the room that they did. The one approval in the product is the comms gate: a person approves a drafted stakeholder update before it goes out.
>
> This is not a prompt instruction that a clever agent could talk its way around. It is the shape of the product. The old execute routes answer with a refusal.
>
> We built it this way because the industry's own ladder of trust starts here, and it speeds up as trust grows. Suggest only is the home turf, not the limitation.
>
> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l6&utm_content=text

First comment: none.

### L7. The video, or the image (Mon 30 Nov)

With v01 cleared (its page's gates closed), upload the MP4 natively:

> 51 seconds of a real war room.
>
> Two responders. One brings Claude Code, the other Codex. One timeline. One finding that waits for the room's vote before the other agent gets it.
>
> Simulated outage on a sandbox; two accounts driven by our team; prompts typed by a tool. Everything else is the product as it ships. Sound on for the narration, or read the text on screen.

First comment:

> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l7v&utm_content=video-v01

With v01 still held, post the angle A image instead (`a-img1-1200x1200.png`, approved for the paid
test):

> The response shatters.
>
> A Slack thread, a Teams card, five DMs and the bridge. The finding that matters is in one of them, and whoever joins late cannot scroll back.
>
> Keep your channels. Add one room where the findings land, each under the person who found it, with the chart or the log behind it. Managers read status there instead of asking for it. Landfall suggests fixes and never runs one.
>
> Real product in the picture. Simulated outage on a sandbox; two accounts driven by our team.

First comment:

> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l7i&utm_content=image-a

### L8. Any update (Wed 2 Dec)

> "Any update?"
>
> Every incident has a manager who needs status and an investigator who loses the thread each time they are asked for it. The picture the manager gets is stale by the time it is spoken.
>
> In a Landfall war room the status is the room itself. A manager reads the live timeline, the open decisions and who is doing what, without tapping anyone on the shoulder.
>
> Point Claude at your Landfall organization and ask what a manager actually asks: what is burning, has this happened before, what is waiting on whom. The connector is read only. It cannot approve, run or page anything, and the brief comes with a paragraph you can forward as it is.
>
> Claude is the assistant with a live check on record. Others get named once their own check is.

First comment:

> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l8&utm_content=text

### L9. Three commands (Mon 7 Dec)

> Your coding agent already investigates incidents. It just does it alone.
>
> Three commands change that:
>
> brew install landfalls-ai/landfall/landfall
> landfall login
> landfall install
>
> The last one detects Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop and Windsurf and wires each one into Landfall over MCP, the open protocol these agents use to reach tools. From then on a room link makes your agent a responder: it joins under your name, reads what the room has admitted, and what it shares is staged for the room. You stay in your terminal.
>
> The CLI is open source, MIT, on GitHub. The war room itself is a hosted service. Your code and secrets stay on your machine, and anything that names your working directory is held until you release it.
>
> Live rooms are on record with Claude Code and Codex together.

First comment:

> The quickstart: https://docs.landfalls.ai/getting-started

### L10. The postmortem (Wed 9 Dec)

> The postmortem should not be archaeology.
>
> Four chat platforms, a bridge recording nobody will watch, and a shared doc that starts empty two days later. Whoever writes it reconstructs what happened from pastes, and the root cause is whichever guess reached the thread last.
>
> In Landfall the timeline is the record. Every finding, chart, decision and handoff landed there once, in the order it happened, under the person or agent it came from. The Postmortem tab folds that record into a draft, with no model writing it, and the root cause comes only from findings the room admitted. A guess that was never admitted cannot become the official cause.
>
> After the room is resolved, the Company second brain reads the admitted findings and writes what it learned, with the evidence behind every belief. An admin can correct or retire any of it.
>
> The record outlives the laptops.

First comment:

> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l10&utm_content=text

### L11. Next to your AI SRE (Mon 14 Dec)

> If you run an AI SRE, keep it. We are not one.
>
> An AI SRE races to detect and to hand your responders a first lead. That is useful, and Landfall does not compete with it on detection, on the first finding or on remediation.
>
> What comes after the first lead is still people: several responders, several coding agents, several directions, working it out across Slack, Teams, a bridge and DMs. Nobody owns that phase. That is the phase we build for.
>
> Landfall is the one war room beside your channels where the crew works from the same live context. Your AI SRE's alert can open the room through PagerDuty, Opsgenie or a webhook. Beacon, the room's own agent, investigates in the open and names the source behind each finding. Nothing in Landfall runs a change.
>
> Complementary, by design. If you are evaluating an AI SRE this quarter, I would like to compare notes on what happens after its first finding.

First comment:

> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l11&utm_content=text

### L12. The ask (Wed 16 Dec)

> I am looking for three teams to build with.
>
> Landfall is pre-seed, a small early team, no paying customers yet, and I would rather say that plainly than pretend otherwise.
>
> What it is: the one war room beside your channels, where every responder and each one's own coding agent works from the same live context. A finding an agent shares is staged until the room admits it. It suggests fixes and never runs one.
>
> Who I want to talk to: a team on a 24/7 rotation whose incidents span more than one chat or bridge, where at least two responders already investigate with Claude Code, Codex or Cursor.
>
> What I am asking for: twenty minutes, your last incident, and honesty about where the picture broke. In return you get the product, my time on your setup, and a say in what gets built next.
>
> Write to me here, or to jhonny@landfalls.ai.

First comment:

> Or book the twenty minutes here: https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l12&utm_content=text

## 6. The Company Page's posts

The org1 posts are in `x-post-queue.md` and keep their body links. The five below are the Page's
own copies, posted natively, never as a reshare of the founder's post.

### P1. The problem on eight pages (Thu 19 Nov, document D2)

> Five channels. Five coding agents. Zero shared context. Eight pages on what an incident looks like now, and the one war room we built for it, beside the channels you keep.

First comment: `https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-pd2&utm_content=doc-agents`

### P2. What Landfall does not do (Tue 1 Dec, document D1)

> Where Landfall stops, on ten pages: it never runs a change, no Slack or Teams message enters the room, it is not a phone pager, Beacon's posts are not staged and your coding agent's findings are, and your code and secrets stay on your machine. Checked line by line against the product.

First comment: `https://docs.landfalls.ai/limits`

### P3. One room, one admitted context (Thu 3 Dec, v01, only if cleared)

> 51 seconds of a real war room: two responders, a Claude Code and a Codex session, one timeline, and a finding that waits for the room's vote. Simulated outage on a sandbox; two accounts driven by our team; prompts typed by a tool.

First comment: `https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-pv01&utm_content=video-v01`

### P4. Bring your own agent (Thu 10 Dec, v03, only if cleared)

> Claude Code and Codex join the same war room over MCP, each under its person's name, and read what the room has admitted. 49 seconds. Simulated outage on a sandbox; two accounts driven by our team; prompts typed by a tool.

First comment: `https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-pv03&utm_content=video-v03`

### P5. On-call shipped (Thu 17 Dec)

> Shipped: on-call schedules, escalation policies and routing rules inside Landfall. When an alert opens a war room, Landfall pages whoever is on call by Slack message and email. Not a phone pager: keep PagerDuty or Opsgenie if you have them, and their alerts open the room too.

First comment: `https://docs.landfalls.ai/integrations/native-oncall`

## 7. The documents

Both are in `apps/marketing/social/creatives/`, built from their HTML sources by
`tools/build-docs.mjs` (the build fails on an em or en dash, a font that did not load, a page that
overflows, or a network request). Upload the PDF with the post, give it the title below, and never
put a link on a page: LinkedIn renders pages as pictures.

- **D1, `limits-doc.pdf`, "What Landfall does and does not do"**, 10 pages: title; changes to your
  systems; what is staged; how a staged item is admitted; chat, voice and video; paging and on-call;
  your coding agent; managers, memory and telemetry; not an AI SRE; the end page with the install
  line. The text is the docs page `/limits`, shortened, and is re-checked whenever that page changes.
- **D2, `five-agents-doc.pdf`, "Five channels. Five coding agents. Zero shared context."**, 8
  pages: the hook; the page fires; what each one learns leaves as a paste; two engineers chase the
  same hypothesis; one war room beside the channels; a guess is not a fact until the room says so;
  agents suggest and people apply; the end page.

## 8. The comment program

Twenty minutes a day, Sunday to Thursday, before the day's own post when there is one (engaging
first is what every vendor recommends and it costs nothing). Five comments on posts by: SRE and
platform leaders in the founder's first and second degree; incident.io, Rootly, FireHydrant,
PagerDuty, Datadog, Grafana and Honeycomb's pages; Israeli engineering leaders and the two meetup
communities; anyone posting about Claude Code or Codex in production work.

A good comment adds one concrete thing from experience and names Landfall only when the post is
about the exact problem. Never "great post", never a link, never a pitch under a competitor's
announcement, never a comment on a customer's outage post. Reply to every comment on our own posts
within 15 minutes for the first hour.

## 9. The direct-message program

- **Warm:** anyone in a target role who commented on, reacted to, or viewed the profile after a post.
  Three to five a day, the same day:

  > Thanks for the comment on the [post]. I am building Landfall: one war room for an incident, beside the channels a team keeps, with every responder's own coding agent in it. You mentioned [their point]. Would you give me twenty minutes on how your last incident ran across channels and agents? No deck. I take notes. [two times]

- **Cold:** only through an introduction by a mutual connection, with one sentence on why this
  person. If the plan's LinkedIn Israel paid line is dropped after the Campaign Manager forecast
  (plan section 4), its $210 pays for one month of InMail credits instead; an InMail asks one
  question and makes no pitch.
- **In person:** DevOpsDays Tel Aviv and the DoiT "devops in israel" group, as the plan says. A
  conversation there is logged like any other.
- Every conversation is logged by hand against the H6 rubric with the code or the post it came
  from, in the founder's conversation log.

## 10. Measurement

Fill one row a week, Friday, from LinkedIn analytics (profile and Page) and PostHog:

| Week | Posts | Impressions (founder / Page) | Comments from target roles | Profile views | Connection requests from target roles | Document views | landfalls.ai visits by `org2-li-*` code | Walkthrough emails with a code | DMs sent / answered | Conversations (H6) | Meetings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

- Only landfalls.ai links carry a code; docs links are counted by LinkedIn's own click count,
  because the docs site keeps no referrer. The landing page keeps the referrer host, so visits from
  `linkedin.com` and `lnkd.in` without a code count as LinkedIn.
- **The decision on 18 December,** to be fixed by the operator before 9 November (the thresholds
  are the plan author's suggestion): keep two founder posts a week in January if the six weeks
  produced 3 or more qualified conversations or 2 or more meetings with the person who signs.
  Otherwise one founder post a week, and the hour a day goes to direct messages and the two
  meetups. Drop the Company Page's own posts (keep the documents and videos) if its posts average
  under a fifth of the founder's impressions.

## 11. Paid on LinkedIn

Only what the plan already says: the Israel line runs if the Campaign Manager forecast shows a
few thousand matching members, and otherwise its budget goes to direct messages and the meetups.
No founder post is boosted; a boost is an ad from the Page with the Page's reach, and its reads
would mix with the pre-registered paid codes.

## 12. Rules

Every rule in `x-post-queue.md` applies here too: the one-liner verbatim, "coding agent" before
"favorite harness", the gate scoped to what responders' agents share and never to Beacon's posts,
agents cast no vote, "Company second brain" by name, Claude only for the brief, the install line in
full, suggest only, "incident response" never "incident management", no price or plan or "free",
no "replaces", no "AI SRE" as a label for Landfall, no em or en dash, codes from the codebook or
none. In addition: no engagement pods and no "agree?" endings; nobody is tagged who did not take
part; no customer or prospect is named or quoted; a statistic appears only with its source and date
in the same post; every video post repeats its disclosure; every `OPERATOR:` line is filled or
deleted before posting; Hebrew versions, if the founder wants them for the Israeli audience, are the
founder's own words and keep every rule above.
