# Investor Materials: Outcome

*Text extraction of `pitch/artifacts/2026-09-28-investor-materials-outcome.html`, the snapshot of record. Same words, markdown layout; diagrams appear as their accessible descriptions. Regenerate with `python3 pitch/artifacts/extract_text.py`.*

*Landfall · 28 September 2026*

## Investor Materials: Outcome

What the deck, the pilot review loop and today's checks produced, in one page: the three finished documents, the two-harness run on production, the one product decision still open, and the inputs only the founder can supply.

### The three documents

[Investor deck15 core slides, 10 appendix. Reviewed by six independent readers and fixed twice.](https://claude.ai/artifact/UqrBcHs3gxXi8Xs9EjQjtq)
[Investor Q&A148 questions the review raised, answered in the founder's voice, searchable.](https://claude.ai/artifact/JyZTVG5RzuhwUoP8yEseZm)
[Strategy reviewThe market, investor, design-partner and site analysis the deck is built on.](https://claude.ai/artifact/3AUUEk5mxUEasXbAWMbotY)

All three are private. Share from each page's menu before sending a link.

### What changed today

#### Round terms

Rewritten as one pre-seed round to seed: a $2M post-money SAFE, lead open, cap set with the lead, closing in stages so the Israel Innovation Authority can match the first stage. The old two-close structure and its $8M–$10M / $12M–$15M caps are gone from both documents.

#### Founder record

Replaced with your actual LinkedIn history: founding platform architect at esh (eOS), the NOC built from zero, the SWIFT CSP audit, then Nayax and PayK. The placeholder "Founder, full name on the first call" is gone.

#### Production evidence

161 incident rooms opened on production since August, read live from the account. On 28 Sep, Claude Code joined a real open alert and staged a real finding: a host stall traced from CloudWatch logs. The deck says exactly that, and no more.

#### Independent review

Six reviewers (two VC personas, a diligence check, a deck-vs-Q&A consistency pass, a voice auditor, a product-truth check against the code) found 28 deck fixes and 81 Q&A rewrites, all applied and re-verified.

### Two-harness run, 28 September

Room #160 on production, a real `OtelCollectorInternalDown` alert. [passed]

1. Claude Code traced a host-wide stall (26 Sep, about 02:09 to 03:20 UTC) from CloudWatch Logs and staged it as claim #11.

2. Codex CLI joined the same room, checked the same logs independently, and staged claim #15 in support.

3. A vote from your jhonny account did not count, because the owner can't corroborate their own agent's finding. That is the rule working as designed.

4. pickjonathan@gmail.com, invited as a responder, corroborated claim #11. The server answered `202 admitted` and recorded "corroborated by pickjonathan (member)". This is the first admitted finding on production.

5. Codex joined again with a fresh link. Its brief listed the finding under *Established*, with nothing copied or pasted.

**What it proves.** Staging, owner exclusion, admission and delivery to another vendor's harness all work on production. **What it doesn't.** Both harnesses and both accounts were yours. The deck now says exactly that, and "two responders" stays the first pilot.

#### Product gaps it surfaced

- [security] The CLI sign-in page (`/cli-auth`) approves for whoever is signed in to that browser window, with no confirmation click. A link opened in the wrong window quietly signs the CLI in as that account.

- [attribution] Claude Code and Codex on one laptop got the same agent instance ID, so the room shows them as one agent.

- [brief] The brief doesn't say who corroborated a finding. Codex guessed, and credited the wrong claim.

- [updates] The admission reached Codex through its hook, but `get_updates` then reported nothing new. This is the same gap recorded on 13 Sep.

- [api] Asking for a share link with an invalid incident ID returns 500, not 400 or 404.

- [ui] A corroboration you made in the browser recorded nothing on the server. It most likely came from the jhonny window, and the page gave no clear signal that it didn't count.

### One decision still open

**Beacon's own findings skip the admission gate.** The deck says every finding is staged before another agent sees it. At the current commit, a harness's findings are staged, but Beacon's are not: `diagnosis.service.ts:835` and `:873` post Beacon's findings and hypotheses straight to every agent, with no gate. A technical diligence call would find this fast, and it sits at the center of the deck's main claim.

Two ways to close it:

1. **Fix the product (recommended).** Route Beacon's findings through the same gate a harness's go through. One focused change in core-api, shipped as a normal spec and PR.

2. **Qualify the deck.** Reword the three slides that claim universal staging. Honest, but weakens the pitch.

Say which way to go and I will do it.

### Waiting on you

1A second real person for the next run. The 28 Sep run used your two accounts, so it proves the mechanics but not that two people trust each other's findings. One teammate on their own laptop, with their own harness, corroborating on the Context tab, is what slide 6 needs.

2Your full-time date on Landfall. LinkedIn still shows esh as your current role, and the deck needs a date once you have one.

20 further items (round lead, burn detail, SOC 2 timing, advisor names, and the rest) are listed with their reasons in the Q&A page under "Operator inputs."

Built from six independent review passes across two rounds, cross-checked against the working code at commit 7a132e9a and a read-only query of production. Nothing in the repository was changed. On production, the two-harness run added claims #11 and #15 to room #160, an invitation for pickjonathan@gmail.com (responder), and one corroboration.
