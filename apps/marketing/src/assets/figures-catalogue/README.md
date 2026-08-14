# Figures catalogue

Candidate marketing illustrations, held here on purpose, **not wired into
`App.tsx` or any page**. Nothing in this directory is imported by any
component — verified with `grep` before every commit that touches it. This
is a holding area while final placement is decided, not a live asset
pipeline.

All pieces use the same technique as every sprite in `../sprites/`: one
`<rect>` per pixel, `shape-rendering="crispEdges"`, flat fills only, colors
drawn exclusively from `../../ds/tokens.css`. Built with Fable 5, iterated
through multiple rounds of render-and-inspect revision rather than shipped
on a first draft (see each file's design history below).

## Characters

- **`grandbo.svg`** (`viewBox="0 0 44 78"`) — "Grandbo" (grandma + Rambo):
  white bun with a yellow knitting needle through it, round glasses, a red
  Rambo-style headband knotted at the temple, tactical vest with a red
  chest patch over a teal cardigan, arms akimbo, polka-dot skirt, combat
  boots. Round 2 of 2: round 1 lacked the headband and read as warm/amused
  rather than "nice but a bit more aggressive"; round 2 doubled the pixel
  resolution and reworked the face (narrowed eyes, firmer mouth).
  Suggested fit, not yet decided: the org-memory section ("the org
  remembers what already went wrong and gives good advice") — Grandbo as
  the personification of institutional memory.

- **`storm-defiant-sailor.svg`** (`viewBox="0 0 52 78"`) — an original
  character (not modeled on or named after any existing copyrighted
  character): a sailor lashed to the ship's mast in a storm, one arm
  pinned by rope, the other raised in a defiant fist, wind-blown hair and
  beard, gritted-teeth grin. Captures "unafraid of the storm" as a generic
  maritime archetype. Placement not yet decided — candidates discussed:
  the hero section, or the "Triggered" stage icon.

## Maps

Three treasure-map illustrations sharing one base (parchment ground, ink
chart border, compass rose, a small decorative island, a destination
island with an X, dolphins, reef/coral clusters, a sea-serpent flourish).
Built as a matched set so swapping between them mid-scroll reads as "the
same chart," not three unrelated images.

- **`map-fragmented.svg`** — five separately-colored ships on tangled,
  crossing routes, all converging on the same X with zero coordination.
  For the "problem" section's "today" state.
- **`map-together.svg`** — the same five colors now as crew aboard one
  ship, following a single confident route to the X. For the "problem"
  section's "with Landfall" state.
- **`map-reef-route.svg`** — one ship following a route that bends around
  charted rock and skull-and-crossbones hazards instead of sailing over
  them blind. For the org-memory section ("the chart remembers every
  reef").

Design history: went through several rounds based on review — an initial
gold sand-beach band and a Beacon-mascot landmark on the destination
island were both tried and then explicitly removed (Beacon surgically,
by exact pixel-footprint match against `beacon-mascot.svg`, since he'd
been composited in verbatim; the sand by a full repaint of every
`--watch` pixel back to plain `--shore` green). Dolphins, extra reef
clusters, and the sea-serpent were added in the same round the sand came
out, each placement validated against every ship/route/ring/text
position across all three files before landing.

## What's deliberately NOT here

`../sprites/scene-fragmented.svg` / `scene-shared-room.svg` (a full
pirate-crew illustration) shipped to `dev` briefly (PR #1933) and was
reverted after review — it read as a poor fit for the site's design
system once live, not just in isolation. Not carried into this catalogue;
if it's wanted again it's recoverable from git history
(`9114292d0913c1687729a34afc4c78f16a67c99a`). `../sprites/fleet-scattered.svg`
/ `fleet-together.svg` / `chart-reef-route.svg` were a mechanical (non-Fable)
recolor of the existing ship icon, tried as a lower-risk middle ground
before the maps direction was chosen; superseded by the maps above and
left in place unused rather than deleted, since they were never wired
into any page either.
