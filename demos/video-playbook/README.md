# Landfall video playbook

Short videos, one idea each, built on the investor set's positioning (`pitch/README.md`): Landfall is the shared
context layer for live incidents. Each video opens on a piece of incident fragmentation, shows how Landfall
consolidates it, and proves it with a real demo cut from the recorded production room (take 2 of Landfall 166,
`demos/recording/`). Everything here was drafted, reviewed on three lenses, revised, and re-scored by two
independent evaluators; the scores are on each video's page.

Produce a video from its page: the scenes table names the stream, UTC span, crop and speed of every shot, the
exact voiceover and on-screen text. The cut tooling is `demos/recording/` (README, Editing). The structured
entries in `data/` are what a cut script reads.

Every video is cut (2026-09-30): the edit list and slides of each are in `cuts/<id>/`, the slide kit in `kit/`,
and the finished files were delivered as MP4s with transcripts (not kept in the repo). Each page's "The cut"
section says whether it passed the frame-by-frame QA, whether it is held as a pre-release cut and why, and what
the operator still has to decide before publishing it. The same playbook as one page:
https://claude.ai/artifact/7nFS2Si42eKBJHVY2ERvZh (private to the owner until shared).

How it was made, and how to run it again (the five workflows, the scripts and their recorded outputs):
[PIPELINE.md](PIPELINE.md).

## Feature series: One room, one admitted context

Landfall is the shared context layer for live incidents. An incident splits first across channels (a Slack thread, a Teams chat, a Zoom bridge, a dozen DMs), then across a private session in every responder's favorite harness. Each video names one piece of that split. It opens with the value in one or two plain sentences, then shows a short real demo of Landfall pulling it into one war room with one admitted context. The room sits beside the channels people keep, and it picks up after the AI SRE's first direction. Every demo second comes from one recorded production room: take 2 of Landfall 166, 2026-09-29, a simulated checkout outage on the sandbox. Each end card carries a disclosure, and anything not recorded appears only on a slide labelled Illustration.

| Video | For | Length | Status |
|---|---|---|---|
| [One room, one admitted context](videos/v01-one-room-one-context.md) | The buyer: a VP Engineering or Head of Platform (deck s12). Incident commanders and on-cal | 51.2 s | passed both evaluators · cut, passed QA |
| [Your agent's finding waits for a vote](videos/v02-admission-gate.md) | Incident commanders, SRE and platform leads, and NOC shift leads. They are the people who | 50.7 s | passed both evaluators · cut, passed QA |
| [Bring your own harness](videos/v03-every-harness-one-room.md) | On-call engineers and service owners who already work in Claude Code, Codex or Cursor, and | 49 s | passed both evaluators · cut, passed QA |
| [Room news in Claude Code and Codex](videos/v04-in-sync-never-interrupted.md) | Responders who work in a terminal with Claude Code or Codex. Also the security reviewer wh | 42.9 s | passed both evaluators · pre-release cut (held) |
| [A root cause the room admitted](videos/v05-postmortem-from-admitted.md) | Engineering managers and reliability leads who own postmortems and review them with leader | 44 s | final round's fixes applied · pre-release cut (held) |
| [Memory a person kept](videos/v06-memory-a-person-kept.md) | Engineering leaders and reliability leads who want what one incident taught to carry into | 40.5 s | passed both evaluators · cut, passed QA |
| [After the first direction](videos/v07-after-the-first-direction.md) | A VP Engineering or Head of Platform who already runs, or is evaluating, an AI SRE and ask | 46.9 s | passed both evaluators · cut, passed QA |
| [Agents suggest, people apply](videos/v08-suggest-only-fix.md) | Platform and security leads, and anyone who has to answer 'will this thing touch productio | 48 s | passed both evaluators · cut, passed QA |
| [Claude Code and Codex, on one wall](videos/v09-live-canvas-on-request.md) | Incident commanders and the NOC shift who work in the room (deck s19, Appendix C 'Who open | 40.2 s | final round's fixes applied · pre-release cut (held) |
| [Status without the ping](videos/v10-status-without-the-ping.md) | Engineering managers and stakeholders who need status, and the incident commanders who fie | 38 s | final round's fixes applied · cut, passed QA |

**Release order.** Release v01 first, then one or two a week in id order. v02 and v03 come next: the gate and the multi-harness room are the two differentiators the footage proves hardest. v04 follows as how the harness stays current. v05 and v06 show the same gate applied to the record and to memory. v07 is the positioning video for buyers who already run an AI SRE; it lands after viewers have seen two vendors' agents reconciled. v08 and v09 answer buyer questions: who applies the fix, and what do I look at. v10 goes last, because status is table stakes on its own and leans on an Illustration. Gates before release: (a) Before v01, re-render p2 without the '30 to 60' stat (use JetBrains 39%, s3) and p4 with 'only admitted findings become the shared context'. (b) Make v07's AI SRE slide. (c) Re-skin every slide and card to the Storm to Shore tokens: deep-sea navy ground, signal blue and foam accents, IBM Plex Sans and Mono, Silkscreen for small labels. The cut4 slides use a near-black and green look. (d) Put one disclosure line on all ten end cards: 'Simulated outage on a sandbox. Two accounts driven by our team; prompts typed by a tool.' Add 'Illustration' on p5-next, the phone slide and v07's diagram. (e) Blur both /j/ join codes, crop the '~/demo' path lines, and keep the stuck healthy-targets card, Codex's usage-limit and rate-limit lines, and the 'Voice recording started' rows out of frame. (f) Explain MCP the first time it is named in each video ('the standard agents use to call tools'). Keep the chapter tag top-left for 4.5 s and the speed tag top-right, with nothing at the bottom of the frame. (g) If the Context-tab relabel to Corroborate and Shared context ships before v02, re-shoot v02 and v01's gate beat so the screen matches the narration. Update 2026-09-30: the Context tab shipped as a ledger (oldest first, a vote trail per item, 'Needs your vote', 'N of M agents up to date'; PRs #2302 to #2307). Every entry was re-checked against it on app.landfalls.ai and its gate and ledger beats re-cut from take 3 (room 167) and the room 166 ledger walk. Four cuts are held as pre-release; the reason for each is on its page. The finished cuts carry the Storm to Shore slides and cards, the disclosure on every end card and the masks; what each cut still needs from the operator before publishing is listed on its page, under The cut.

**Considered and dropped:**

- Voice in the room as its own video. It sits on the channel plane, where Landfall ships least, and a voice video reads as 'replace your Zoom bridge', which is forbidden. Recording and transcription are off on production, so a spoken decision reaches the record only when someone types it (Q020). The recorded clip's room also shows the open 'Voice recording started, with consent' rows that wrongly claim recording (FIXES.md), and the voices are synthesized. The 26 s clip stays available for a longer tour, cropped to the room bar.
- The neutral bridge of Slack, Teams and Zoom as a standalone video. No inbound channel exists (Slack inbound is planned for Jan 2027; there is no Zoom or Meet integration), so it survives only bundled with the gate and the harness room (strategy review, Key differentiators row 3). It stays as one line in v01 and in v10.
- 'Any trigger opens the room.' Not recorded: Jhonny declared the incident by hand, and coda shots 48 and 49, which fire a trigger, were not run. Opening a room from an alert is also table stakes next to the pager and incident platforms. It would need a new recording.
- The manager asking Claude on a phone as its own video. The connector has never been recorded, so it appears only as the labelled Illustration inside v10.
- The next incident citing memory. Not recorded; it appears only as the p5-next Illustration inside v06, and the recorded entry reads 'Not cited by any later investigation yet'.
- The MCP App canvas inside Claude or VS Code. It has never been checked in a live host (the operator still owes that check), so there is nothing honest to show.
- Passive capture by Edge, the macOS app. It is not in the footage, and the app is macOS-only and unsigned.
- Shared wall arrangement, chart brushing and steering Beacon as separate videos. They are real and recorded but minor, so they are folded into v09.
- Chat features (mentions, replies, reactions, the 'ruled out' dead end). Table stakes on their own.
- Beacon as an investigator ('Beacon found the root cause'). The positioning forbids leading with investigation quality, Beacon's findings skip the gate at the current code (an open decision), and Beacon raised no hypothesis in take 2.
- The 28 Sep production two-harness run in room #160. No video of it exists, and both accounts were the founder's, so it stays a written proof point in the investor set.
- Cost-of-coordination or MTTR savings claims. The report is not built, and incident.io's 8 people-hours is total people-hours per major incident, not a saving (Q009).
- Reusing cut4's narration or slides as they are. They state the forbidden 'thirty to sixty private agent sessions', say every agent's finding lands in the shared context (which contradicts the gate), call the postmortem self-writing, name 'the edge connector' (which collides with Edge, the macOS app), and claim alert triggers the take did not show.

## What's in it for me: Your seat in the incident

An incident breaks into a different piece for every seat. The investigator loses the thread to pastes and status pings. The VP forwards whatever guess reached the thread last. The operations manager chases five surfaces. The company is left with no record of who changed what. Each video speaks from one seat and shows what changes for that person when every responder, and each responder's own agent, works in one shared context beside the channels they already use. Where a team has an AI SRE, it still hands over the first direction. Landfall is where the people and their agents work out the rest together. Landfall only suggests fixes, and a person applies them.

| Video | For | Length | Status |
|---|---|---|---|
| [Stay in the logs](videos/w01-investigator-stay-in-the-logs.md) | The investigator: the on-call engineer, SRE or service owner who works the incident from t | 45 s | final round's fixes applied · cut, passed QA |
| [Ask the room, not an engineer](videos/w02-vp-rnd-forward-what-was-checked.md) | VP R&D or VP Engineering, Head of Platform (the seat that signs, deck s12, Q097), director | 41 s | passed both evaluators · pre-release cut (held) |
| [One room for the findings](videos/w03-ops-manager-run-one-room.md) | The operations manager: the NOC manager or shift lead who runs the coordination and is oft | 45 s | final round's fixes applied · cut, passed QA |
| [The record outlives the laptops](videos/w04-company-the-record-stays.md) | The company, seen through the person who signs for Landfall and answers for an outage afte | 44.1 s | passed both evaluators · cut, passed QA |
| [One incident, every seat](videos/w06-one-incident-every-seat.md) | Series overview, not a seat video. It is out of the WIIFM set, because each seat gets only | 59 s | final round's fixes applied · cut, passed QA |
| [The morning after](videos/w07-the-morning-after.md) | The leader who was not in the room: the VP R&D or VP Engineering (the seat that signs, s12 | 44.8 s | final round's fixes applied · cut, passed QA |

**Release order.** 1) w01 investigator, 2) w03 operations manager, 3) w04 company. All three are cut from take 2 now. Only w01 stands a still in for the connector: phone-w01, labelled Illustration. This order starts with the daily user and the champion, then the business view. 4) w07 the morning after. Record R1 against Landfall 166 now; it needs no Codex quota. It is the first real connector footage, and its voice check tells us whether Claude's voice mode calls the connector before the bigger R2 take. 5) w02 VP R&D, the series' one VP video. It comes from R2: a fresh take with asks A, B, D and C (during shot 27, at P1, and two at P2), which waits for the Codex quota to reset on 2026-10-28 or runs with a second Claude Code seat. w02 never ships on an illustration, because its proof is the real read. 6) w06 one incident, every seat, last, as the series capstone. It is cut from take 2 now and reuses the other videos' spans, with the VP seat as the labelled phone illustration; a re-cut from R2 is optional and is described in w06's own entry. w05, the status loop, is retired and has no place in this order: it duplicated w02's seat, and nothing from it is recorded, cut or published. Update 2026-09-30: the Context tab shipped as a ledger (oldest first, a vote trail per item, 'Needs your vote', 'N of M agents up to date'; PRs #2302 to #2307). Every entry was re-checked against it on app.landfalls.ai and its gate and ledger beats re-cut from take 3 (room 167) and the room 166 ledger walk. Four cuts are held as pre-release; the reason for each is on its page.

**Considered and dropped:**

- 'Status without the ping' (w05) as its own video. It is retired: it duplicated w02's seat, and w02 is the series' one VP video. Nothing from it is recorded, cut or published, its pauses P1a and P3 are not added to R2, and it carries nothing into w02. Its entry stays in the data only as the record of the plan, and the index does not list it.
- 'Short fix, long fix, and who did it' as its own video. Short-term and long-term remediation exist only as Beacon's two lanes when Beacon suggested a fix grounded in evidence it read. Take 2 had none, the connector drops blast radius and undo, and a responder's suggestion is never a pending decision. It survives only as w02's scene 6 (Landfall's own agent's short fix and long fix, and who is engaged now), with w02's one-lane and no-lane fallbacks.
- The investigator ideas 'Keep your harness' and 'Checked once, for everyone' as standalone videos. They are one-differentiator videos and belong to the parallel feature series; their strongest spans are reused inside w01 and w06.
- The VP idea 'Let them bring their agents' and the VP and company idea 'Who fixed it?' as separate videos. The first is folded into w02 and w06, the second into w04 and w07.
- The ops idea 'Status without the tap on the shoulder'. Status is covered by w02, the series' one VP video, and its on-call handoff beat needs a real PagerDuty schedule and default escalation policy that were never recorded.
- The company idea 'Your agents help. Your people decide.'. The gate beats live in w02 and w03, which keeps w04 on the record.
- The hash-chained audit log and its CSV export as a company beat. It is verified in code only, not in the deck or the Q&A, and it needs a new admin recording full of email addresses to blur. Revisit once the deck carries it.
- Pricing, free guests, 'an agent is never a paid seat' and the cost-of-coordination report. No pricing page is published, the fee bands are still the founder's to set, and the report is planned with no results.
- acknowledge_incident ('Tell the room I've seen it'). It needs the opt-in scope ticked at consent, works only for a member, and has no room renderer in libs/warroom-ui.
- Chart and signal reads over the connector, and the MCP Apps canvas render. Signal reads work only on a connection pinned to one incident, which refuses memory reads, and the render is unverified in a live host. It is tried only as the optional host check in w07.
- ETA and next-update questions. Neither field exists.
- ChatGPT as a host. Its aliases are off in production and it has never read a brief live.
- An alert-opened room in the ops video. The coda (shot 48) did not run, and take 2 was declared by hand.
- A delivered Slack or Teams update. Take 2's send was simulated, and real sending is off per organization by default.
- The room's own voice conversation. People talk and the speaker lights up, but it was left out so a short series keeps the manager's voice (the host app) and the room's voice clearly apart. It makes no recording or transcription claim.
- Memory reused in a later incident. It was not recorded, and p5-next is an illustration, so w04, w06 and w07 stop at 'a person accepted it'.
- The original phone slide as it stands. 'Mitigating for 21 minutes' reads the room's stage, which the connector does not read, and 'One decision is open: keep the v2.3.1 rollout paused...' cannot come from list_open_decisions. It is replaced by phone-v2 (still labelled as an illustration) until R1 and R2 exist.
- Slide p2-agents as it stands, because it prints the derived 'thirty to sixty private sessions', and the cut3 and cut4 tag 'The postmortem writes itself'.
- Numbers for status interrupts, time saved, MTTR or fewer people; the internal cost model's 23-minute refocus, $61k and $150k figures; 161 rooms; and take 2's 31 minutes presented as a time to resolve.
- Handles in the voiceover. Jhonny and pickjonathan stay visible on screen where the footage shows them, but the narration uses roles ('a second engineer') so each video speaks from the viewer's seat and does not lean on the operator's personal handle. The operator decides whether the on-screen handles stay.

## Research

- [What each role gets](research/roles.md): the investigator, the VP R&D and engineering managers, the
  operations manager, and the company. Pains, benefits tied to features and their real status, sourced
  metrics, objections with the Q&A's answers, and the contrast with AI SREs.
- [The status loop](research/status-loop.md): what a manager can ask the Landfall connector by voice in
  their own AI app, verified question by question against the code, its limits, and the plan to record it.
- [How this was checked](research/checking.md): the review findings, the evaluation rounds and the scores.
- [Which AI tools to use](research/ai-video-tools.md): current AI tools for voice, music, animated scenes, b-roll,
  screen polish, social cuts and disclosure, fact-checked on 2026-09-30, and what to add to our own pipeline.

