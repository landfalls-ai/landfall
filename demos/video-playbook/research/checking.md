# How the playbook was checked

Each series ran the same pipeline: a planner chose the videos from the investor set and the footage map; one
agent drafted each video; three independent reviewers read the whole series (market and investor alignment;
product truth and demo feasibility; clarity of explanation, marketing and demo); every draft was revised
against its findings; two evaluators scored the revisions; failures were fixed. Then a final verification
re-scored every video with two fresh evaluators, fixing and re-scoring failures for up to three rounds.
When the Context tab shipped as a ledger (2026-09-30), every entry was re-checked against it on the live product,
and the last round's required fixes were applied then, without another scoring round. Every video was then cut
by one editor agent and checked frame by frame by a second, independent reviewer that could fix and re-render.

## Feature series

Review: 114 findings, 31 must-fix. Scoring: 7 of 10 passed both evaluators in their last round; the last round's fixes were applied to v05-postmortem-from-admitted, v09-live-canvas-on-request, v10-status-without-the-ping. Cut: 10 of 10, 10 passed the independent QA; held as pre-release: v04-in-sync-never-interrupted, v05-postmortem-from-admitted, v09-live-canvas-on-request.

- Verification run 1, round 1: 10 video(s) scored by two evaluators; failing: v03-every-harness-one-room, v04-in-sync-never-interrupted, v08-suggest-only-fix, v09-live-canvas-on-request, v10-status-without-the-ping. Fixes written for v03-every-harness-one-room, v04-in-sync-never-interrupted, v08-suggest-only-fix, v09-live-canvas-on-request, v10-status-without-the-ping.
- Verification run 1, round 2: 10 video(s) scored by two evaluators; failing: v02-admission-gate, v04-in-sync-never-interrupted, v06-memory-a-person-kept, v09-live-canvas-on-request, v10-status-without-the-ping. Fixes written for v02-admission-gate, v04-in-sync-never-interrupted, v06-memory-a-person-kept, v09-live-canvas-on-request, v10-status-without-the-ping.
- Verification run 1, round 3: 10 video(s) scored by two evaluators; failing: v04-in-sync-never-interrupted, v05-postmortem-from-admitted, v09-live-canvas-on-request, v10-status-without-the-ping.
- Rework run (v04, v05, v09, v10), round 0: fixes applied before re-scoring (v05-postmortem-from-admitted, v09-live-canvas-on-request, v04-in-sync-never-interrupted, v10-status-without-the-ping).
- Rework run (v04, v05, v09, v10), round 1: 4 video(s) scored by two evaluators; failing: v04-in-sync-never-interrupted, v05-postmortem-from-admitted, v09-live-canvas-on-request. Fixes written for v04-in-sync-never-interrupted, v05-postmortem-from-admitted, v09-live-canvas-on-request.
- Rework run (v04, v05, v09, v10), round 2: 4 video(s) scored by two evaluators; failing: v04-in-sync-never-interrupted, v05-postmortem-from-admitted, v10-status-without-the-ping. Fixes written for v04-in-sync-never-interrupted, v05-postmortem-from-admitted, v10-status-without-the-ping.
- Rework run (v04, v05, v09, v10), round 3: 4 video(s) scored by two evaluators; failing: v05-postmortem-from-admitted, v09-live-canvas-on-request, v10-status-without-the-ping.

Series verdicts from the last full round:

- A disciplined series that tells one story: an incident fragments across channels and then across private harness sessions, and Landfall consolidates it into one room with one admitted context. Every script keeps to the claim rules:
- Gate lines are scoped to responders' agents, never Beacon's own findings.
- Slack and Teams are outbound only and off by default. There is no inbound, Zoom or Meet claim, and nothing 'replaces'.
- Suggest only: a person applies the fix outside Landfall.
- Memory is written only after a person keeps it. Later-incident use and the manager connector appear only as labelled Illustrations.
- Only Claude Code and Codex are shown in a live room, and next-prompt news is scoped to their hooks.
- The only stats are the sourced JetBrains 39% and the Gartner figure. No field story, no 'thirty to sixty', and a disclosure on every card.

I checked the load-bearing code claims: the status draft uses established findings only (comms.service.ts), memory extraction filters to admitted claims, the author's own vote is excluded (libs/vetting admission.ts), and the pinned CLI 8f112bc gives Codex a UserPromptSubmit hook.

Eight videos pass: v01, v02, v03, v04, v06, v07, v08 and v10. Four of those carry small fixes:
- v02, v04 and v08: end cards run about 10 or more unspoken words per silent second; hold them longer.
- v03: its CTA lacks 'landfall install'.

Two videos fail:
- v05 shows the postmortem's root cause only in its empty state ('No root cause established yet'), next to an admitted card that reads like the cause. It needs the shots 41 and 42 re-shoot after 2026-10-28, or the interim narration and callouts.
- v09 opens and closes on Beacon's charts, which is the AI SRE and observability pattern and against Q036. It must lead with the three-author wall and land the recovery on the shared wall.

Series-wide release gates, which no script can fix:
1. The Storm to Shore captions.mjs re-skin.
2. The operator's written OK for the 'pickjonathan' handle in product UI (v01, v02, v03, v05, v07, v08; masked in v04 and v09) under the 2026-08-17 identity rule, or a role-account re-shoot after 2026-10-28.
3. Written acceptance of the product and agent em dashes and middle dots on screen, or fixed strings.
4. A refresh of the investor set, which the footage now contradicts: deck s7 'Claude Code only', s19, s24; Q039, Q041, Q043, Q046, Q048, Q049, Q072.

Product fixes that would let the copy widen: stage Beacon's findings (the open decision); change the 'already counts as your vote' string; rename dryRunPreview; have the CLI digest print notes as notes rather than edge.finding; fix the stale 'not addressed to Beacon' hint.

Recommended order:
- Public: v01, v03, v02, v04, v06, v05 (after its fix), v08, v10.
- v07: unlisted sales follow-up only.
- v09: public only after its rework, otherwise unlisted.
- Six of ten are ready as cut plans: v01, v02, v03, v06, v07 and v08. Four need the fixes listed: v04, v05, v09 and v10. The footage claims hold up. I checked frames from the take 2 streams for every video (bj, bp, claude and codex at the stated UTC times and crops) against take2-events.txt, and the code claims against libs/mcp-gateway (tools.ts, brief.ts) and comms.service.ts. None of the ten breaks a positioning rule. All of them scope the gate to responders' agents, never say Beacon's findings are staged, name only Claude Code and Codex as having joined a live room, keep the manager connector and later memory use as labelled Illustrations, make no voice claims, use only sourced stats (JetBrains 39%, Gartner 5% to 85%), and carry a disclosure.

Why the four fail:
- v04: a row the CLI labels '#40 edge.finding' reaches Codex unadmitted, while the end card states the admitted-only rule, so the gate looks like it leaks.
- v05: the viewer is not told that the room admitted observations but no hypothesis, so the empty root cause reads as the product failing.
- v09: it ends on a map covered in red rings, credited to Beacon.
- v10: its differentiator is only asserted, never shown; the manager beat is table stakes.

These block public release of the whole series, and no single entry can clear them:
1. The personal handle 'pickjonathan' is in the product UI in v01, v02, v03, v05, v07 and v08. v04 masks it, v09 covers it with a disclosed 'origin owner' chip, and v06 and v10 avoid it. Given the 2026-08-17 identity scrub, pick one policy for all ten: the operator's written OK, or v09's disclosed chip everywhere, or a role-account re-shoot after 2026-10-28.
2. The Storm to Shore pass on captions.mjs: theme, Google Fonts, fonts.ready, and the end-card template.
3. The investor set contradicts the footage. Deck s7, Q041, Q043, Q048 and Q072 say only Claude Code joined a live room; Q046 and Q049 are also out of date. Refresh them.
4. Product em dashes and middle dots on screen need the operator's written acceptance, or string fixes and a re-shoot.
5. Every Claude Code crop shows the 'auto mode on (shift+tab to cycle)' row, and v01's join crop also shows the 'Get to finished work sooner with Opus 5.5' promo once the tag fades. Crop above them (v03 already starts at y 262), or disclose the seat config on the foot.
6. Use one disclosure foot for all ten. The current feet differ ('prompts typed by a tool' against 'prompts, clicks and commands entered by a tool'). Keep every foot at or above y 960; v06 and v07 only say 'along the bottom'.

Recommended but not blocking:
- After 2026-10-28, re-shoot v05's scenes 4 and 5 with shots 41 and 42, so the postmortem shows an admitted root cause.
- Ship v07 unlisted, as sales-only, as planned.
- Release v10 last.
- The manager connector has still never been recorded, so v10's phone must stay an Illustration until the live MCP host check is done.

## What's in it for me

Review: 84 findings, 6 must-fix. Scoring: 2 of 6 passed both evaluators in their last round; the last round's fixes were applied to w01-investigator-stay-in-the-logs, w03-ops-manager-run-one-room, w06-one-incident-every-seat, w07-the-morning-after. Cut: 6 of 6, 6 passed the independent QA; held as pre-release: w02-vp-rnd-forward-what-was-checked.

- Verification run 1, round 1: 7 video(s) scored by two evaluators; failing: w02-vp-rnd-forward-what-was-checked, w05-status-loop-two-seats, w06-one-incident-every-seat, w07-the-morning-after. Fixes written for w02-vp-rnd-forward-what-was-checked, w05-status-loop-two-seats, w06-one-incident-every-seat, w07-the-morning-after.
- Verification run 1, round 2: 7 video(s) scored by two evaluators; failing: w02-vp-rnd-forward-what-was-checked, w05-status-loop-two-seats, w06-one-incident-every-seat, w07-the-morning-after. Fixes written for w02-vp-rnd-forward-what-was-checked, w05-status-loop-two-seats, w06-one-incident-every-seat, w07-the-morning-after.
- Verification run 1, round 3: 7 video(s) scored by two evaluators; failing: w01-investigator-stay-in-the-logs, w03-ops-manager-run-one-room, w05-status-loop-two-seats, w06-one-incident-every-seat, w07-the-morning-after.

Series verdicts from the last full round:

- Three of the seven pass as written: w02 (VP, during the incident), w04 (the company, afterwards) and w06 (the series overview). Two more, w01 (investigator) and w03 (operations manager), need only voiceover swaps of the same length or a few words longer. w07 (the morning after) needs one voiceover line and an end-card eyebrow. w05 is retired by its own entry and must stay unpublished.

Truthfulness holds across the set.
- None of the seven calls Landfall an AI SRE or says it replaces a channel.
- None claims Slack inbound or Zoom, or that Landfall applies a fix.
- None says Beacon's findings are staged, cites a statistic, or names the field-story company.
- The manager connector is never shown as recorded. w01 and w06 use a labelled Illustration that matches brief.ts field for field. w02 and w07 wait on the clearly specified R2 and R1 sessions. w03 mentions it only as card text.
- No video claims a short versus long fix, an ETA, the room's stage or a full who-did-what history. w07 keeps 'who did what' to 'names who shared each finding', and shows the fix and the close from the room, which matches what the code does.

The common weakness is in the voiceover. w01, w03 and w07 never say in the narration that the incident has one room where every responder's agent works, or what Landfall is. The pain is clear, but the consolidation half of the operator's brief rests on tags and product text. The fixes above close that without breaking the 45 s cap.

The AI SRE line is the same conditional sentence everywhere. It does its job without overclaiming. Only w06 finishes the thought ('Landfall is where every seat works out the rest').

Operator gates before anything publishes:
1. Run R1 today (2026-09-30) or switch w07 to its no-'yesterday' fallback. Run R2 for w02.
2. Publish w04 with its fallback hook unless the field-story contacts agree in writing. The strategy review limits public use of that account to the internal-tool line.
3. Refresh the deck and the Q&A before any video goes public. The footage shows Codex in a live room, whose-agent labels, and Codex's prompt hook. Deck s7 and s20 and Q041 and Q046 still describe these as not shipped.
4. Rule on whether product and CLI text is exempt from the em dash rule.
5. Clean up the test memory and close stale rooms 159 and 160 before any connector take.

The VP seat is covered three times (w02, w04, w07), which stretches 'one role each'. Keep w06 labelled and distributed only as the series overview.
- Ready now on take 2 footage: w03 and w04. Hold w04 on its fallback line ('The postmortem is dug out of scrollback and transcripts that closed with the laptops.') until the field-story contacts approve public use in writing; the anonymization was agreed for investor material only. w01 needs one edit to its S3 composite (add strip C). The cast shows the hook's '2 update(s)' list began with #48, while #41 and #42 came from a get_updates call that reported 4. w02 (R2) and w07 (R1) pass as plans only: both say plainly that the phone scenes are not recorded, both have exact keep and reject rules, and nothing from either publishes until the recording and its dry-run JSON exist. Neither may use an Illustration in place of the phone. w05 is retired and should leave the set. w06 is a sound overview but not a one-role video, so hold it out of this set. Checked against the code and footage: every connector claim stays within get_manager_brief's single impact finding (brief.ts:193), deriveContainment's 'not yet confirmed' wording and UNKNOWN_CAUSE. Edge findings are class 'observation' (edge-staging.service.ts classForContribution), so no cause was established in take 2, and attribution is by display name with no harness label. No video claims a short or long fix split, an ETA, the room's stage, voice recording, Slack inbound, Zoom or Meet, that Landfall applies a fix, or that Beacon's findings are staged. #42 first reached Codex at 09:59:04.8, after its 09:58:02 admission. The unvouched #40 note, which the CLI also labels edge.finding, reached Codex at 09:54:44 through a hook. That is why every 'once vouched for' line must stay scoped to a responder's finding and #40 must stay off screen. Series-wide before publishing: (1) the AI SRE line in w01, w02, w03, w04 and w07 stops at 'It still hands over the first direction.' and never says what Landfall does next. Add w06's second sentence on screen: 'Landfall is where your team works out the rest.' (2) Refresh deck s7 ('Live rooms so far: Claude Code only'), s20 and Q046 (whose-agent label listed as step 2) and Q041 ('Only Claude Code gets the room's updates pushed'). The footage shows Codex in a live room, whose-agent labels and Codex's UserPromptSubmit hook. (3) The operator must decide whether em dashes in product and CLI text on screen are exempt. (4) Three videos (w02, w04, w07) serve the same signing seat, and w04 and w07 both play 'afterwards'. Release them as a sequence, not as rival pitches.

