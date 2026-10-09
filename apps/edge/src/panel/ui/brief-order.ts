// brief-order.ts — the order the brief's sections are presented in
// (Landfall Edge T053/T045; FR-007, US1 AS5).
//
// ⚠️ A NAMED, TESTED CONSTANT RATHER THAN THE ORDER JSX HAPPENS TO BE WRITTEN
// IN. FR-007 is a requirement about ORDER — *"ruled-out lines and existing
// ownership claims are presented BEFORE any unconfirmed hypotheses"* — and the
// cost of getting it wrong is concrete: an investigator joining at minute forty
// who reads a working theory before they read what has been ruled out spends
// the next twenty minutes re-deriving somebody else's dead end, during an
// outage. An ordering that lives only in the sequence of four JSX elements is an
// ordering any refactor can reverse silently, and no test would notice.
//
// ⚠️ AND NOTE THAT `ContextFrame`'s OWN FIELD ORDER IS NOT THIS ORDER. The
// interface declares `established, workingTheory, disproved, open` — a shape
// convenience, not a presentation decision — so a renderer that iterated
// `Object.keys(brief)` would put an unconfirmed working theory ahead of a
// ruled-out line and satisfy no requirement at all. That near-miss is exactly
// why this list exists separately.
//
// The RANKING WITHIN a section is core-api's, not ours: `assembleFrame` already
// orders established facts ahead of working theories server-side, and the daemon
// caches its output opaquely. This is only the order the four sections are
// presented in.

/** The four brief sections, in presentation order. */
export const BRIEF_SECTION_ORDER = [
  'established',
  'disproved',
  'open',
  'workingTheory',
] as const;

export type BriefSectionKey = (typeof BRIEF_SECTION_ORDER)[number];

/** Human labels, kept beside the order so a section cannot be renamed without
 * its position being looked at. */
export const BRIEF_SECTION_LABELS: Record<BriefSectionKey, string> = {
  established: 'Established',
  disproved: 'Ruled out',
  open: 'Open decisions',
  workingTheory: 'Working theories',
};

/** Design-system tone per section. `workingTheory` is deliberately the only
 * cautionary one: an unconfirmed guess should not read like a fact on a screen
 * somebody is scanning under time pressure. */
export const BRIEF_SECTION_TONES: Record<
  BriefSectionKey,
  'success' | 'neutral' | 'accent' | 'warning'
> = {
  established: 'success',
  disproved: 'neutral',
  open: 'accent',
  workingTheory: 'warning',
};
