// ruled-out-section.ts — the post-incident record's `ruledOut` section
// (Landfall Edge T182; US7 AS1/AS3, FR-006/FR-049).
//
// ⚠️ IT LIVES HERE AND NOT IN `libs/scribe/src/postmortem.ts`, AND THAT IS THE
// 029/034/113 PRECEDENT RATHER THAN A PREFERENCE. `postmortem.ts:244-248` says
// it in its own words for the two sections that came before this one: the domain
// logic *"lives in @landfall/vetting (single source of truth); here we only note
// that vetting activity occurred"*. `line.ruled_out` and `LineClaim` are owned by
// `line-claims.ts`, in this package — so the builder is here, `postmortem.ts`
// imports it, and `libs/scribe/src/types.ts` re-exports the section type. A
// second fold of `line.*` inside scribe would be a second answer to "what did
// the room rule out", and the arbitration's whole point is that there is one.
//
// ⚠️ tasks.md T182 NAMES `libs/context-frame/src/ruled-out-section.ts`. That path
// is stale and the SENTENCE BESIDE IT is the binding half: *"Built in the lib
// owning `LineClaim`/`line.ruled_out`"*. That lib is this one —
// `libs/edge-consolidation/src/line-claims.ts` declares `LINE_EVENT_TYPES`,
// `LineClaimEntry` and `projectRuledOutLines`; `libs/context-frame` only
// CONSUMES them (`brief.ts`, `route.ts`). Putting the builder where the tasks
// file pointed would have inverted the dependency and split the `line.*`
// vocabulary across two packages.
//
// ── WHAT FR-006 ACTUALLY DEMANDS HERE, AND WHAT IT DOES NOT ────────────────
//
// US7 AS3 is about *a fact that was true only for part of the incident*. For a
// ruled-out line there are two candidate facts and only one of them is bounded:
//
//   • **The line was an open line of investigation.** TRUE ONLY FOR PART OF THE
//     INCIDENT — from the first time somebody claimed it to the moment it was
//     ruled out. This is `pursued`, it is closed by construction, and it is the
//     window US7 AS3 is asking for.
//   • **The ruling holds.** Open-ended: nothing in this codebase retracts a
//     `line.ruled_out` (`projectRuledOutLines` is FIRST-WINS on purpose — *"the
//     moment it was disproven is the fact worth keeping"*). So `ruling` is
//     reported with `open: true` and its start, and never dressed up as bounded.
//
// ⚠️ A RE-CLAIM AFTER A RULE-OUT IS RECORDED, NOT INTERPRETED. Somebody claiming
// a ruled-out line again is a real and interesting fact — the room went back to
// it — but it is NOT a retraction of the ruling, and deriving "the ruling stopped
// holding" from it would put a conclusion on the permanent record that nobody
// reached. It is reported as `reclaimedAtSeq` beside an open `ruling`, and a
// reader draws their own inference.

import { projectLineClaims, projectRuledOutLines, type RuleOutBasis } from './line-claims';
import type { EdgeTimelineEvent } from './types';
import { validityWindow, type ValidityWindow } from './validity-window';

/** One ruled-out line, with the windows FR-006 requires. */
export interface RuledOutEntry {
  lineKey: string;
  /** The human-readable label the line was claimed under, when it was claimed at
   * all. A `proposal-rejected` rule-out may name a line nobody ever held. */
  label?: string;
  /** What was ruled out, in words a reader can check — never the bare key. */
  statement: string;
  /** DISPLAY NAME, never a raw actor id (`libs/vetting/src/appendix.ts`'s rule). */
  ruledOutBy: string;
  /** Whether a person concluded it or a rejecting vote did. */
  basis: RuleOutBasis;
  ruledOutAtSeq: number;
  ruledOutAt?: string;
  /**
   * FR-006 / US7 AS3: the window during which this line was an OPEN line of
   * investigation — first claim → rule-out. ABSENT when nobody ever claimed it,
   * because a window with an invented start is worse than no window.
   */
  pursued?: ValidityWindow;
  /** The window during which the ruling has held. Open by construction — see
   * this file's header. */
  ruling: ValidityWindow;
  /** Present when the line was claimed AGAIN after being ruled out. Recorded,
   * never interpreted as a retraction. */
  reclaimedAtSeq?: number;
}

/**
 * The `ruledOut` section folded into the post-incident record.
 *
 * Mirrors the shipped optional sections' shape: an explicit note when empty
 * rather than a bare `[]` a reader has to interpret (FR-016/FR-035's discipline,
 * applied to a third section).
 */
export interface RuledOutSection {
  entries: RuledOutEntry[];
  /** States "Nothing was ruled out." when `entries` is empty. */
  note?: string;
}

const EMPTY_NOTE = 'Nothing was ruled out.';

/**
 * Build the `ruledOut` section. PURE AND TOTAL — no input throws, and the same
 * events always produce the same section (Principle IV; `postmortem.ts`'s
 * whole-object determinism assertion folds this in).
 */
export function buildRuledOutSection(events: readonly EdgeTimelineEvent[]): RuledOutSection {
  const ruled = projectRuledOutLines(events ?? []);
  if (ruled.length === 0) return { entries: [], note: EMPTY_NOTE };

  const claims = projectLineClaims(events ?? []);
  // `occurredAt` by seq, so a window can carry a time of day without any of the
  // projections having to grow a timestamp field they do not otherwise need.
  const atBySeq = new Map<number, string>();
  for (const e of events ?? []) {
    if (typeof e?.seq === 'number' && e.occurredAt) atBySeq.set(e.seq, e.occurredAt);
  }
  const point = (seq: number) => ({ seq, ...(atBySeq.has(seq) ? { at: atBySeq.get(seq) } : {}) });

  const entries = ruled.map((r) => {
    const forLine = claims.filter((c) => c.lineKey === r.lineKey);
    const before = forLine.filter((c) => c.claimedAtSeq <= r.seq);
    const first = before[0];
    const reclaimed = forLine.find((c) => c.claimedAtSeq > r.seq);
    return {
      lineKey: r.lineKey,
      ...(first?.label ? { label: first.label } : {}),
      statement: r.statement,
      ruledOutBy: r.by,
      basis: r.basis,
      ruledOutAtSeq: r.seq,
      ...(r.ruledOutAt ? { ruledOutAt: r.ruledOutAt } : {}),
      ...(first ? { pursued: validityWindow(point(first.claimedAtSeq), point(r.seq)) } : {}),
      ruling: validityWindow(point(r.seq)),
      ...(reclaimed ? { reclaimedAtSeq: reclaimed.claimedAtSeq } : {}),
    } satisfies RuledOutEntry;
  });

  return { entries };
}
