# Investor and strategy materials

Everything Landfall says to investors and the market, and the analysis behind it. Read the current
set before any messaging, marketing, video, deck or site work. It is the positioning and the claim
discipline every surface must follow.

## Current set (27 and 28 September 2026)

Each document lives as a private claude.ai artifact (the live copy), with a snapshot here. `artifacts/`
holds the HTML as published (layout, diagrams, screenshots). `text/` holds the same words as markdown,
for reading in a session. Where these disagree with anything older in this folder, this set wins: it
was reviewed against the code at commit 7a132e9a and a read-only query of production.

| Document | Live artifact | Snapshot | What it is |
| --- | --- | --- | --- |
| Investor Materials: Outcome | [PbuQqropMrwZaqZMjawZdW](https://claude.ai/artifact/PbuQqropMrwZaqZMjawZdW) | [html](artifacts/2026-09-28-investor-materials-outcome.html), [text](text/2026-09-28-investor-materials-outcome.md) | The one-page index of the set. Round terms ($2M post-money SAFE, lead open, staged close for the IIA match), the founder record, the production evidence (161 rooms; the 28 Sep two-harness run in room #160, the first admitted finding on production), the product gaps that run surfaced, the one open decision, and what only the founder can supply. |
| Investor Deck | [UqrBcHs3gxXi8Xs9EjQjtq](https://claude.ai/artifact/UqrBcHs3gxXi8Xs9EjQjtq) | [html](artifacts/2026-09-28-investor-deck.html), [text](text/2026-09-28-investor-deck.md) | 15 core slides and 10 appendices, in the Storm to Shore brand system. Cover line: "Landfall is the shared context layer for live incidents." Problem: an incident fragments along five lines (channels, investigations, status, history, memory). Solution: one war room and one admitted context beside the channels people keep. |
| Investor Q&A | [JyZTVG5RzuhwUoP8yEseZm](https://claude.ai/artifact/JyZTVG5RzuhwUoP8yEseZm) | [html](artifacts/2026-09-28-investor-qa.html), [text](text/2026-09-28-investor-qa.md) | 148 questions from five VC personas and two deck auditors, answered in the founder's voice. Each answer cites the slide (`Where: sN`). Also 22 operator inputs and 17 open items. The most precise statement of what ships today and what does not. |
| Strategy Review | [3AUUEk5mxUEasXbAWMbotY](https://claude.ai/artifact/3AUUEk5mxUEasXbAWMbotY) | [html](artifacts/2026-09-27-strategy-review.html), [text](text/2026-09-27-strategy-review.md) | The analysis the deck is built on, in 13 sections: goals, a per-plane review of what the application ships, six red-teamed theses, Israeli investors with conflicts, market size, design partners, validation, the differentiators that survived adversarial review, go-to-market, site alignment and the founder's decisions. |

Snapshot versions: outcome `1790607855-0063`, deck `1790607851-b4a3`, Q&A `1790607853-3b17`, strategy
review `1790533068-1f32`.

### The lines everything else must follow

- **Category:** the shared context layer for live incidents. Not an AI SRE, not a security product, not
  a pager. The AI SREs hand over the first direction; Landfall owns the multi-responder human phase
  after it.
- **Pain in the buyer's order, channels first:** Slack, Teams, Zoom and DMs, then every responder's
  private harness session. **Answer in the product's order:**
  1. each responder's own harness joins one room over MCP, attributed;
  2. a finding or hypothesis a responder's harness shares is staged until the room admits it;
  3. approved updates go out to Slack and Teams, and managers read status without interrupting anyone.
- **Never say "replaces"** or imply inbound Slack or Zoom exists. Slack and Teams are outbound and off per
  organization by default. There is no Zoom or Meet integration. Slack inbound is planned for January 2027.
- **Differentiators that survived review:**
  - the admission gate (people vote and flag, a harness's findings and hypotheses are staged, the
    author's own vote never admits alone, a human override always wins);
  - many responders' own harnesses in one attributed room;
  - the postmortem headline built from admitted findings;
  - the Company second brain, which learns by itself after every resolved incident from the findings
    the room admitted (never from a demo room), with no accept step, shows the evidence and reasoning
    behind every belief, and lets an admin correct or retire one afterwards (#2314, 2 Oct 2026);
  - being complementary to AI SREs by construction;
  - the neutral bridge, but only as a bundle with the first two.
  - Manager status alone is table stakes.
- **Suggest only.** Landfall never approves or executes a change.
- **The field story is anonymized** ("a large Israeli company") and is never named.

### The Outcome page's open decision, decided 6 October 2026

Beacon's own findings skip the admission gate (`diagnosis.service.ts:835` and `:873` at 7a132e9a,
`:893` and `:931` at 002a5c77). The deck claims every finding is staged. The Outcome page recommended
fixing the product. On 6 October 2026 the operator chose to scope the copy instead and leave the
product as it is (`specs/20261006-landing-review/`). No surface says or implies that every finding, or
Beacon's, waits for admission. What may be said:

- a finding or hypothesis a responder's harness shares through the landfall CLI is staged until the
  room admits it;
- in an incident room a plain observation is admitted automatically once Landfall has re-checked it
  against the source; a cause, a correlation or a directive needs a person;
- the author's own vote never admits alone, a human override always wins, and context the room finds
  wrong is hidden, not deleted.

On a default install a harness casts no vote, so never write "agents vote too". The four documents in
the table above predate this decision and still carry, in places, the absolute claim, the "agents vote
too" line, the "Grandbo, the context lake" name and memory that waits for a person to accept it.
Correct the live artifacts before reusing them, and check the code before repeating any of it.

### Handling

- All four artifacts are private. Share from each page's menu, never by copying the link into public
  places.
- The Strategy Review's investor map (targets, conflicts, do-not-pitch list) and its design-partner
  names are internal. They stay out of the deck and anything public.

### Refreshing a snapshot

Read the artifact in a session (`Artifact` tool, `action: read`); the saved HTML path is in the result.
Copy it over the matching file in `artifacts/`, update its version above, and regenerate the text with
`python3 pitch/artifacts/extract_text.py`.

## Earlier material (August to 11 September 2026)

Kept for reference; superseded where the current set disagrees.

- `LandfallPitchDeck.pptx`, `landfall-investor-pitch.pptx`: earlier decks.
- `LandfallOnePager.pptx`/`.pdf`, `ONE_PAGER_REVISED.md`, `one_pager/`: the one-pager and its revision.
- `LandfallExtendedBrief.pptx`/`.pdf`: the extended brief.
- `INCIDENT_COST_MODEL.md`, `LandfallIncidentCostModel.xlsx`: the incident cost model.
- `VC_PANEL_REVIEW.md`, `ARCHITECTURE_REVIEW.md`: earlier reviews.
- The repo-root `PITCH.md`, `PITCH_SHORT.md`, `PROJECT_GOALS.md`, `MARKET_RESEARCH.md` and
  `COMPETITIVE_LANDSCAPE.md` are the source documents. The Strategy Review lists the places they drift
  from the positioning (section 2) and proposes edits (section 11).
