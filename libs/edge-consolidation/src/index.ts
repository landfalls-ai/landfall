// @landfall/edge-consolidation — actor model + timeline projections for
// consolidating multiple members' edge agents into one shared incident room
// (feature 006). Pure TS: no NestJS, no DB, no transport — the core semantics
// are functions over the event log, so they are exhaustively unit-testable.
export * from './types';
export * from './events';
export * from './projections';
// Landfall Edge T051: the `line.*` family and its fold. Here rather than in
// core-api because it has TWO consumers that must not disagree about who holds
// a line — the arbitrating service and the offline Edge panel. See the file's
// own header.
//
// ⚠️ NAMED EXPORTS, NOT `export *`. `LINE_CLAIM_STATES` and `RELEASE_REASONS`
// also exist in `libs/contracts`' `edge-decisions.ts`, where they are the WIRE
// contract (zod enums the server validates a request body against); these are
// the PROJECTION's vocabulary. Listing them explicitly makes the overlap visible
// to anyone reading this barrel, and `line-claims.spec.ts` asserts the two agree
// rather than leaving it to be noticed.
export {
  LINE_EVENT_TYPES,
  LINE_CLAIM_STATES,
  RELEASE_REASONS,
  RULE_OUT_BASES,
  projectLineClaims,
  projectRuledOutLines,
  ruledOutLineKeys,
  heldLines,
  linesHeldBy,
  type LineEventType,
  type LineClaimState,
  type ReleaseReason,
  type LineClaimEntry,
  type RuleOutBasis,
  type RuledOutLine,
} from './line-claims';
// Landfall Edge T182/T183/T184: the post-incident record's `ruledOut` and
// `ownership` sections, and FR-006's validity window underneath both. Here
// rather than in `libs/scribe` for the reason `postmortem.ts:244-248` already
// records for features 029/034 — the section builder belongs to the lib that
// owns the domain, and `line.*` is owned here. `libs/scribe` imports these and
// folds them; it never re-derives them.
export * from './validity-window';
export * from './ruled-out-section';
export * from './ownership-section';
