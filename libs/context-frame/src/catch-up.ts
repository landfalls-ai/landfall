// catch-up.ts — the pure fold from a FrameBrief to a CatchUpView
// (specs/20261017-103618-handoff-brief, contracts/catch-up-view.md rules 1-6).
//
// Nothing here reads a clock, a database or the timeline. The brief it folds has
// ALREADY had quarantined content removed and its established/working-theory
// classification decided (assembleFrame), so this adds no source of items of its
// own: it only chooses a section, orders, bounds and flattens to one line.
import type { AwaitingDecisionItem, CatchUpItem, CatchUpSection, CatchUpView, FrameBrief, FrameBriefItem } from './types';

export const CATCH_UP_DEFAULT_LIMIT = 5;
export const CATCH_UP_MAX_TEXT = 240;

/** `FrameBriefItem.basis` values that mean a remediation was carried out
 * outside Landfall (`remediation-executed` is the historical spelling). */
const APPLIED_BASES: ReadonlySet<string> = new Set(['remediation-applied-externally', 'remediation-executed']);

export interface BuildCatchUpOptions {
  audience: 'room' | 'external';
  /** Omitted in the agent copy. */
  incidentLabel?: string;
  title: string | null;
  asOf: string;
  asOfSeq: number;
  /** Responders paged and not yet joined. `undefined` means the caller cannot
   * see join states (the agent copy): `pagesIncluded` is then false. */
  pages?: Array<{ displayName: string; pagedAt?: string }>;
  limit?: number;
  /** Agent copy: items carry only `seq`, `kind` and `text`. */
  compact?: boolean;
}

/** One line, whitespace collapsed, at most CATCH_UP_MAX_TEXT characters. */
function oneLine(raw: string): string {
  const flat = raw.replace(/\s+/g, ' ').trim();
  return flat.length <= CATCH_UP_MAX_TEXT ? flat : `${flat.slice(0, CATCH_UP_MAX_TEXT - 1).trimEnd()}…`;
}

/** Newest first by seq; `seq: -1` (remediation, no event of its own) after every
 * seq-bearing item; page items (`seq: null`) last. Stable for equal seqs. */
function section(items: CatchUpItem[], limit: number): CatchUpSection {
  const ordered = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ra = a.item.seq === null ? -2 : a.item.seq < 0 ? -1 : 1;
      const rb = b.item.seq === null ? -2 : b.item.seq < 0 ? -1 : 1;
      if (ra !== rb) return rb - ra;
      if (ra === 1 && a.item.seq !== b.item.seq) return (b.item.seq as number) - (a.item.seq as number);
      return a.index - b.index;
    })
    .map((x) => x.item);
  return { items: ordered.slice(0, limit), more: Math.max(0, ordered.length - limit) };
}

export function buildCatchUp(brief: FrameBrief, opts: BuildCatchUpOptions): CatchUpView {
  const limit = opts.limit ?? CATCH_UP_DEFAULT_LIMIT;
  const toItem = (src: FrameBriefItem | AwaitingDecisionItem, kind: CatchUpItem['kind'], text: string): CatchUpItem =>
    opts.compact ? { seq: src.seq, kind, text: oneLine(text) } : { seq: src.seq, text: oneLine(text), by: src.by, kind };

  const known = brief.established.map((i) => toItem(i, 'established', i.statement));

  const tried: CatchUpItem[] = brief.disproved.map((i) => toItem(i, 'ruled-out', i.statement));
  const pending: CatchUpItem[] = [];
  for (const i of brief.open) {
    if (APPLIED_BASES.has(i.basis)) tried.push(toItem(i, 'applied', i.statement));
    else pending.push(toItem(i, i.basis.startsWith('remediation-') ? 'suggested' : 'awaiting-corroboration', i.statement));
  }
  // A working theory is never established. The room may see it, marked
  // unconfirmed; a message that leaves the product never carries one, not
  // even as the finding the room is still voting on (the same claim).
  const theorySeqs = new Set(brief.workingTheory.map((w) => w.seq));
  for (const d of brief.awaitingDecision) {
    if (opts.audience === 'external' && d.kind === 'finding' && theorySeqs.has(d.seq)) continue;
    pending.push(toItem(d, 'decision', d.statement));
  }
  // A claim already awaiting the room's decision is listed once, as that
  // decision, not a second time as the same unconfirmed theory.
  if (opts.audience === 'room') {
    const awaiting = new Set(brief.awaitingDecision.map((d) => d.seq));
    for (const w of brief.workingTheory) if (!awaiting.has(w.seq)) pending.push(toItem(w, 'unconfirmed', w.statement));
  }

  const pageItems: CatchUpItem[] = (opts.pages ?? [])
    .slice()
    .sort((a, b) => (b.pagedAt ?? '').localeCompare(a.pagedAt ?? '') || a.displayName.localeCompare(b.displayName))
    .map((p) => ({
      seq: null,
      kind: 'unacked-page' as const,
      text: oneLine(`${p.displayName} was paged and has not joined yet`),
      ...(opts.compact ? {} : { by: p.displayName }),
    }));

  const knownS = section(known, limit);
  const triedS = section(tried, limit);
  // Pages sort last within Pending; they are ordered above and survive `section`
  // in that order because their rank is lowest.
  const pendingS = section([...pending, ...pageItems], limit);

  return {
    ...(opts.incidentLabel !== undefined ? { incidentLabel: opts.incidentLabel } : {}),
    title: opts.title,
    asOf: opts.asOf,
    asOfSeq: opts.asOfSeq,
    audience: opts.audience,
    known: knownS,
    tried: triedS,
    pending: pendingS,
    pagesIncluded: opts.pages !== undefined,
    empty: [knownS, triedS, pendingS].every((s) => s.items.length === 0 && s.more === 0),
  };
}
