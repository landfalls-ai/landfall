# Vetting / main-context mechanism: end-to-end verification (2026-09-04)

Operator ask: confirm the vetting and context mechanism works end to end, including closing an
incident, reading the postmortem, and the context reaching Grandbo (org memory) for the next
incident. Run on `app.landfalls.ai` (the operator's signed-in session, org `landfall`) in a
disposable incident, **Landfall 150** (`01a06b0c-8af9-77e3-ba4f-9e7e0e330202`), declared and
resolved for this purpose; plus a code map of the chain (session's Explore pass) and the unit
suites. No org setting was changed. The agent path was driven over HTTP exactly as the CLI does
(redeem → join → frame → contributions → leave), because the installed CLI could not consume the
app's share link (finding D5).

## Verdict by stage

| Stage | Result | Evidence |
| --- | --- | --- |
| Human proposes to main context | Works | `claim.staged` appended; Context tab shows it waiting, "needs 1 corroboration, a human in the chain"; tab badge + "since you last looked" banner fire; the agent's frame lists it under `awaitingDecision` / `workingTheory`, `notEstablished: true`. |
| Agent joins via share link | Works over HTTP | `POST /j/<code>/redeem` 201 → `POST /edge/join` 201; roster and chat show "jhonny · Claude Code (verification run)". The **installed CLI rejects the link** (D5). |
| Agent pull recorded | Works | `GET /edge/context/frame?agentInstanceId=` → roster: `jhonny · member · current · Claude Code (verification run) · agent session · last pull 06:15Z`. |
| Agent shares a finding / hypothesis | **Bypasses the gate** (D1) | `edge.finding` / `edge.hypothesis` land in the chat feed and every agent's context immediately; nothing is staged; the Context tab never sees them. |
| Human vote on a waiting item | Works, with two gaps | On Landfall 148 a contest was recorded (1 for → 0 for · 1 against, level unsupported). Self-corroboration on one's own claim is accepted and silently ignored (D3). No way to reach "in context" with one human member (D2). |
| Realtime to a second browser | Works | The canvas tab, never refreshed, showed the investigation start, widgets, gave-up state and the resolve within seconds. |
| Resolve the incident | Works | `status.changed resolved` with note; header freezes the clock, LIVE goes off, chat records the closure; `list_closed_incidents` lists it with the note within seconds. |
| Postmortem | Works, with one governance hole (D4) | Generated on read. "Considered, not admitted" lists the waiting claim with the exact reason; "Main context" lists it as `waiting · Never entered · No member's agent pulled this item`. But the headline **Root cause and executive summary are the agent's unadmitted `edge.hypothesis` at "70% confidence"**. |
| Org memory (Grandbo) on close | Fires, but stores the wrong things (D6) | Extraction ran within 1 s of the close (3 → 4 entries, `mostRecentUpdateAt` = close time). The entry is the **non-admitted** human claim, confidence `working-theory`, `subjectType: other`, `subjectKey: verification-run-landfall`. |
| Next incident consults memory | Wired (code) | Diagnosis agent's `hypothesis` tool requires an org-memory consult; hosted connector exposes `query_org_memory` / `get_org_history`. Not exercised live (Beacon failed on dev, D9). |

Unit suites run today, all green: vetting 341, scribe 76, context-frame 67, org-memory 48,
core-api unit (vetting / org-memory / scribe / governance / postmortem) 81, warroom-ui 315,
web 137, governance + tour e2e 16.

## Defects and gaps, most important first

**D1. An edge agent's `share_with_room` never enters the admission gate.** `POST /edge/contributions`
appends `edge.finding` / `edge.hypothesis` (`apps/core-api/src/edge/edge.service.ts:156-201`); no
server path turns an edge contribution into `claim.staged`. The admission filter gates only
`claim.*` rows (`apps/core-api/src/vetting/context-filter.ts:169-176`), so an agent-shared finding
reaches every other agent's context with no bar, and never appears on the Context tab or in the
postmortem's main-context section. The only non-web stagers are the built-in diagnosis agent's
hypothesis paths (`diagnosis.service.ts:786-808`, `chat-reaction.service.ts:505-538`).
`quickstart.md` §3 ("stage a finding … from a joined agent through the real MCP tools") describes
behaviour that does not exist.

**D2. A single-member organization cannot admit anything.** Every bar needs a corroborator other
than the author (`libs/vetting/src/admission.ts:122-140`), agent signals never count, platform
verification needs a data descriptor the Propose form cannot supply, and the human "admit"
override is API-only (`POST …/claims/:seq/override {"decision":"admit"}`, `admission.controller.ts:105-116`)
with no component calling it (`useAdmission.override` is exported and unused). On this org the
only route to "in context" is Settings → Governance → Report-only / Off.

**D3. Self-corroboration is accepted and silently ignored.** Clicking "Relevant" on your own claim
returns success; the position is excluded by design (`admission.ts:122`) and nothing tells the
voter. History shows only "proposed by".

**D4. The postmortem headlines an unadmitted hypothesis.** `libs/scribe/src/postmortem.ts:232-235`
lets an `edge.hypothesis` compete for the root cause; the executive summary and "Root cause (70%
confidence)" on Landfall 150 are the agent's ungated statement, while the same record's
main-context section correctly says nothing ever entered. Also `ScribeService.getDraft` /
`saveDraft` call `buildPostmortem` with no `options` (`scribe.service.ts:97-100, :137`), so the
main-context section is built with `gate:{mode:'on'}` and an empty roster: a report-only / off
org can never see `gate-shadow` / `gate-off` entry reasons and proposal bars use a denominator of 0.

**D5. The installed CLI cannot use the app's share link.** The app mints `https://api-dev.landfalls.ai/j/<code>`;
the `landfall serve` process in this session answers "not a Landfall agent share link" (the
pre-v0.7.4 parser expects `/o/<slug>/incidents/<id>/agent?ticket=`). Short links shipped in
landfall-cli #8 (v0.7.4, 2026-08-30; latest v0.7.5). `/opt/homebrew/bin/landfall` is not tracked
by `brew list`; upgrade/reinstall and restart the MCP server.

**D6. Org memory ingests non-admitted claims and files everything under one subject.**
`org-memory-extraction.service.ts:181-227` stores every non-quarantined staged claim (classified
by confidence), not only admitted ones; the Grandbo page copy says "extracted only from
corroborated findings". `subjectType` is hard-coded `'other'` and `subjectKey` is the first three
tags of the statement (`verification-run-landfall`, `hypothesis-seq-core-api`), so Grandbo's
grouping is one bucket with meaningless headings. Nothing from the postmortem, timeline,
proposals or decisions reaches memory.

**D7. Web-declared incidents have no declaration point.** "Declare incident" creates the row and
navigates (`DeclareIncidentButton.tsx:27`) without appending `incident.opened`; the governance
projection derives `declaredAt` and the "Incident declared" point from that event
(`libs/vetting/src/governance.ts:367-376`), so Landfall 150 shows Lifecycle 0 and no `declaredAt`
(FR-022). Trigger-created incidents (Landfall 148) are fine.

**D8. "n waiting on you" counts a claim you already contested.** `attention.ts:262-266,321-326`:
a contested claim leaves `votesAwaited` but enters `expiringClaims` with relation `contested`,
and the chip sums all three lists. Landfall 148 shows "1 waiting on you" after the operator's
vote. Separately, hosted-connector reads (`get_brief`, `read_shared_context`) record no
`governance.pulled`; only the CLI's frame / delta / events reads do (`context-pull.service.ts`),
so a Claude.ai-connector agent always reads as "behind / no agent bound".

**D9. Beacon on dev failed this run**: "Investigation ended: Bedrock is unable to process your
request." Environment, not governance, but it means no diagnosis-agent claim was staged for
this verification and the "next incident consults memory" step could not be observed live.

## What was NOT verified

- An item actually entering the main context by human corroboration (needs a second human
  member; see D2), and therefore entry-trail rendering, pulled-by on an entered item, vote-out /
  restore on a live item, and retraction delivery to a pulled agent.
- Proposal (majority) voting on real data.
- The diagnosis agent consulting Grandbo on a following incident (D9).

## Recommended next steps

1. Decide D1: either stage edge findings/hypotheses as claims (`EdgeService` → `AdmissionService.stage`
   with the agent's grant) or state plainly that MCP agents contribute to the feed, not to the main
   context, and fix `quickstart.md` §3 and the docs page.
2. D4: gate the postmortem headline on admission (only admitted / in-context hypotheses may be
   the root cause; ungated ones go to "considered") and pass the real gate + roster into
   `buildPostmortem`.
3. D2/D3: a visible "your vote does not count on your own claim" note, and an admin "Admit"
   control on a waiting card wired to the existing override route.
4. D6: extract admitted claims only (or label unadmitted ones as leads), and derive
   `subjectType`/`subjectKey` from the claim's resource / signal source rather than statement tags.
5. D7: append `incident.opened` on web declare.
6. D8: drop expiring-contested items from the chip, or relabel the chip.
7. D5: upgrade the operator's CLI to v0.7.5.
