// RailIcons — the rail's navigation iconography.
//
// ── WHY THESE EXIST ───────────────────────────────────────────────────────
//
// The rail used to render its destinations as bare Unicode glyphs
// (`⌂ ⚠ ⇄ ⚙ ◈`). Those are five characters from five different Unicode blocks,
// resolved from whatever font on the user's machine happens to carry each one
// — so they arrive at five different optical weights and cap heights, and on
// macOS `⚠` and `⚙` are liable to be substituted from the emoji font and land
// as full-color pictographs in an otherwise monochrome rail. That is the
// mismatch this replaces: not "the wrong symbols" but "no shared drawing".
//
// Before adding these, the rest of `apps/web/src/ds` was checked for an
// existing icon primitive to reuse. There is none: the design system draws its
// marks either as CSS shapes (`.ds-dot`), as typographic monograms
// (`UserIcon`, `SourceBadge`, `.rail-org`), or as single characters
// (`AgentMark`'s ✦). `Sparkline.tsx` is the only inline SVG in the whole app,
// and it is a chart, not an icon. So there was nothing to extend — these are
// drawn to match the system's *existing line language* instead: a single
// 1.5px `currentColor` stroke on a 20x20 box, no fills, round caps and joins,
// which is the same weight as the hairline borders and 1px rules the rest of
// the product UI is built from, and inherits the rail's own active/hover
// colors for free.
//
// Deliberately scoped to the rail rather than promoted into `ds/`: one
// consumer is not yet a design-system primitive. If a second surface needs
// icons, this file is the thing to move and generalize — not to copy.
//
// ── INCIDENTS AND THE SECOND BRAIN ARE DRAWN TOO ──────────────────────────
//
// For a while Incidents carried a crop of Beacon's sprite and the memory page a
// crop of Grandbo's. The operator asked for both to go (2026-10-02): the rail
// names destinations, it does not introduce characters. So both are now drawn
// in the same line language as the rest: a pulse for Incidents (something is
// happening, look), and a hub with three thoughts for the company second brain
// (the same shape its page draws as a mind map).
import React from 'react';

/** Shared geometry. Every icon is one 20x20 stroked box, no fills. */
function Glyph({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <svg
      className="rail-icon"
      viewBox="0 0 20 20"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function HomeIcon(): React.ReactElement {
  return (
    <Glyph>
      <path d="M3 9.6 10 3.8l7 5.8" />
      <path d="M5.4 8.4v7.8h9.2V8.4" />
    </Glyph>
  );
}

/** Incidents: a pulse. Not a warning triangle (every product's hazard sign). */
export function IncidentsIcon(): React.ReactElement {
  return (
    <Glyph>
      <path d="M2.8 10.4h3.4l1.9-5 3.3 9.6 2-4.6h3.8" />
    </Glyph>
  );
}

/** On-call: a clock face, for who is on call now (specs/20261017-130858-native-oncall). */
export function OnCallIcon(): React.ReactElement {
  return (
    <Glyph>
      <circle cx="10" cy="10" r="6.6" />
      <path d="M10 6.2V10l2.6 1.8" />
    </Glyph>
  );
}

/** Company second brain: a hub and three connected thoughts, the page's own mind map in miniature. */
export function SecondBrainIcon(): React.ReactElement {
  return (
    <Glyph>
      <circle cx="10" cy="10" r="2.4" />
      <circle cx="4.4" cy="5.2" r="1.5" />
      <circle cx="15.8" cy="5.6" r="1.5" />
      <circle cx="13.4" cy="15.8" r="1.5" />
      <path d="M8.2 8.4 5.5 6.2" />
      <path d="M12 8.6l2.6-2" />
      <path d="M11.1 12.2l1.6 2.3" />
    </Glyph>
  );
}

/** Integrations — the two-way exchange the old `⇄` meant: data in, data out. */
export function IntegrationsIcon(): React.ReactElement {
  return (
    <Glyph>
      <path d="M4 7.4h11" />
      <path d="m12.6 5 2.4 2.4-2.4 2.4" />
      <path d="M16 12.6H5" />
      <path d="m7.4 10.2-2.4 2.4 2.4 2.4" />
    </Glyph>
  );
}

/**
 * Settings — sliders, not a gear.
 *
 * A gear is the more conventional signifier, but an 8-tooth gear at 20px with
 * a 1.5px stroke collapses into a blob, and legibility at rail size is the
 * actual complaint being fixed here. Sliders also describe what this screen
 * literally is: a panel of toggles and fields (guest join, admission gate,
 * members, SSO, billing, workflows, Beacon).
 */
/** Architecture map — three nodes and their edges, not a literal map/pin: the
 * destination is a dependency graph, not a place. */
export function ArchitectureIcon(): React.ReactElement {
  return (
    <Glyph>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="14.5" cy="5.5" r="2.2" />
      <circle cx="8.5" cy="14.5" r="2.2" />
      <path d="M7.8 7.2 12.6 6" />
      <path d="M6.6 8.1 8.1 12.5" />
    </Glyph>
  );
}

export function SettingsIcon(): React.ReactElement {
  return (
    <Glyph>
      <path d="M3.6 6h12.8" />
      <path d="M3.6 10h12.8" />
      <path d="M3.6 14h12.8" />
      <circle cx="7.6" cy="6" r="1.8" />
      <circle cx="12.8" cy="10" r="1.8" />
      <circle cx="6.8" cy="14" r="1.8" />
    </Glyph>
  );
}

/** More (specs/20261018-ui-overhaul, T031): three dots, the phone bar's fourth item. Round caps on zero-length strokes draw the dots. */
export function MoreIcon(): React.ReactElement {
  return (
    <Glyph>
      <path d="M4.6 10h.01M10 10h.01M15.4 10h.01" strokeWidth="2.8" />
    </Glyph>
  );
}
