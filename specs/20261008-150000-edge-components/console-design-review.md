# Landfall console, round 4 review: the real app, approval check

Reviewed 2026-10-09 against `DESIGN-BRIEF.md`, `rounds/3/REVIEW.md`, `rounds/4/RESULTS.md` and "Amendments, real app round 3" in `CONSOLE-SPEC.md`.

Captures read (round 4):
- Desktop dark: console-home, tab-vote (via the light capture), tab-timeline, tab-incidents, tab-people-alice, tab-context, flow-signedout.
- Desktop light: console-home-light, tab-wall-light, tab-lb-light, tab-vote-light, tab-timeline-light, tab-incidents-light, tab-people-light.
- Terminal: console-home, narrow-console-home-mainscreen, tab-wall, tab-lb, tab-people-alice, tab-incidents.
- Measured from the desktop pixels: label heights on Home, Wall and LB (light). I did not re-read the code. I did not open the dark `tab-wall`, `tab-lb`, `tab-people` or the terminal `tab-timeline`, `tab-vote`, `tab-context` and `flow-signedout` captures. The round 4 changes that touch them are the shared label, the keys rule and the terminal wording, which the captures I did read exercise.

## Verdict: APPROVED

Counts: **blocker 0, major 0, minor 0 open, nit 4 (none block).**

Round 4 closes the one major and all six minors from round 3. I rule on the three not-as-asked items below and accept all three. The four nits are new, small, and listed so they are not lost. None of them needs another round.

One thing to put in front of the operator, not hide: the "one button size per surface" rule holds only inside the console pane. The band above the prompt is the engine's own component and draws smaller buttons (see ruling B). I accept that as an engine limit, and the operator can overrule it.

---

## The operator's rules

| Rule | Result | Evidence |
|---|---|---|
| One button size per surface | **Met in the pane. Band differs by engine limit (ruling B).** Every pane Button, with or without a key chip, is the same height on every tab and both themes: switcher chips, `Corroborate`, `Contest…`, `Later`, `Join`, `Brief only`, `Open the room`, `Share as widget`, `Refresh`, `Close`, `Add to my context`. | pixels |
| Every status label one uniform size, not pressable-looking | **Met.** Measured on the light captures: `warning`, `critical`, `4m 10s left`, `healthy 5 of 8`, `5xx 34%`, `SEV2` and `contested` all measure 41 to 42 px at the capture scale (29.5 px displayed), the same as round 3. Each is a tint with a dot and no border or key chip. The word is now ink. | measured, `console-home-light`, `tab-wall-light`, `tab-lb-light` |
| Nothing non-pressable looks like a button | **Met.** The grey quote and name chips are real Buttons. The only filled non-button is the active tab. The Home `4/6` and the Wall stat value are plain text. | pixels |
| One segmented switcher row, pinned | **Met.** One row, never wraps, `▸` plus the fill on every tab, on both themes and on the signed-out state. Title is `Landfall · <full tab>`. | pixels |
| Never start a turn for the person | **Met.** Nothing in the round 4 changes touches a send. `Ask about this` and quotes still draft with `io.fill`. `Add to my context` is a user row, not a turn. | RESULTS, round 3 code check stands |

---

## Round 3 issues, verified in the round 4 pixels

| # | Round 3 sev | Verdict | Note |
|---|---|---|---|
| 1 | major | **Fixed** | State words are ink on a tint with a tone dot. `warning`, `4m 10s left`, `SEV2`, `agent ✓`, `healthy 5 of 8` and `vote waiting 4m 10s` are all readable on the light page (`console-home-light`, `tab-lb-light`, `tab-vote-light`). The Wall stat `4/6` and `WRN` use the dot-plus-ink form (`tab-wall-light`). `ERR` stays red, which round 3 allowed. Dark theme is not worse: the same labels read cleanly on `console-home` and `tab-incidents`. |
| 2 | minor | **Fixed** | Timeline text starts at one x on dark and light (about 1481 at the 2000 px view on every row). The glyph column is one slot. |
| 3 | minor | **Fixed** | Home tile sparklines run to the tile's right edge on both themes. |
| 4 | minor | **Fixed** | Signed out: `Home` active, title `Landfall · Sign in`, the sign-in body with one primary and `Close`. The terminal switcher agrees. |
| 5 | minor | **Fixed** | Terminal person view: `Investigation`, name once, `21:57 ◇ ● contested “Origin pool exhausted in us-east-1”`, key `a: ask about this`. Matches the desktop. |
| 6 | minor | **Fixed, deviation accepted (ruling A)** | Legend `<1%` / `>20%`, caption `Healthy hosts`, `practice` on the meta line, and the status line has no `1 vote awaited` tail on every terminal capture I read. |
| 7 | minor | **Accepted, recorded (ruling B)** | In `CONSOLE-SPEC.md`, item 7, and in RESULTS. |
| 8 | nit | **Fixed** | `Refresh` and `Close` are their own last row on every desktop tab that has keys (LB, Vote, People person view, Timeline, Incidents). |
| 9 | nit | **Fixed** | `was 6 · 1h ago` on the Wall tab. |
| 10 | nit | **Partly fixed, accepted (ruling C)** | |

---

## Rulings on the three not-as-asked items

**A. LB axis times on the caption, not at the strip's ends (terminal): accepted.**
- The point of round 3 minor 6 was that the terminal and desktop read as one design. The desktop already carries the first minute on the caption (`5xx per target group, last 36 minutes, since 21:38Z`), and the terminal now says the same (`… since 21:30Z`). The floating axis row that collided with nothing and meant nothing is gone.
- The stated reason is real: the terminal draws every target group in one Raster, so text cannot share its rows. Moving the times would need a second raster per row, which is more complexity than a caption deserves.
- The legend, caption and `Healthy hosts` now read the same on both surfaces.

**B. Band Button size is an engine limit: accepted, with the operator's rule named.**
- The band is the engine's own `AbovePrompt` component. The mod passes it Buttons and has no size, density or padding prop. RESULTS lists `ButtonProps` as `key label hotkey action plain dimColor variant role autoFocus onPress hover`, and I could not re-check that list here, because the engine's type definitions are not in the review folder. I accept the fixer's recorded list, and the round 3 condition is met: it is in the spec (item 7) and in RESULTS.
- In the capture the band's buttons (`Corroborate 5`, `Catch up 1`) are visibly smaller than the pane's. The band is the quieter surface and the smaller size suits it.
- The mod does not own that size. If the operator reads "one button size per surface" as including the band, the fix is an engine request for a size prop. It is not a mod change, and it should not hold this approval.

**C. Long incident titles still clip: accepted as a nit.**
- On `tab-incidents` the titles end `Landfall 168 · cloudfront-5x…`, `Landfall 170 · checkout-db-fail…` and `Landfall 171 · cache-stampe…`. The room number and the first word survive in every case, and that is what tells rooms apart. `Landfall 169 · eu-west-1 latency` fits in full. The age moved to the meta line, as asked.
- If someone wants it fully solved, let the title wrap to two lines and put the status label on the meta line. That is optional and does not block.

---

## Nits (new, none blocking)

1. **Nit, desktop, Home vs Wall, `console-home.png`, `tab-wall-light.png`.** The `Healthy origins` stat reads `4/6` with no dot on Home but `● 4/6` with a dot on the Wall. Use one form. The Wall's dot form is the one the spec describes.
2. **Nit, desktop, Wall, `tab-wall-light.png`.** Card titles start about 6 px to the right of the card's value and chart rows (`Healthy origins` at x 1373, `4/6` at x 1367; the `Requests per minute` and `Logs` cards the same). Home tiles align them. Give the Wall titles the same left edge as the values, putting the `▸` marker, where there is one, in the gutter.
3. **Nit, terminal vs desktop, switcher.** The terminal shows counts on `People 4` and `Timeline 3` as well as `Vote 1`. The desktop shows only Vote's. Pick one: Vote only is the quieter choice, and it is what the spec says.
4. **Nit, desktop, Vote, `tab-vote-light.png`.** The positions ring is about 52 px on the Vote tab and about 28 px on Home. Use the Home size on both.

---

## What is good (do not regress)

- State labels: tinted, dot in the tone, word in ink, one height, on both themes and on every tab.
- Switcher: one row, `▸` plus fill, the full tab name in the title, signed-out lands on Home.
- Timeline: one x for the text on every row, one glyph slot.
- Light theme as a whole: the captures are as calm as the dark ones. Charts, tints and the black primary all hold up.
- People: four cards, each with its button, the person view reading one finding per row with the label first.
- LB: aligned instance slots, one legend row, `Healthy hosts`, caption with the since-time, the same on both surfaces.
- Keys: `Refresh` and `Close` always the last row, and the primary action first and filled.
- Terminal Home on a narrow screen: Vote, People, `More in Wall, Load balancers and Timeline.` and keys, nothing cut.
- Status line with the ask first, no emoji, no `1 vote awaited` tail.
