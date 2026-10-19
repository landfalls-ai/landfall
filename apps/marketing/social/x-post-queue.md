# @landfallsai post queue

Prepared posts for https://x.com/landfallsai, written to speak the same language as
the marketing site (apps/marketing) and the docs site (apps/docs). Post top to
bottom, two or three per week; move a post to the "Posted" section at the bottom
when it goes out, with the date.

This file is also the voice source for paid ads. Every ad headline, body and image
caption follows the same rules, and the ad test kit
(`specs/20261006-landing-review/ad-test/`) checks its copy against them.

Voice rules (match the sites; rewritten 2026-10-06 after the landing review):

- The product is **Landfall**; a per-incident workspace is a **war room**.
- The canonical one-liner, verbatim (`apps/marketing/src/config.ts` `ONE_LINER`):
  "Incidents fragment across Slack, Teams, Zoom, DMs and every responder's own
  coding agent. Landfall is the one war room where the whole crew works from the
  same live context."
- Beacon is "Beacon, the room's AI agent" (never "diagnosis agent", never
  "investigator agent"). Landfall is complementary to an AI SRE; never describe
  Landfall as one. Write the AI SRE line as a condition ("If you run an AI SRE, it
  hands your responders a first lead"), because nothing in Landfall reads an AI
  SRE's output today.
- The gate, scoped to what ships. Say: a finding or hypothesis a responder's harness
  shares through the landfall CLI is **staged** until the room **admits** it. In an
  incident room a plain observation is admitted automatically once Landfall has
  re-checked it against the source; a cause, a correlation or a directive needs a
  person. The author's own vote never admits alone, and a human override always
  wins. Never write "every finding is vetted", "every finding lands, vetted" or
  anything that says or implies Beacon's findings wait for admission. They do not.
- People vote and flag; a harness logs findings, which are staged. Never write that
  agents vote: on a default install the CLI gives a harness no vote or flag verb.
- The memory feature is the **Company second brain** (short: "the second brain").
  After each resolved incident it learns from what the room admitted, never from a
  demo room, with no accept step. Every belief shows the evidence and reasoning
  behind it, and an admin can correct or retire one. Do not use the name Grandbo,
  "context lake", "the lake" or "GranDBO", never say memory waits for a person to
  accept it, and never say related incidents arrive in every harness's brief.
- The manager brief: name **Claude** only, until a live ChatGPT check is on record
  (`specs/042-manager-incident-companion/tasks.md` T064). Do not say "phone" until
  the Claude mobile check (T062) is on record.
- Harnesses by name: Claude Code and Codex, which have a live two-harness record.
  List Cursor, VS Code, Claude Desktop and Windsurf only when quoting what
  `landfall install` supports.
- Print the install line in full: `brew install landfalls-ai/landfall/landfall`.
  Only the CLI is open source (MIT); the war room is a hosted service. Never write
  "Landfall is open source".
- Suggest only: Landfall never runs a change. Agents suggest a fix with blast radius
  and undo; a person applies it in their own tools.
- "Incident response", never "incident management".
- Channels before agents. The responder's own tool is their "coding agent" on first
  mention (named where there is room: Claude Code, Codex, Cursor), and "favorite
  harness" is Landfall's own term for it, used after the plain one, never cold
  (2026-10-19, `specs/20261019-site-alignment/plan.md` D1). "AI agents" is the room
  crew. Never "AI-native", "agentic", "autonomous",
  "replaces", "specialists" or "runbook". Name Slack, Teams and Zoom only as where
  the incident scatters; Landfall does not bridge them in. Approved updates go out
  to Slack or Teams once an admin turns sending on, and a person approves each one.
- Never a price, a plan name, a discount, a trial, a "free tier" or the word "free"
  about the product.
- Nautical metaphor is seasoning, not the pitch. Lead with the problem.
- No em dashes and no en dashes. Short sentences. Every post under 280 characters
  (links count as 23 regardless of length).
- Links to landfalls.ai carry a campaign code from
  `specs/20261006-landing-review/ad-test/utm-codebook.md`, or none at all. Never
  invent a code that is not in the codebook.

Paid flight: hold this queue from 19 Oct to 8 Nov 2026, so nothing organic blurs
the paid read. The queue resumes on 9 Nov with the three org1 posts at the bottom.

From 9 Nov the schedule for this queue is `x-campaign.md` (six weeks: these posts
in a fixed order, seven new posts, two threads, the video posts and a daily reply
program), and `linkedin-campaign.md` is its LinkedIn counterpart, with the two
document PDFs in `creatives/`. Both follow the voice rules above, and
`specs/20261006-landing-review/ad-test/check-codes.mjs` checks them together with
this file (codes, dashes, and the 280-character limit on every X post).

Known blemish on the account: the Aug 13 post reads "AI didn't fix
incident-response fragmentation it multiplied it" (missing period before "it").
X doesn't allow edits on this account tier; it's low-reach, leave it rather than
delete-and-repost.

---

## Queue

### 0. What Landfall is (positioning reset, post first)

> Incidents fragment across Slack, Teams, Zoom, DMs and every responder's own coding agent. Landfall is the one war room where the whole crew works from the same live context.
>
> If you run an AI SRE, it hands responders a first lead. Landfall is where they work it out.

### 1. A hypothesis is not a fact (shared context)

> One responder's agent guesses the cause. The guess is pasted into chat, and the next agent reasons from it as fact.
>
> In a Landfall war room, a hypothesis your harness shares is staged. People vote. Other agents get it only once the room admits it.

### 2. Meet Beacon

> Meet Beacon, the AI agent in every Landfall war room.
>
> It reads the telemetry you connected and narrates what it finds, in the room, with the chart or log behind it. It suggests fixes and never runs one. Not your AI SRE: it keeps the room on one picture.

### 3. Suggest only

> Landfall never runs a change. Not after a yes, not ever.
>
> Agents suggest a fix with blast radius and undo. A human applies it in their own tools and records it in the room. Suggest only is a property of the product, not a prompt instruction.

### 4. Bring your own agent (CLI)

> Your favorite harness already investigates incidents. It just does it alone.
>
> brew install landfalls-ai/landfall/landfall wires Claude Code or Codex into the live war room over MCP, attributed to you. The CLI is open source (MIT).
>
> https://docs.landfalls.ai/getting-started

### 5. The Company second brain

Replaces the retired "Meet Grandbo" post (see Retired, below).

> Every incident teaches the next one.
>
> After each resolved incident, Landfall's Company second brain learns from what the room admitted. Every belief shows the findings and reasoning behind it, and an admin can correct or retire it.

### 6. Shipped: self-hosted observability

> Shipped: connect your own Prometheus, Loki and Grafana.
>
> Beacon and every responder's harness query them through one catalog. Grafana reaches the datasources you already have. An Alertmanager webhook opens the war room when a rule fires.
>
> https://docs.landfalls.ai

### 7. The brief, from Claude

> Point Claude at your Landfall org and ask what a manager actually asks: what's burning, what happened last month, have we seen this before.
>
> It changes no incident state, it is scoped to your org, and the brief comes with a paragraph you can forward as it is.

### 8. AWS with zero keys

> Connect AWS to Landfall with zero keys handed over.
>
> Your own AWS CLI creates a read-only role. Landfall assumes it at read time, so no long-lived key leaves your account. Delete the role and Landfall's access ends.
>
> https://docs.landfalls.ai/integrations/aws

### 9. The postmortem is already drafted

> The postmortem shouldn't be archaeology across four chat platforms.
>
> In Landfall the timeline is the record, and the Postmortem tab folds it into a draft, with the root cause taken from admitted findings only.

### 10. The name

> Landfall is the moment a storm hits the coast, and the moment a sailor first sights land after a long crossing.
>
> Impact and arrival. The whole product lives between those two beats.

### 11. Why now

> The coordination problem moved.
>
> An incident scatters across Slack, Teams, Zoom, DMs and every responder's favorite harness. If you run an AI SRE, it hands over a first lead. The human phase after it still runs on paste and screenshot.
>
> We built the room for that phase.

---

## After the paid flight: the org1 posts (9 to 20 Nov 2026)

One post per ad angle, each with that angle's paid image (the 1200x1200 PNGs in
`specs/20261006-landing-review/ad-test/creatives/`), on X from @landfallsai and on
LinkedIn from the Landfall Company Page, on the same day. No boosting. The codes
are `org1-x-{a|b|c}` and `org1-li-{a|b|c}` with `utm_medium=organic_social`, so
"poc1" always means paid and nothing here is counted in the paid read. The URLs
below are copied from the codebook; paste them as they are.

### org1-a. Channels scatter (Tue 10 Nov)

X (`org1-x-a`):

> A thread here, a huddle there, five DMs and the bridge. The finding that matters is in one of them.
>
> Keep your channels. Landfall is the one war room beside them, where the whole crew works from the same live context.
>
> https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org1-x-a&utm_content=a-img1

LinkedIn (`org1-li-a`):

> A Slack thread, a Teams card, five DMs and the bridge. The finding that matters is in one of them, and whoever joins late cannot scroll back.
>
> Keep your channels. Landfall is the one war room beside them. Responders, and the Claude Code or Codex sessions they run, post findings to one room, each attributed to a person. Managers read status there instead of asking for an update. Landfall suggests fixes and never runs one.
>
> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org1-li-a&utm_content=a-img1

### org1-b. Teammates' agents work in private (Thu 12 Nov)

X (`org1-x-b`):

> Every responder brings a Claude Code or Codex session to the outage. Nobody sees what the others already ruled out.
>
> In Landfall each one joins the same war room over MCP, attributed to its person, and reads what the room has admitted.
>
> https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org1-x-b&utm_content=b-img1

LinkedIn (`org1-li-b`):

> On one incident, every responder's Claude Code or Codex session builds context nobody else can see. A handoff starts from scratch, and findings travel as pastes.
>
> Install the open-source landfall CLI (MIT) with Homebrew, open the room link, and your own agent joins the war room over MCP, attributed to you. What it finds goes to the room instead of into a paste, and what the room has admitted comes back to it. You stay in your terminal. The war room itself is a hosted service.
>
> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org1-li-b&utm_content=b-img1

### org1-c. A pasted hypothesis reads as fact (Tue 17 Nov)

X (`org1-x-c`):

> "I asked my agent, here's the fix." Pasted into the incident channel, unchecked.
>
> In Landfall your agent's hypothesis is staged. It waits until people in the room admit it, and only then do the other agents get it.
>
> https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org1-x-c&utm_content=c-img1

LinkedIn (`org1-li-c`):

> "I asked my agent, here's the fix." Pasted into the incident channel, unchecked, and everyone on the incident, human or agent, takes it in at once.
>
> In Landfall a responder's agent stages a finding instead of broadcasting it. A cause or a correlation waits until a person in the room admits it, and the other agents only get it after that. A plain observation is admitted once Landfall re-checks it against the source. Agents suggest fixes; a person applies them outside Landfall.
>
> https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org1-li-c&utm_content=c-img1

---

## Retired

- 2026-10-06: "Meet Grandbo" ("Grandma plus Rambo plus DBO"). The feature is the
  Company second brain, it no longer keeps only what a person accepted, and the
  name joke was dropped on 2026-09-30. Replaced by post 5.

## Posted

- 2026-08-13: hero pitch ("Every responder now brings their own AI agent...")
- 2026-08-13: one-liner + GIF ("Landfall is AI-native incident response...")
