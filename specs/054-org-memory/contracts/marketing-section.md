# Contract: marketing-site representation (Story 8)

Not an API — a content/design contract for `apps/marketing`, whose independent design system
(`apps/marketing/src/ds/`) already covers everything this needs.

**Placement**: a new `<section className="lf-section">` in `apps/marketing/src/App.tsx`, inserted in the
page's existing storm→shore progression (between "Meet Beacon" and "Four stages, storm to shore" reads best
narratively, but exact placement is a copy-editing call, not a spec-level requirement).

**Structure** — copies the site's existing single-capability deep-dive template verbatim (the one already
used for the vetting/029 section), satisfying FR-019/FR-020's "no new visual language, matches existing
voice" requirement by construction:

```
eyebrow label
  → metaphor headline (nautical voice, matches site convention)
  → one intro paragraph (plain-language translation of the metaphor to the actual mechanism)
  → lf-grid-4 of numbered Cards ("Step 01"…"04" or similar), each: bold title + one-sentence body
  → closing note paragraph stating the payoff plainly
```

**Reused primitives only** (no new ones introduced — this is the literal check FR-019 requires): `Card`,
`lf-eyebrow`, `lf-h2`, `lf-intro`, `lf-grid-4`, `lf-card-title`, `lf-card-body`, alternating
`lf-section--sea`/`lf-section--sky` background per the page's existing gradient progression. No icon/sprite
is required (the vetting section this mirrors has none); no diagram or screenshot, matching every other
capability section on the site (R15 — this site's established "how it works" pattern is a numbered card
grid, never a technical diagram).

**Voice check** (FR-020, verified against actual quoted copy in `research.md` R15's grounding): short,
declarative sentences; nautical metaphor in the headline, translated to the literal mechanism in the very
next sentence; third-person description of "the crew"/"the room," not second-person feature-speak; concrete,
specific detail preferred over abstract claims (the site's existing sections cite fabricated-but-specific
numbers and mechanisms rather than saying e.g. "powerful investigation tools").

**Not required**: adding the section to `SECTION_IDS` (the `landing.section_viewed` PostHog funnel, feature
038) — optional, only relevant if this section should be tracked as its own funnel step.

**Explicitly out of scope**: any change to `apps/landing` (confirmed to have no sections to extend — R15).
