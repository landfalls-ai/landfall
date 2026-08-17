# Quickstart: verifying the War-Room UX Repair Pass

Prereqs: `pnpm install`, `pnpm dev:up`, `pnpm nx serve core-api`, `pnpm nx serve web` (or the deployed dev app). Use an incident that has: a diagnosis run with many queries, an edge investigator who posted widgets and then disconnected, a Markdown and an HTML artifact (Landfall 51 on dev qualifies).

1. **Attribution (US1)**: open the incident; check every widget footer, artifact footer, chat bubble, trail line, Status page row. Expect names, never a UUID (`grep`-style: search the DOM for `[0-9a-f]{8}-[0-9a-f]{4}` returns nothing).
2. **Markdown**: the `.md` artifact card shows an em dash and any accented characters correctly, in a system sans typeface.
3. **Live label**: after `agent.run.gaveup`/`concluded`, the Agent activity card says "ended". While running, "live".
4. **Finding count**: `Investigation status` widget's "Findings so far" equals the Status page's Findings tile.
5. **Coalesced queries**: the chat shows one row "79 queries · 77 denied"; expand it; denied rows show `cloudwatch/filterLogEvents · logs` style text.
6. **Auto-reply**: send a message in the chat; the immediate reply renders as a compact "auto-reply, no model" line under your message.
7. **Resolve (US2)**: header → Resolve → optional note → Confirm. Pill reads "resolved", clock stops, LIVE gone. Status page agrees. Reopen restores. Open a second tab and resolve there first: the first tab's Resolve shows "changed by someone else, refreshed".
8. **Agent cannot resolve**: with an edge share ticket, `curl -X POST …/events -d '{"type":"status.changed",…}'` returns 403.
9. **Roster (US3)**: with the investigator disconnected, their chip is present with a "left" mark; click it: dashboard + trail load. Copy the URL (contains `&sub=`), open in a new tab: same view.
10. **Pin**: on a sub-investigation widget choose "Pin to shared canvas"; go back to the shared canvas: it is there with the investigator's name and a "pinned" badge, for another signed-in member too. Unpin removes it.
11. **Expand / open (US4)**: on the HTML artifact: Expand fills the viewport; Escape closes. Open in new tab opens the report alone.
12. **Reorder / resize**: drag a card by its handle; reload: order kept. Tab to a handle, Space, arrows, Space: reorders. Drag the corner handle: height changes and persists. A newly posted widget appends at the end.
13. **Applied externally (US5)**: on a proposal bubble choose "Mark applied externally", add a note: a system line appears, Approve is gone, the bubble reads "applied externally by {you}".
14. **Supersession**: post two widgets with the same title from the same investigator: one card, "1 previous version" toggle shows the older data.
15. **Note kind**: POST an edge contribution with `kind: 'note'`: renders as "note", not counted in findings. Without the marker (older CLI): unchanged.
16. **Answered by (US6)**: post an edge finding starting with `@<your display name>`: your question gains "answered by … " and clicking it scrolls to the finding.

Automated: `pnpm nx test web`, `pnpm nx test core-api`, `pnpm nx test edge-consolidation`, `pnpm nx run web:typecheck`, `pnpm nx build web`.
