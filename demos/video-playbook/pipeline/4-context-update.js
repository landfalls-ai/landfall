export const meta = {
  name: 'playbook-context-update',
  description: 'Align every playbook video with the new Context tab (the Ledger): new footage, new wording, verified frames',
  phases: [
    { title: 'Update', detail: 'one agent per video: find Context-tab scenes and old wording, rewrite against take 3 and the room 166 Ledger' },
  ],
}

// args: { entries: [{ id, file }] }
const REPO = '/Users/pickjonathan/WorkSpace/landfall'
const H = '/Users/pickjonathan/.landfall-demo'
const BRIEF = `
THE CONTEXT TAB CHANGED (live on app.landfalls.ai since 2026-09-29, PRs #2302 "the Context tab as a Ledger timeline", #2303 "a finding reads as a brief with a linked timeline", #2305/#2307 the timeline strip).
- One row per item, oldest first: time, a state mark, the statement, and a vote trail (proposer, voters with green/red rings, then "accepted HH:MM", "removed", "waiting").
- Stages and the declaration are dividers.
- An opened row is the item's whole story: proposed, "Posting it counts as <person>'s vote", votes with their reasons ("<person> confirmed it", with the quote), "Accepted into context · 1 person confirmed it", and "Reached the agents: <person>'s Claude Code HH:MM · <person>'s Codex HH:MM". Above the story sits a brief with a "When it happened, UTC" timeline strip.
- Above the ledger: a summary line ("1 in context · 0 waiting · 0 removed"), a "<n> of <m> agents up to date" pill that opens the roster (each agent's last pull), "+ Propose", the "Needs your vote" strip, and filter chips.
- Actions follow the state: waiting items show "✓ Relevant", "✕ Not relevant", "Withdraw", "Admit now…" (admin), and the author sees "Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you." In context: "Challenge…".
- The words: "main context" is now "shared context".
- A person has one live vote, so a challenge later replaced by a confirm no longer shows. Take 2's "Not relevant" challenge on the crash loop is not in the new Ledger.
- The old Context tab footage from take 2 (bj and bp, about 09:54 to 10:02 UTC, with labels "Main context", "Waiting for a vote", "1 for · 0 against", "Relevant / Not relevant", "needs 1 corroboration, a human in the chain") shows the RETIRED UI. It must not be used for a Context-tab scene now.

NEW FOOTAGE of the new tab, recorded 2026-09-29 22:02 to 22:09 UTC: read ${H}/take3/FOOTAGE.md for every span (streams bj3, bp3, claude3). Take 3 is a fresh room where Jhonny's Claude Code posts a finding. Jhonny's view shows it waiting, with the author note and buttons. pickjonathan's view shows "Needs your vote", then his confirm, the live "Accepted into context" and "Reached the agents". Jhonny's view then shows "1 in context" and the agent roster, and Claude Code gets the admitted finding on its next prompt. The same recording also walks room 166's Ledger in the new UI: both take-2 findings with their real vote reasons, and "Reached the agents" for both Claude Code and Codex.
You may extract frames to check a span: ffmpeg -ss <seconds into the file> -i <video> -frames:v 1 x.png, where seconds = UTC minus the stream's start (bj3 starts 22:02:22.634, bp3 22:02:22.686; claude3 is a cast, rendered at <cast>.wallclock.mp4 once ready, starting 22:00:46.64). Open the PNG to see it.
`
const RULES = `
RULES (unchanged): shared context layer for live incidents, never an AI SRE; centred on fragmentation and consolidation; never "replaces"; suggest only; do not claim Beacon's own findings are staged; only Claude Code and Codex have joined a live room (take 3 has Claude Code only); the connector is not recorded (Illustration); no recording or transcription claims for voice; memory only after a person accepts; only sourced stats; disclosure on every video (add "One scene recorded in a second take on the same product" where take 3 is used); plain spoken English, no em dashes; nothing over the bottom of the frame; about 2.4 words per second.
`
const CONNECTOR = `
THE MANAGER CONNECTOR, AS RECORDED TONIGHT (read the "manager connector" section of ${H}/take3/FOOTAGE.md; traces in ${H}/manager/runs/):
- Claude (the manager's own assistant) was connected through Landfall's real consent screen, read-only, and asked TYPED questions (no voice; the operator wants silence).
- get_manager_brief and query_org_memory FAIL for this organization today ("redaction violation: serialized tool result contains a UUID-shaped string"), a product bug. So no video may show a manager brief answer or Claude finding a memory entry as if it works.
- Usable real answers: R1-P1 "How did Landfall 166 end?" (resolved; the DB_POOL_MAX 0 to 20 fix at 10:07:45Z; recovery 6/6 at 10:10:45Z; 5xx under 0.5% by 10:11, eu-west-1 last; rollout paused; canary-gate follow-up; "no root cause formally confirmed") and R1-P2 "who worked on Landfall 166, and who did what?" (jhonny and pickjonathan, what each did, with times). Quote only lines that appear in the trace.
- NOT usable: R2-A (it presented a waiting finding as known for sure), and every failed brief or memory call.
- A phone scene may show a real answer's text in a phone frame labelled Illustration ("question typed; answer text is Claude's real reply through the Landfall connector, 29 Sep 2026"). It may not show answers the connector did not give.
- If a video's core claim needs the manager brief, memory search through the connector, or a live answer that changes after a vouch, and it cannot be told truthfully with the usable answers, set held=true and say what unblocks it (the redaction bug fixed, then R2). Otherwise rework it with what is real.
`
const SCHEMA = { type: 'object', properties: {
  id: { type: 'string' }, changed: { type: 'boolean' }, held: { type: 'boolean' }, heldReason: { type: 'string' }, scenesChanged: { type: 'array', items: { type: 'string' } },
  wordingChanged: { type: 'array', items: { type: 'string' } }, framesChecked: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' } },
  required: ['id', 'changed', 'held', 'heldReason', 'scenesChanged', 'wordingChanged', 'framesChecked', 'notes'] }

phase('Update')
const results = await parallel(args.entries.map((e) => () => agent(`You are updating ONE planned Landfall marketing video so its shared-context scenes and transcript match the product as it is now.
${BRIEF}
${CONNECTOR}
${RULES}
${e.pending && e.pending.length ? 'ALSO APPLY THESE OPEN FIXES FROM THE FINAL CHECK (must-fix unless the rules above make one obsolete): ' + JSON.stringify(e.pending) : ''}
The video's entry is the JSON file ${e.file} (fields: scenes with timing, source footage, narration, on-screen text; transcript; wordCount; mustNotSay; productionNotes; alignment; and so on). Other context: ${REPO}/pitch/README.md, ${REPO}/demos/recording/cuts/cut3-narrated/make_plan3.py (take 2 spans), ${H}/take2/take2-events.txt.
TASK:
1. Find every scene that shows the Context tab, the gate, votes, "main context", corroboration or admission, and every line of narration or on-screen text that uses the old wording or describes the old UI.
2. If there are none and no open fixes or connector scenes apply, change nothing and return changed=false.
3. Otherwise rewrite those scenes against the new footage (bj3, bp3, claude3 spans from FOOTAGE.md, or the room 166 Ledger walk in bj3). Use its vocabulary ("shared context", "Needs your vote", "accepted", "confirmed it", "Reached the agents", "agents up to date"). Keep the video's single job, its runtime (within 3 s) and its other scenes. Check at least one frame for every new span you use and list them in framesChecked. Update the transcript, wordCount, alignment rows, productionNotes (for example: blur the /j/ code in claude3 22:03:10 to 22:03:28) and disclosure, and remove any mustNotSay entry that no longer applies.
4. WRITE the full revised entry back to ${e.file} (valid JSON, same fields), then report.`, { label: `ctx:${e.id}`, phase: 'Update', schema: SCHEMA })))
return { results: results.filter(Boolean) }
