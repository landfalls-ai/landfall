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
  2. nothing enters the shared context until it is admitted;
  3. approved updates go out to Slack and Teams, and managers read status without interrupting anyone.
- **Never say "replaces"** or imply inbound Slack or Zoom exists. Slack and Teams are outbound and off per
  organization by default. There is no Zoom or Meet integration. Slack inbound is planned for January 2027.
- **Differentiators that survived review:**
  - the admission gate (agents vote too, humans carry more weight, a human override always wins);
  - many responders' own harnesses in one attributed room;
  - the postmortem headline built from admitted findings;
  - memory written only after a human accepts;
  - being complementary to AI SREs by construction;
  - the neutral bridge, but only as a bundle with the first two.
  - Manager status alone is table stakes.
- **Suggest only.** Landfall never approves or executes a change.
- **The field story is anonymized** ("a large Israeli company") and is never named.

### Open decision recorded in the Outcome page

Beacon's own findings skip the admission gate (`diagnosis.service.ts:835` and `:873` at 7a132e9a). The
deck claims every finding is staged. The page recommends fixing the product, not qualifying the deck.
Check the code before repeating either claim.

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
