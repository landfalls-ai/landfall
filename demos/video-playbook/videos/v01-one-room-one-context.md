# One room, one admitted context

![A still from the finished cut](../data/posters/v01-one-room-one-context.jpg)

*Feature series · `v01-one-room-one-context` · 51.2 s · 105 words of voiceover · for The buyer: a VP Engineering or Head of Platform (deck s12). Incident commanders and on-call leads are the first viewers who will recognize the pain. This is the series flagship and trailer, and it states the category.*

**Remember:** Keep your channels and your favorite harness: Landfall gives each incident one war room, where your team's findings become shared context only once they are accepted.

**Hook (first 3 seconds):** When an incident hits, the truth scatters across Slack, Teams, Zoom, DMs and a private session in every responder's favorite harness.

## The differentiator

Consolidation, in the product's order (pitch/README.md 'Answer in the product's order'). First, each responder's own harness joins one attributed war room. The incident commander's Claude Code says in its own words that it joined, and the origin owner's Codex brief lists both agents under their people's names. Second, nothing your team finds enters the shared context until it is accepted. The same room's Context tab, the Ledger, shows the commander's agent's finding proposed at 09:54 and confirmed by the origin owner with a reason at 09:58, then 'Accepted into context' and 'Reached the agents' for both the commander's Claude Code and the origin owner's Codex. The Codex finding went the other way: the commander confirmed it. No finding is pasted between the agents. This bundles surviving differentiators 1 (the admission gate) and 2 (many harnesses in one attributed room). The neutral bridge appears only as one bundled line on the end card: approved updates can go out to Slack or Teams once an admin turns sending on.

**Versus AI SREs:** The video never names an AI SRE and never makes a comparison. It never claims detection, diagnosis or first-finding speed. The comparison belongs in sales follow-ups, not the public cadence: the strategy review's 'How to market it' marks it 'Sales-only' and lists 'AI SRE' among the words to remove from headlines, and the series note keeps v07 unlisted or rebuilds it without that phrase. For a sales follow-up, use the positioning line: AI SREs hand over the first direction, and Landfall is where many responders and every responder's own agent resolve the rest, together (Q001; strategy review 'Sales-only line'). A fair note if asked: incident.io, Rootly and PagerDuty also run incident channels and sell AI SREs. Landfall is complementary to all of them.

## Scenes

| # | Time | Purpose | On screen | Source | Voiceover | On-screen text |
|---|---|---|---|---|---|---|
| 1 | 0 to 9.4 s | hook | Slide p1-scatter-v01: one Illustration slide in Storm to Shore, in the review's v03 layout. The left column has the kicker, the headline, a paragraph and the 39% stat. On the right, a strip of four channel cards runs across the top: a Slack '#inc-checkout' thread (142 replies), a Zoom 'Bridge call' tile grid (9 on the call), a Teams card from a VP Engineering ('Any update? Customers are asking.') and a direct message reading 'my agent says scale the database?', with the guess in storm red. Below the strip is a 2x2 grid of private harness panes, each with an amber PRIVATE lock: Claude Code (incident commander), Codex (origin owner), Cursor (backend) and Windsurf (database). No pane carries a wrong answer. 'ILLUSTRATION' sits top-right. | new-slide, p1-scatter-v01, freeze. New art: slides_v01.py, built from demos/recording/cuts/cut4-core-concepts/slides4.py p1-shatter and p2-agents and rendered in the series' single Storm to Shore pass, on --deep-sea #001141 at 1920x1080. Left column (x 120 to 700): the kicker in Silkscreen, --watch #f1c21b; the headline in IBM Plex Sans 600 at about 88px, --paper, on two lines; the paragraph in Plex Sans at about 30px, --sky; the stat '39%' in Plex Sans 600 at about 72px, --watch, with its line in --sky and 'JetBrains, Aug 2026' in --haze. Right area (x 780 to 1830): 'ILLUSTRATION' in Silkscreen, --haze, right-aligned at x 1830 with its top at y 48, never at the bottom. The channel strip is one row at y 110 to 390. Slack card: two lines, 'is it the CDN again?' and 'who has the origin?'. Zoom card: a 3x2 tile grid of initials. Teams card as described. DM card from 'DK' with 'my agent says scale the database?' in --storm #da1e28. The harness grid sits at y 430 to 1000, on --open-water #001d6c panes. Each title bar has the harness name in --paper and the role in --haze, separated by a CSS gap with no middle dot, plus the PRIVATE lock in --watch. Pane text is IBM Plex Mono. Claude Code: '> which region failed first?' then 'eu-west-1, at 09:23.' Codex: '> why are the targets failing?' then 'v2.3.1 starts with a DB pool size of 0.' Cursor: '> did the CDN invalidation cause this?' then 'Checking the edge logs...' Windsurf: '> any connection errors?' then 'Reading the pool metrics...' People appear only as initials or roles, never 'Jhonny' or 'pickjonathan'. The '30 to 60' figure and 'Gemini CLI' must not appear. Voice starts 0.3 s in. | When an incident hits, the truth scatters across Slack, Teams, Zoom, DMs and a private session in every responder's favorite harness. | WHEN AN INCIDENT HITS / The truth scatters. / The conversation splits across Slack threads, a Teams chat, a Zoom bridge and DMs. Every responder's favorite harness adds a private session nobody else can see. / 39% of professional developers use Claude Code at work / JetBrains, Aug 2026 / Top-right label: ILLUSTRATION |
| 2 | 9.4 to 19.1 s | answer | The incident commander's Claude Code terminal, letterboxed full width. The typed join link is fully covered by an opaque chip reading LINK HIDDEN. 'Calling landfall...' runs for about 1.7 s. Then Claude answers: 'I joined the Landfall war room as "Claude Code" and it's now connected to this session.' The incident summary follows, then 'The only people in the room are you (jhonny) and me.' and 'Room updates will reach me through the session as they come in.' The joined line is boxed once it appears. | footage, claude, 09:44:21.5 to 09:44:31.2, crop claudejoin [0,185,2232,1167], letterboxed on #001141 (content 1920x1004, offset y 38), 1x. Plays straight through at 1x with no freeze. The answer lands between 09:44:23.0 and 09:44:23.5, and frames are pixel-identical from 09:44:23.5 to 09:44:34.0 (checked 2026-09-29). Chip: opaque #001141 at output [48,112,628,42] for the whole segment, with 'LINK HIDDEN' centred in Silkscreen 18px, --haze. It covers 'https://api-dev.landfalls.ai/j/L6XmCbEo' from the first character, so no host and no code show. Verified on output frames at 09:44:21.5, 22.3, 23.0 and 24.0. Box at output [20,238,1420,46] on the joined line, from 1.8 s into the scene. Label top-right at [1350,26,530,48], clear of the model-tip line, which ends at x 1145. The chapter tag top-left (about [24,32,470,61]) sits over the Claude Code model-tip line and clears the chip row. Event: edge.participant.joined 09:44:19 (Claude Code, jhonny). No browser pane, no speed tag. Voice starts 0.3 s in. | Landfall adds one war room beside your channels, and each favorite harness joins it over MCP, the standard agents use to call tools. | Chapter tag top-left (first 4.5 s): Your harness joins the room. Label top-right at [1350,26]: The incident commander's Claude Code. Chip over the link: LINK HIDDEN. Box on the 'I joined the Landfall war room' line. |
| 3 | 19.1 to 25.1 s | demo | The origin owner's Codex terminal, letterboxed full width and still. The top line reads 'Called landfall.join_war_room({"shareUrl":', then an opaque LINK HIDDEN chip over the whole link value, then '})'. Below: 'Joined the war room for Checkout 5xx through CloudFront E123ABC, eu-west-1 worst (workspace landfall) as "Codex"'. Then 'Called landfall.get_brief' with 'Participants: pickjonathan (active), jhonny (active), pickjonathan · Codex (active), jhonny · Claude Code (active)', the pinned web-edge.md scope, and 'Joined the incident room.' The Participants line is boxed. | footage, codex, 09:48:05.0 to 09:48:11.0, crop codexbrief [0,0,2232,1165], letterboxed on #001141 (content 1920x1002, offset y 39), 1x. Frames are pixel-identical from 09:48:05 to 09:48:11 (checked 2026-09-29), so there is no freeze. Chip: opaque #001141 at output [708,58,642,36] for the whole segment, with 'LINK HIDDEN' centred in Silkscreen 18px. It covers the whole shareUrl value, from its opening quote through the closing quote of '"https://api-dev.landfalls.ai/j/lPb-M522"', leaving 'shareUrl":' and '})' visible. Verified on an output frame; the output character pitch is 15.57 px. This crop drops the prompt line and the model footer with '~/demo/pickjonathan'. The usage-limit line is not in this span. Box at output [76,582,1800,46] on the get_brief Participants line. Callout label at [1200,494,515,50], in the empty space right of the 'No findings' line, pointing down at the box. The CLI text carries em dashes and the handle (release gates). Voice starts 0.2 s in. | Here, the origin owner's Codex joins beside the incident commander's Claude Code. | Chip over the link: LINK HIDDEN. Callout label at [1200,494], pointing down at the boxed Participants line: Each agent, under its person's name |
| 4 | 25.1 to 31.1 s | demo | The incident commander's browser on the same room's Context tab, the Ledger, read back later. The summary reads '2 in context · 0 waiting · 0 removed · changed 12h ago · times in UTC', with the pill '2 of 2 agents up to date' and '+ Propose' on the right and the filter chips below (All 2, In context 2, Waiting 0, Removed 0). Then the ledger: the INCIDENT DECLARED 09:43 divider, '11 min quiet', and two rows at 09:54, each with a green check. Row 1, 'eu-west-1 was the first region to fail on E123ABC, at 09:23Z...', carries the orange Claude Code icon, the origin owner's avatar in a green ring and 'accepted 09:58'. Row 2, 'Checkout origin crash loop confirmed from 09:23-09:31 UTC...', carries the blue Codex icon, the commander's avatar and 'accepted 10:01'. The stage dividers CONVERGING 10:02, MITIGATING 10:06 and LANDFALL 10:14 follow. Row 1 is highlighted. | footage, bj3, 22:08:30.5 to 22:08:36.5, crop ledger [340,80,1540,866] (new, scale 1.247), 1x. bj3 = ~/.landfall-demo/out/browser/jhonny-2026-09-29T22-02-22-607Z.mp4, start 22:02:22.634 UTC, so this span is seconds 367.866 to 373.866. Room 166 (take 2's room, resolved), read in the rebuilt Ledger (PRs #2302, #2303, #2305, #2307); chapter 'ledger 166: overview' at 22:08:28.7. The Context panel is pixel-static from 22:08:29.9 to 22:08:42.3 (10 fps diffs, at most 6 px of encoder noise in the crop), so there is no freeze. The crop starts at stream y 80, below the header row ('Landfall 166', 'resolved', the elapsed timer), keeps the tab bar with Context selected, and stops at x 1880, before the chat column (x 1886, which holds the Beacon memory proposal and the voice-consent rows). The summary's 'changed 12h ago' stays on screen: it is honest about the read-back and the foot discloses it. Tag [24,32,452,61] covers the Canvas, Context and Postmortem tab labels for its 4.5 s. Highlight [14,412,1880,64] on row 1 from 0.3 s. Callout [1212,362,668,44] in the empty band between '11 min quiet' and row 1 (brightest pixel 11 of 255), arrow down at the orange agent icon (output x 1604, y 443). Label [1440,22,450,50] in the empty right end of the tab bar (brightest pixel 20). Avatars show initials only ('PI', 'JH'). Row 2's title carries an en dash from the Codex agent's own text, not ours. Events: claim.admitted 09:58:02.204 (seq 43) and 10:01:58.801 (seq 45). Voice starts 0.3 s in. | Your team's findings wait, and become shared context only once they're accepted. | Chapter tag top-left (first 4.5 s): Findings wait to be accepted. Label top-right at [1440,22]: The incident commander's view. Callout at [1212,362], arrow down at row 1's agent icon: Posted by the incident commander's Claude Code |
| 5 | 31.1 to 35.9 s | demo | Row 1 open, cropped to its story, in the same view. Above it sit the SOURCES chips ('CloudWatch AWS/CloudFront 5xxErrorRate (web-edge connection)', 'log group /landfall/cloudfront/E123ABC') and the chips Finding, observation and 'level: corroborated'. The story reads '09:54 jhonny's Claude Code proposed it', '09:54 Posting it counts as jhonny's vote COUNTS', '09:58 pickjonathan confirmed it' with his reason in quotes, 'matches my side: 2 hosts failed at 09:23, 2 more at 09:29', '09:58 Accepted into context · 1 person confirmed it', and '10:01 Reached the agents: jhonny's Claude Code 10:01 · pickjonathan's Codex 10:02'. Below: 'In the shared context; every agent in the room receives it.' with 'Copy link' and 'Challenge...', row 2 collapsed ('accepted 10:01'), and the stage dividers. The confirm and its reason are boxed; the Accepted line is then softly highlighted. | footage, bj3, 22:08:48.0 to 22:08:52.8, crop story1 [348,1020,1510,849] (new, scale 1.2715), 1x. Seconds 385.366 to 390.166. Row 1 opens at 22:08:42.4 (chapter 'ledger 166: open row 1'), and the panel jumps to its story between 22:08:45.4 and 22:08:46.1; the scrollbar fades by 22:08:46.8. One 144 px encoder settle lands at 22:08:48.0, then the crop is pixel-static (at most 5 px) until row 2 opens at 22:08:56.1, so the span starts at 22:08:48.0 and needs no freeze. The crop stops at stream x 1858 (scrollbar from x 1872, chat from x 1886) and at the frame's bottom (y 1869); its top edge sits just under the brief's INFO log box, which shows at most as a faint line. Box [296,300,680,88] around the confirm line and the quote from 0.3 s. Callout [1000,338,378,48] right of the quote (brightest pixel 11 of 255), arrow left. Soft highlight [150,396,1740,46] on the Accepted line from 2.4 s. The 'Posting it counts as jhonny's vote' line is product UI between the proposer and the confirm; no 16:9 crop keeps both without it, and it is never boxed, captioned or narrated. No label: the view continues from scene 4. Events: claim.corroborated 09:58:02.099 (seq 43, pickjonathan, the same reason), claim.admitted 09:58:02.204 (trigger bar-met, 1 corroborator, human in the chain). Voice starts 0.3 s in. | The origin owner confirmed this one, with a reason. | Callout at [1000,338], pointing left at the boxed confirm and reason: The origin owner's reason |
| 6 | 35.9 to 42.2 s | proof | Row 2 open below row 1, cropped to its brief and story, in the same view. The brief's numbered lines: '1 Checkout origin crash loop confirmed from 09:23 to 09:31 (8 min): web-edge-origin-1 and -2 began failing at 09:23; web-edge-origin-3 and -4 joined at 09:29.', '2 All affected hosts run checkout v2.3.1 with DB_POOL_MAX=0, so the database pool size is 0.', '3 Startup cannot acquire a DB connection and exits code 1, causing repeated restarts.', '4 The remaining v2.3.0 hosts (-5 and -6) report pool usage 19/20 under elevated load.' Then the chips and the story: '09:54 pickjonathan's Codex proposed it', 'Posting it counts as pickjonathan's vote COUNTS', '10:01 jhonny confirmed it' with 'upstreams are the canary hosts; edge probes fine at 09:27', '10:01 Accepted into context · 1 person confirmed it', '10:01 Reached the agents: jhonny's Claude Code 10:01 · pickjonathan's Codex 10:02', and 'In the shared context; every agent in the room receives it.' The proposer line is boxed first, then the Reached the agents line. | footage, bj3, 22:09:00.5 to 22:09:06.8, crop story2 [348,850,1510,849] (new, scale 1.2715), 1x. Seconds 397.866 to 404.166. Row 2 opens at 22:08:56.1 (chapter 'ledger 166: open row 2') and the panel scrolls to it by 22:08:59.7. From 22:08:59.8 the panel is pixel-static to the end of the recording (22:09:29.4), apart from a scrollbar fade at 22:09:00.2 outside the crop (at most 6 px across the span), so there is no freeze. Row 1 stays open above, out of the crop. The brief's arrow between 09:23 and 09:31 is product UI, not a dash. Box [296,490,440,48] on the proposer line with callout [780,489,500,48] from 0.3 to 3.0 s. Box [296,740,880,50] on the Reached the agents line with callout [1200,740,413,48] from 2.8 s to the end. Both callout regions are empty (brightest pixel 11 of 255). No chapter tag: the brief's line 1 sits top-left. The commander's earlier contest of this finding (take 2, 09:56:39) is not on screen: the Ledger keeps one live vote per person, and his 10:01:58 confirm replaced it. Nothing in v01 mentions it. Events: claim.corroborated 10:01:58.674 (seq 45, jhonny, the same reason), claim.admitted 10:01:58.801. The take-2 pull panel recorded the same pulls (Claude Code last pull 10:01Z, Codex 10:02Z). Voice starts 0.3 s in. | Both findings were accepted and reached both agent sessions. No finding was pasted. | Callout at [780,489], pointing left at the boxed proposer line (0.3 to 3.0 s): Posted by the origin owner's Codex. Callout at [1200,740], pointing left at the boxed line (from 2.8 s): Reached both agent sessions |
| 7 | 42.2 to 51.2 s | cta | The series end card in Storm to Shore on a deep-sea ground (#001141). Top to bottom: the LANDFALL wordmark, the category line, the slogan, one smaller line about Slack or Teams, the CTA in foam, and the standard disclosure foot in haze. | card, end-v01, freeze. Build from the series' end-card html template (slots: wordmark, title, sub, channel line, CTA, foot). Render it with captions.mjs kind 'html' once that tool loads the Google Fonts link and awaits document.fonts.ready; the current 4-slot 'card' kind cannot hold this card. Wordmark in Press Start 2P (--font-pixel). Title in IBM Plex Sans 600, --paper #eef4ff. Sub in --foam #3ddbd9. Channel line in --sky #d0e2ff, smaller. CTA in --foam. Foot in IBM Plex Sans at about 22px, --haze #a6c8ff, no lower than y 960; at 46 words it may need two lines, so check it clears y 960. No middle dots. Hold 9.0 s (was 8.0: the foot gained the second-take line; scenes 4 to 6 gave up 1.0 s, so the runtime is unchanged). If a test viewer cannot finish the foot, lengthen the card to 10 s; do not shorten the foot. Voice starts 0.3 s in. | Keep your channels and your harness. Landfall is the shared context layer for live incidents. | LANDFALL / The shared context layer for live incidents. / One room, one admitted context. / Approved updates can go out to Slack or Teams once an admin turns sending on. / Create your organization at landfalls.ai / Foot: Recorded on app.landfalls.ai: a simulated outage on a sandbox. Two accounts driven by our team; prompts, clicks and commands entered by a tool. Narration synthesized. Both accounts ran on one Mac. Three scenes recorded in a second take on the same product, reading back the same room. |

## Transcript

> When an incident hits, the truth scatters across Slack, Teams, Zoom, DMs and a private session in every responder's favorite harness. Landfall adds one war room beside your channels, and each favorite harness joins it over MCP, the standard agents use to call tools. Here, the origin owner's Codex joins beside the incident commander's Claude Code. Your team's findings wait, and become shared context only once they're accepted. The origin owner confirmed this one, with a reason. Both findings were accepted and reached both agent sessions. No finding was pasted. Keep your channels and your harness. Landfall is the shared context layer for live incidents.

## What the demo shows

Scenes 2 and 3 are real footage from take 2 of room Landfall 166 on app.landfalls.ai, at 1x. The incident commander's Claude Code says in its own words that it joined the Landfall war room (answer by 09:44:23.5; join event 09:44:19). The origin owner's Codex joins the same room, and its brief lists both people and both agents, each agent under its person's name (09:48:05). Scenes 4 to 6 are the same room's Context tab, the Ledger, read back from the incident commander's account at 22:08 UTC the same day, after the tab was rebuilt (PRs #2302, #2303, #2305, #2307). All three play at 1x with no freeze. Scene 4: '2 in context · 0 waiting · 0 removed', '2 of 2 agents up to date', and two 09:54 rows whose vote trails end 'accepted 09:58' and 'accepted 10:01'. Scene 5: the first row's story: 'jhonny's Claude Code proposed it' at 09:54, 'pickjonathan confirmed it' at 09:58 with his reason 'matches my side: 2 hosts failed at 09:23, 2 more at 09:29', 'Accepted into context · 1 person confirmed it', and 'Reached the agents: jhonny's Claude Code 10:01 · pickjonathan's Codex 10:02'. Scene 6: the second row's story: 'pickjonathan's Codex proposed it', 'jhonny confirmed it' at 10:01 with 'upstreams are the canary hosts; edge probes fine at 09:27', accepted 10:01, and the same 'Reached the agents' line. No finding was pasted between the two agents. The opening slide is a labelled illustration. The story's 'Posting it counts as <person>'s vote' line is on screen in scenes 5 and 6 as product UI and is never boxed, captioned or narrated. Take 2's old Context tab footage (bj and bp, 09:54 to 10:02) is the retired UI and is not used.

## Call to action

Spoken close: 'Keep your channels and your harness. Landfall is the shared context layer for live incidents.' On the end card: 'Create your organization at landfalls.ai', the series CTA until the public demo room ships (Q103).

## Disclosure

End card foot, the series template plus two v01 extras: 'Recorded on app.landfalls.ai: a simulated outage on a sandbox. Two accounts driven by our team; prompts, clicks and commands entered by a tool. Narration synthesized. Both accounts ran on one Mac. Three scenes recorded in a second take on the same product, reading back the same room.' The one slide (p1-scatter-v01) carries an 'Illustration' label top-right. Both join links are hidden under LINK HIDDEN chips, so no host name contradicts the foot. The three scenes are 4 to 6, the Context tab: bj3, recorded 22:08 UTC on 29 Sep 2026 in the session that also recorded take 3, reading room 166 back in the rebuilt tab about 12 hours after take 2. Nothing in the video calls the room live, unscripted, a customer's or a real outage, nothing presents the two accounts as two people, and nothing presents the Context tab scenes as live: their story rows carry the real 09:54 to 10:02 times, and the Ledger's own 'changed 12h ago' stays on screen in scene 4.

## Must not say

- 'replaces' Slack, Teams or Zoom, 'instead of Slack', or 'one room instead of your channels'
- 'everything lands in one room', 'every finding lands', or anything implying Slack or Teams messages flow into the room (Slack inbound does not exist; planned Jan 2027)
- 'Approved updates go out to Slack and Teams', or anything implying one approval reaches every channel (today one approval posts to one selected channel; fan-out is owed, Q045)
- any Zoom or Meet integration, or that Landfall joins or transcribes the bridge
- 'records' or 'transcribes' anything (voice recording is off on production)
- 'AI SRE', 'AIOps', 'autonomous', 'agentic', 'AI-native', 'the best SRE tool', 'security product', or 'pager' as a description of Landfall
- 'every finding is staged', 'every agent's finding waits', or 'only accepted (or admitted) findings reach agents' without scoping, or anything saying Beacon's findings are staged or vetted (at the current code they skip the gate)
- 'already counts as your vote', 'your agent's post is your vote', or any box, caption or narration of the product's 'Posting it counts as <person>'s vote' line (on screen in scenes 5 and 6); nothing may suggest that a post, or its own person's vote, accepted a finding (each was accepted only after someone other than the poster confirmed it)
- 'thirty to sixty private agent sessions' or any other derived session count
- that Cursor, VS Code, Windsurf or Claude Desktop have joined a live room (only Claude Code and Codex have; 'other agents' is allowed), or 'Gemini CLI' anywhere
- a named harness giving the wrong answer on the slide (the wrong guess sits in a DM card)
- 'coding agent' for the responder's own tool (say favorite harness)
- 'Jhonny' or 'pickjonathan' in the narration or in any overlay, chip, label or callout we author (say 'the incident commander' and 'the origin owner')
- 'two responders', 'two people', 'two engineers', 'a colleague', or anything presenting the two accounts as two people (say 'two accounts')
- any readable join link, join code or the 'api-dev' host (the chips cover each whole URL)
- 'read it', 'used it', 'know it' or 'acted on it' for the 'Reached the agents' line or the '2 of 2 agents up to date' pill (say 'reached'; the line records delivery to each agent session, nothing more)
- 'nothing was pasted' (the join link was entered; say 'no finding was pasted')
- 'main context' anywhere in our copy (the product now says 'shared context'), and 'relevant' or 'not relevant' in narration (narrate 'confirmed', the Ledger's word)
- 'agents vote too' or 'a human override always wins' as something this footage shows (only people voted in take 2; v02 states the rule)
- that Landfall fixes, applies, executes, approves or rolls back anything
- 'live', 'unscripted', 'a real outage' or 'a customer's incident'
- anything presenting the Context tab scenes as live or as the moment of acceptance ('watch it land', 'a second later', 'it's accepted' spoken over the Ledger as news): they read room 166 back about 12 hours after take 2
- that the incident commander contested, challenged or voted against the Codex finding (the Ledger keeps one live vote per person and shows only his 10:01 confirm)
- the name of the field-story company
- that this room posted to Slack or Teams (this org had no channel connected)
- that memory writes itself or that the next incident started from it (not recorded)
- any saving claim from incident.io's figure
- 'Try it on your next incident', 'See one room', 'join the demo room', or any CTA implying a public demo room
- 'first' or 'only' without the deck's scoping
- em dashes, middle dots in our own copy, 'revolutionary', 'seamless', 'game-changing'

## Production notes

BUILD: demos/recording/cuts/v01-one-room/make_plan_v01.py, copied from cuts/cut4-core-concepts/make_plan4.py.
- Keep its streams, T0, at(), TAG_SECS 4.5 and 30 fps / CRF 16 output.
- Add stream bj3 = ~/.landfall-demo/out/browser/jhonny-2026-09-29T22-02-22-607Z.mp4, start_epoch_ms 1790719342634 (22:02:22.634 UTC; 2880x1870, 30 fps). Seconds into the file = UTC minus 22:02:22.634.
- Drop take 2's bj and bp streams from v01: their Context tab (09:54 to 10:02) is the retired UI.
- Remove the quad entirely: no quadfull layout, PANE_CROP, quadlabels.png, tagc or 4.3x badge.
- Every footage segment plays at 1x with no freeze, so no speed tag appears.

Crops, all overlay coordinates in output pixels:
- 'claudejoin' [0,185,2232,1167]
- 'codexbrief' [0,0,2232,1165]
- 'ledger' [340,80,1540,866], new, on bj3, scale 1.247
- 'story1' [348,1020,1510,849], new, on bj3, scale 1.2715
- 'story2' [348,850,1510,849], new, on bj3, scale 1.2715
The two terminal crops are not 16:9. Scale them to width 1920 and letterbox on #001141 (content heights 1004 and 1002, offsets y 38 and 39). The three bj3 crops are 16:9 within 0.1% and scale straight to 1920x1080. They stop at stream x 1880 (ledger) and 1858 (story1, story2), so the chat column (from x 1886) and the panel scrollbar (x 1872 to 1880) stay out.

SEGMENTS (pinned lengths; do not let fit() stretch or speed them):
1. still p1-scatter-v01, 9.4 s
2. claude 09:44:21.5-09:44:31.2 1x, claudejoin (9.7 s).
   - tag 'Your harness joins the room'
   - chip [48,112,628,42] LINK HIDDEN, whole segment
   - box [20,238,1420,46] from 1.8 s
   - label [1350,26,530,48] 'The incident commander's Claude Code'
3. codex 09:48:05.0-09:48:11.0 1x, codexbrief (6.0 s).
   - chip [708,58,642,36] LINK HIDDEN
   - box [76,582,1800,46]
   - callout [1200,494,515,50] 'Each agent, under its person's name'
4. bj3 22:08:30.5-22:08:36.5 1x, ledger (6.0 s).
   - tag 'Findings wait to be accepted' [24,32,452,61], first 4.5 s
   - label [1440,22,450,50] 'The incident commander's view'
   - highlight [14,412,1880,64] on row 1, from 0.3 s
   - callout [1212,362,668,44] 'Posted by the incident commander's Claude Code', arrow down at the orange agent icon (x 1604, y 443), from 0.3 s
5. bj3 22:08:48.0-22:08:52.8 1x, story1 (4.8 s).
   - box [296,300,680,88] around 'pickjonathan confirmed it' and its quoted reason, from 0.3 s
   - callout [1000,338,378,48] 'The origin owner's reason', arrow left
   - soft highlight [150,396,1740,46] on 'Accepted into context · 1 person confirmed it', from 2.4 s
6. bj3 22:09:00.5-22:09:06.8 1x, story2 (6.3 s).
   - box [296,490,440,48] on 'pickjonathan's Codex proposed it' and callout [780,489,500,48] 'Posted by the origin owner's Codex', 0.3 to 3.0 s
   - box [296,740,880,50] on 'Reached the agents: jhonny's Claude Code 10:01 · pickjonathan's Codex 10:02' and callout [1200,740,413,48] 'Reached both agent sessions', 2.8 s to the end
7. card end-v01, 9.0 s (was 8.0; the foot gained the second-take line)

Scene starts: 0, 9.4, 19.1, 25.1, 31.1, 35.9, 42.2. The video ends at 51.2 s, and product footage starts at 9.4 s.

Chips are opaque #001141 rectangles for the whole segment, not blurs. Each carries 'LINK HIDDEN' in Silkscreen 18px, --haze, centred. Scenes 4 to 6 need no chip or blur: no link is on screen, and claude3 (whose /j/ code would need a blur from 22:03:10 to 22:03:28) is not used.

LABEL SIZES: Silkscreen 20px for labels and callouts, 22px for chapter tags, 18px for the chips. Widths were measured in Chromium with the Silkscreen file (scratchpad v01r2/measure2.mjs; the new ones on 2026-09-30):
- 20px: 'The incident commander's Claude Code' 490 px, 'The incident commander's view' 393, 'Each agent, under its person's name' 475, 'Posted by the incident commander's Claude Code' 628, 'The origin owner's reason' 338, 'Posted by the origin owner's Codex' 460, 'Reached both agent sessions' 373
- 18px: 'LINK HIDDEN' 131
- 22px: 'Your harness joins the room' 418, 'Findings wait to be accepted' 404
The boxes above allow about 20 px of padding each side.

VOICE: Kokoro af_heart at VO_SPEED 1.0, one line per scene, starting 0.3 s in (0.2 s for scene 3). Lines 1 to 3 and 7 were synthesized and measured 2026-09-29 (scratchpad v01r2/N1-N3.wav, N7.wav). Lines 4 to 6 are new and were synthesized to files only on 2026-09-30, nothing played (scratchpad v01t3/c1.wav, c3.wav, c4.wav):
- 8.75 s
- 9.00 s
- 5.475 s
- 5.22 s (tail 0.48 s)
- 3.50 s (tail 1.00 s)
- 5.60 s (tail 0.40 s)
- 6.15 s (tail 2.55 s)
That is 43.7 s of speech for 105 words (2.40 words a second while speaking). Every tail is at least 0.3 s. If a re-synthesis runs long, lengthen the slide or the card. Never speed up the voice or the footage. Mix as cut4 (amix, loudnorm -16 LUFS, AAC 160k). The old N4-N6 files are retired.

STORM TO SHORE (series gate; v01 must not ship before this one pass is done for the whole series). Render the slide, the tag, callout, label and chip art, and the end-card template from apps/marketing/src/ds/tokens.css:
- ground --deep-sea #001141
- surfaces --open-water #001d6c
- headline --paper #eef4ff
- body --sky #d0e2ff
- muted --haze #a6c8ff
- accent --foam #3ddbd9
- pain and warning --watch #f1c21b
- error --storm #da1e28
- IBM Plex Sans for copy, IBM Plex Mono for terminal mocks, Silkscreen for kickers, chips, tags and the Illustration label, Press Start 2P for the wordmark only
Prerequisite: captions.mjs hard-codes the cut4 palette and system fonts, its card kind has four slots, and its html kind screenshots on waitUntil 'load'. Add a Storm to Shore theme and the Google Fonts link, and await document.fonts.ready before every screenshot. Without the wait, the fonts fall back silently, since none of the three is installed on this Mac. Add the end-card html template. Check one rendered tag for the right face before the full render.

VERIFIED (2026-09-29 for scenes 2 and 3, scratchpad v01r2; 2026-09-30 for scenes 4 to 6, scratchpad v01t3: s4_boxes, s5_boxes, s6_boxes, plus 10 fps pixel diffs over each crop):
- claude: 'Calling landfall...' until 09:44:23.0, then identical from 09:44:23.5 to 09:44:34.0. The chip hides the whole URL at 21.5, 22.3, 23.0 and 24.0.
- codex: identical from 09:48:05 to 09:48:11. The chip covers the quoted URL and leaves '})'.
- bj3 ledger: static from 22:08:29.9 to 22:08:42.3 (at most 6 px of encoder noise in the crop).
- bj3 story1: one 144 px encoder settle at 22:08:48.0, then static (at most 5 px) until row 2 opens at 22:08:56.1. The span starts at 22:08:48.0 for that reason.
- bj3 story2: static from 22:08:59.8 to the end of the file (22:09:29.4); the only change is a scrollbar fade at 22:09:00.2, outside the crop (at most 6 px).
- Every label and callout region is empty in its frame (brightest pixel at most 20 of 255).

Excluded everywhere:
- the quad and any canvas frame between 09:45 and 10:11
- the HEALTHY TARGET COUNT skeleton and the voice-consent rows
- the chat column in every browser crop, so no stale Beacon hint, no Beacon memory proposal and no 'Voice recording started, with consent' rows (bj3's chat starts at stream x 1886)
- bj3's header row ('Landfall 166', 'resolved', the elapsed timer), above stream y 80
- the usage-limit line and the ~/demo paths
- any readable link or the 'api-dev' host
- take 2's bj and bp Context tab footage (09:54 to 10:02: 'Main context', 'Waiting for a vote', '1 for · 0 against', 'Relevant / Not relevant', 'needs 1 corroboration, a human in the chain'), which is the retired UI
- every take-3 span (Landfall 167: bj3 before 22:08:28, bp3 and claude3): a different room with Claude Code only and a confirm with no reason, so it cannot carry this video's two-harness story
- the waiting-state author note ('Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.'), which shows only on a waiting item and is in no v01 span

ON SCREEN, NOT OURS: the story rows in scenes 5 and 6 include the product's 'Posting it counts as <person>'s vote' line with a COUNTS badge. It sits between the proposer and the confirm, so no 16:9 crop keeps both without it. It is never boxed, captioned or narrated; what the video points at is 'Accepted into context · 1 person confirmed it', two rows below. The earlier 'product fix owed' note (reword the author-vote line) is superseded: the rebuilt Ledger keeps posting as the author's vote by design (room trust fixes, #2279) and states the bar on the waiting item ('Accepted once 1 person other than <person> confirms'). If the operator wants the line off screen, that takes a product change or a different shot.

RELEASE GATES (all open):
(a) The Storm to Shore pass above.
(b) The operator's written OK for 'pickjonathan' in the product UI on screen, or a re-shoot with a role account after the Codex quota resets on 2026-10-28. It appears in scene 3 (the Participants line) and in scenes 5 and 6 (the Ledger story rows: 'pickjonathan confirmed it', 'pickjonathan's Codex', 'Posting it counts as pickjonathan's vote'). Scene 4 shows only the 'PI' avatar initials. The UI's 'jhonny' is on screen in scenes 2, 3, 5 and 6.
(c) The product em dashes in scene 3's Codex brief ('doing — room news', 'yet — this is', 'room — read within it'). Either fix the strings and re-shoot, or get the operator's acceptance in writing. The Ledger scenes carry no em dash; row 2's agent-written title ('09:23–09:31 UTC', scenes 4 and 5) has an en dash from the Codex agent's own text.
(d) Refresh the investor set before v01 circulates beside the deck:
   - s1: replace 'the one war room where every finding lands, vetted' with 'the one war room where every responder's findings land staged, and only admitted ones become the shared context'
   - s4: 'Every finding is staged', and its diagram's 'posts approved updates back to Slack and Teams'
   - s5: 'Findings from any source ... Beacon ... are staged'
   - s7 Limits: 'Live rooms so far: Claude Code and Codex'
   - Q043, Q046, Q048, Q049 and Q072 to match

## Risks

1. CONFLICT, resolved: when the product first appears. The earlier plan put footage at 18.3 s. I followed this video's must-fix instead. Scenes 1 and 2 are merged into one Illustration slide, p4-room is cut, and its line is spoken over the Claude join, which now plays 9.7 s at 1x with no freeze. Product appears at 9.4 s, and the runtime drops from 57.3 s to 51.2 s. 'A pasted guess reads as fact' moves to v02 (deck s2). v01 now uses the slide layout the review credits to v03, so v03 needs its own hook visual (series note: every video after v01 gets its own).

2. CONFLICT: label wording. One finding asks for 'The commander's Claude Code' and 'Posted by the commander's Claude Code'. Another asks for 'The incident commander's Claude Code' and 'Posted by the incident commander's Claude Code'. I used the full role everywhere, to match the narration. The scene 4 callout now fits at 20px (628 px in a 668 px box ending at x 1880).

3. REWORKED 2026-09-30: the Context tab changed. Scenes 4 to 6 used take 2's Context tab (the origin owner typing his reason, then the commander's screen showing 'entered the main context' a second later, then the 'Who has the current main context' panel). That is the retired UI, so all three now come from bj3's read-back of the same room in the rebuilt Ledger, at 22:08 UTC, about 12 hours later. The cost: the vote is no longer seen being cast. The story rows carry the real times (proposed 09:54, confirmed 09:58, accepted 09:58 and 10:01, reached 10:01 and 10:02), the narration is in the past tense ('confirmed', 'were accepted', 'reached') and never says 'a second later' or 'watch', and the foot adds the second-take line. The only live version of this beat is take 3 (Landfall 167, bp3 22:07:06 to 22:07:21: 'Needs your vote', the confirm, 'Accepted into context' and 'Reached the agents' landing live), but that room had Claude Code only and the confirm had no reason, so it would break both the two-harness claim and 'with a reason'. A live beat belongs in v02.

4. Chips now hide each whole URL, host included, under 'LINK HIDDEN'. Scene 3's chip covers the quoted value and leaves '})', verified at an output character pitch of 15.57 px. If either terminal crop changes, recompute both chips.

5. CONFLICT: disclosure wording. Gate (d) says 'prompts typed by a tool'. The clarity template says 'prompts, clicks and commands entered by a tool'. I kept the clarity template, because the Ledger read-back was clicked through by the recorder. 'Both accounts ran on one Mac.' follows as the first v01 extra, and 'Three scenes recorded in a second take on the same product, reading back the same room.' as the second (the requested 'One scene recorded in a second take on the same product', made plural and specific).

6. Footage ownership. As the trailer, v01 reuses beats other videos own:
   - the Claude join (v03, v04)
   - the Codex brief (v03)
   - the room 166 Ledger read-back (bj3 22:08:28 to 22:09:15), which v02 or v05 may also use after the same rework
   If strict single ownership is enforced, keep scene 5 (row 1's story) and swap scene 4 for a longer hold on it.

7. The spoken terms. Narration says 'shared context' and 'accepted', the rebuilt UI's words ('In the shared context', 'Accepted into context'). The old scene 5 callout 'Main context: the shared context' is gone, since the UI no longer says 'main context'. 'One admitted context' survives only as the deck s4 slogan on the card, and the title keeps it; the tag, the narration and every callout say 'accepted'.

8. CONFLICT: the brew line. Clarity wants it on v01; truth keeps it on v04 only. I followed truth, to keep the flagship card readable.

9. Beacon scope. Every gate line is scoped to 'your team's findings', and no Beacon finding is shown (the room 166 Ledger lists only the two agent findings). If the product fix ships, the oneLine may widen.

10. The handle on screen. Narration and every overlay we author use roles. The product UI shows 'pickjonathan' in scenes 3, 5 and 6 and 'jhonny' in scenes 2, 3, 5 and 6 (release gate b; CLAUDE.md, 2026-08-17 identity scrub). Role callouts point at UI lines that carry the handles, as the old scene 4 did; our copy never writes a handle.

11. Product em dashes remain on screen only in scene 3 (release gate c). The old scene 6 'Propose to main context' placeholder is gone with the retired UI.

12. The investor set contradicts this video in deck s1, s4, s5 and s7 and in Q043, Q046, Q048, Q049 and Q072 (release gate d).

13. 'each favorite harness joins it over MCP' is the deck's capability line (s4, Q017; README answer order 1). It does not claim that every harness has been recorded. Only Claude Code and Codex are shown joining. The slide's Cursor and Windsurf panes are private sessions, not joins. No named pane carries the wrong guess, which now sits in the DM card.

14. The end-card channel line reads 'can go out to Slack or Teams'. One approval posts to one selected channel today (comms.service.ts deliveryFor/selectAdapter), and fan-out is owed (Q045).

15. No freeze remains. Every bj3 span is static at 1x for its whole length, so the old scene 4 freeze and its tagging question are gone.

16. One live vote per person. Take 2's 09:56:39 contest of the Codex finding by the commander was replaced by his 10:01:58 confirm, so the Ledger shows only the confirm, with its real reason. Nothing in v01 mentions the contest (mustNotSay).

17. The end-card foot is now 46 words and the card holds 9.0 s (was 8.0), paid for by trimming scenes 4 to 6 from 18.1 s to 17.1 s, so the runtime stays 51.2 s. If test viewers cannot finish it, lengthen the card to 10 s (runtime 52.2 s) rather than cut the disclosure.

18. The author-vote line. 'Posting it counts as <person>'s vote' with its COUNTS badge is on screen in scenes 5 and 6 and cannot be cropped out without losing the proposer line. It is never boxed, captioned or narrated, and 'Accepted into context · 1 person confirmed it' sits two rows below. If the operator reads the badge as implying self-acceptance, this needs a product change or a different shot.

19. Scene 4's tag says 'Findings wait to be accepted' over a Ledger that now reads '0 waiting', because both findings were accepted hours earlier. The tag states the rule; the wait itself is shown in scene 5's times (proposed 09:54, accepted 09:58). If a reviewer reads it as a mismatch, move the tag to scene 5.

20. The manager connector. v01 has no connector or phone scene, so the redaction bug that breaks get_manager_brief and query_org_memory today does not touch it.

## Where each claim comes from

| Claim | Source |
|---|---|
| When an incident hits, the truth scatters across Slack, Teams, Zoom and DMs, and into a private session in every responder's favorite harness, in one line, channels first (scene 1) | pitch/text/2026-09-28-investor-deck.md s1, s2 (line 1 Channels, line 2 Investigations); pitch/text/2026-09-28-investor-qa.md Q005 ('The cover's sentence names the first two lines in one breath'); pitch/text/2026-09-27-strategy-review.md 'How to market it' message hierarchy; pitch/README.md 'Pain in the buyer's order, channels first'; memory/landfall-positioning.md (say favorite harness, never coding agent) |
| On-screen stat: 39% of professional developers use Claude Code at work (JetBrains, Aug 2026) (scene 1) | pitch/text/2026-09-28-investor-deck.md s3 ('39% of professional developers use Claude Code at work, up from 18% in January (JetBrains, Aug 2026)') |
| The slide's four private panes (Claude Code, Codex, Cursor, Windsurf) are harnesses the CLI installs into; none of them carries the wrong guess, which sits in a DM card; the slide is labelled Illustration | pitch/text/2026-09-28-investor-qa.md Q048 (the CLI installs into six harnesses), Q017; pitch/text/2026-09-28-investor-deck.md s7 ('six harnesses via one CLI') |
| Landfall adds one war room beside your channels, and each favorite harness joins it over MCP, the standard agents use to call tools (scene 2) | pitch/text/2026-09-28-investor-deck.md s4 ('one war room and one admitted context beside the channels people keep'; 'Each responder's favorite harness joins the war room over MCP'); pitch/README.md 'Answer in the product's order' item 1; pitch/text/2026-09-28-investor-qa.md Q001, Q017, Q019, Q057 |
| The incident commander's Claude Code joined the war room, in its own words (scene 2, recorded) | /Users/pickjonathan/.landfall-demo/take2/take2-events.txt edge.participant.joined 09:44:19 (edgeAgentLabel Claude Code, displayName jhonny); claude stream: 'Calling landfall...' at 09:44:21.5 to 09:44:23.0, then 'I joined the Landfall war room as "Claude Code"' by 09:44:23.5, frames pixel-identical from 09:44:23.5 to 09:44:34.0 (checked 2026-09-29, crop [0,185,2232,1167]) |
| Role names: the jhonny seat is the incident commander, the pickjonathan seat is the origin owner | take2-events.txt incident.opened 09:43:42 (declared by jhonny); chat.message 09:48:28 ('@pickjonathan you take the origin, I have the edge.') and chat.reaction on_it 09:48:37 by pickjonathan; pitch/text/2026-09-28-investor-qa.md Q017 (the incident commander works in the room), Q051 (captures with names changed to roles) |
| The origin owner's Codex joins beside the incident commander's Claude Code, each under its person's name (scene 3, recorded) | take2-events.txt edge.participant.joined 09:47:58 (edgeAgentLabel Codex, displayName pickjonathan); codex stream 09:48:05 get_brief 'Participants: pickjonathan (active), jhonny (active), pickjonathan · Codex (active), jhonny · Claude Code (active)', frames pixel-identical 09:48:05 to 09:48:11; pitch/text/2026-09-28-investor-qa.md Q049 (Claude Code and Codex CLI have joined a live room) |
| Your team's findings wait, and become shared context only once they're accepted. Scoped to the team because Beacon's own findings skip the gate at the current code (scene 4) | pitch/text/2026-09-28-investor-deck.md s4, s5; pitch/README.md 'Open decision recorded in the Outcome page'; pitch/text/2026-09-28-investor-materials-outcome.md 'One decision still open'; pitch/text/2026-09-28-investor-qa.md Q036, Q058 ('the shared context, the set of admitted findings'); ~/.landfall-demo/take3/FOOTAGE.md (the rebuilt tab states the bar on a waiting item: 'Waiting. Accepted once 1 person other than jhonny confirms', bj3 22:05:36 to 22:05:57); bj3 22:08:30.5 to 22:08:36.5, room 166 Ledger: '2 in context · 0 waiting · 0 removed', rows 09:54 ending 'accepted 09:58' and 'accepted 10:01' |
| The origin owner confirmed the commander's agent's finding, with a reason (scene 5, recorded in take 2, read back in the Ledger) | take2-events.txt claim.corroborated 09:58:02.099 (claimSeq 43, displayName pickjonathan, reason 'matches my side: 2 hosts failed at 09:23, 2 more at 09:29'); bj3 22:08:48.0 to 22:08:52.8, crop story1 [348,1020,1510,849]: '09:54 jhonny's Claude Code proposed it', '09:58 pickjonathan confirmed it' with the same quote, '09:58 Accepted into context · 1 person confirmed it' (pixel-static, checked 2026-09-30) |
| It was accepted into the shared context (scenes 4 and 5, shown, not narrated as news) | take2-events.txt claim.admitted 09:58:02.204 (claimSeq 43, trigger bar-met, requireHumanInChain true); bj3 22:08:30.5 row 1 'accepted 09:58'; bj3 22:08:48.0 story 'Accepted into context · 1 person confirmed it' and 'In the shared context; every agent in the room receives it.' |
| Both findings were accepted; the Codex one after the incident commander confirmed it (scene 6) | take2-events.txt claim.admitted 09:58:02.204 (seq 43) and 10:01:58.801 (seq 45, after claim.corroborated 10:01:58.674 by jhonny, reason 'upstreams are the canary hosts; edge probes fine at 09:27'); bj3 22:08:30.5 '2 in context · 0 waiting · 0 removed'; bj3 22:09:00.5 to 22:09:06.8 row 2 story: 'pickjonathan's Codex proposed it', '10:01 jhonny confirmed it', '10:01 Accepted into context · 1 person confirmed it' |
| Both findings reached both agent sessions, and no finding was pasted (scene 6; 'reached', never 'read' or 'used') | bj3 22:08:48.0 (row 1) and 22:09:00.5 (row 2): 'Reached the agents: jhonny's Claude Code 10:01 · pickjonathan's Codex 10:02' on both; the rebuilt roster's rule, 'A pull counts only when a member's agent session or edge companion receives the shared context' (FOOTAGE.md, bj3 22:07:36 to 22:07:48); take 2's pull panel recorded the same pulls (bj 10:02:09.6: Claude Code last pull 10:01Z, Codex 10:02Z); pitch/text/2026-09-28-investor-deck.md s6 ('two harnesses share one admitted finding, nothing pasted') |
| Spoken close and end card: Landfall is the shared context layer for live incidents; one room, one admitted context | pitch/README.md 'The lines everything else must follow' (Category); pitch/text/2026-09-28-investor-deck.md s1 (cover line), s4 (slide title); pitch/text/2026-09-28-investor-qa.md Q001 |
| End card: approved updates can go out to Slack or Teams once an admin turns sending on (one approval posts to one selected channel today) | apps/core-api/src/comms/comms.service.ts deliveryFor/selectAdapter (one adapter per message, DEFAULT_STATUS_CHANNEL '#incidents'); pitch/text/2026-09-28-investor-qa.md Q019, Q045 (fan-out to every configured channel is a pre-demo build); pitch/text/2026-09-28-investor-deck.md s7 ('Slack, Teams: outbound, off by default') |
| CTA: Create your organization at landfalls.ai (no public demo room yet) | pitch/text/2026-09-28-investor-qa.md Q103 (join links need an organization; the public demo room is a step-1 build) |
| Disclosure: simulated outage on a sandbox; two accounts driven by our team on one Mac; prompts, clicks and commands entered by a tool; narration synthesized; three scenes recorded in a second take on the same product, reading back the same room | pitch/text/2026-09-28-investor-deck.md s6 ('Both harnesses and both accounts were the founder's; two responders is the first pilot'); pitch/text/2026-09-28-investor-materials-outcome.md 'Two-harness run'; pitch/text/2026-09-28-investor-qa.md Q061; demos/recording/README.md 'The rules' and 'Driving the shots' (browser actions via /run); ~/.landfall-demo/take3/FOOTAGE.md 'Room 166 Ledger (resolved room from take 2, read in the new UI), bj3' and the bj3 meta chapters 'ledger 166: overview', 'open row 1', 'open row 2' (22:08:28.7 to 22:09:09.7) |

## The cut

Built 2026-09-30, 51.2 s, from the entry above by `demos/recording/build_video.py` (its EDL and slides are in `cuts/v01-one-room-one-context/`). An independent reviewer checked it frame by frame: passed.

Open items the reviewer left for the operator:

- Release gates (b) to (d) are still open and need the operator. (b) The product UI shows 'jhonny' (scenes 2, 3, 5, 6) and 'pickjonathan' (scenes 3, 5, 6). (c) Scene 3's Codex brief contains product em dashes. (d) The investor deck (s1, s4, s5, s7) and Q&A (Q043, Q046, Q048, Q049, Q072) contradict this video. The cut is technically correct, but it should not be published until these are cleared.
- The end card ends with about 2.94 s of silence (48.26 to 51.20 s). This is the planned 9.0 s hold that gives viewers time to read the disclosure foot; the entry lists a 2.55 s tail for this line and says never to shorten the card. It is not a gap inside the video.
- The overlay styling comes from the shared captions.mjs, so it does not follow the entry's Storm to Shore overlay spec to the letter. Tags, callouts, notes and chip text use IBM Plex Sans instead of Silkscreen. The top-right labels use the fixed 'note' position instead of the entry's exact coordinates. The colors are Storm to Shore, and every video built with that tool gets the same styling, so I left the shared tool alone.
- captions.mjs cannot draw a left-pointing arrow. The three callouts the entry wanted pointing left ('The origin owner's reason', 'Posted by the origin owner's Codex', 'Reached both agent sessions') have no arrow and sit about 24 px to the right of the box they label. Which box each one belongs to is still clear.
- The product line 'Posting it counts as <person>'s vote', with its COUNTS badge, is on screen in scenes 5 and 6. It is not boxed, captioned or narrated, as the entry requires (entry risk 18). The operator may still want a different shot.
- Scene 4's tag 'Findings wait to be accepted' sits over a Ledger that reads '0 waiting' (entry risk 19). The wait itself only shows through scene 5's times: proposed 09:54, accepted 09:58.

## Final check

| Evaluator | Aligned | Vs AI SREs | Efficient | Explanation | Marketing | Demo | Truthful | Pass |
|---|---|---|---|---|---|---|---|---|
| Marketing lead | 5 | 4 | 4 | 4 | 4 | 4 | yes | yes |
| Technical diligence | 5 | 4 | 5 | 4 | 4 | 4 | yes | yes |
