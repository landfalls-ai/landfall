// shadowBadge.test.ts — #253, the web half of admission shadow mode.
//
// The badge has one way to be actively harmful: painting "would be held in
// staging" on a row while the gate is actually ENFORCING. In that state the
// sentence is false twice over — the claim it names is not in the feed at all,
// and the rows that ARE in the feed have all earned admission. So the gating is
// on `mode === 'shadow'` and nothing else, and that is what this asserts.
import { shadowExcludedFrom } from './shadowBadge';

describe('#253 — the feed badges would-be exclusions only in shadow', () => {
  it('badges the reported seqs when the organization is in shadow', () => {
    expect([...shadowExcludedFrom({ mode: 'shadow', wouldExcludeSeqs: [3, 7] })]).toEqual([3, 7]);
  });

  it('badges nothing when the gate is OFF', () => {
    expect(shadowExcludedFrom({ mode: 'off', wouldExcludeSeqs: [] }).size).toBe(0);
  });

  it('badges nothing when the gate is ENFORCING — the rows are genuinely held, not "would be"', () => {
    // Defence in depth: the server sends an empty set when enforcing, and the
    // client would still badge nothing if it ever stopped doing so.
    expect(shadowExcludedFrom({ mode: 'on', wouldExcludeSeqs: [3, 7] }).size).toBe(0);
  });

  it('badges nothing when the server predates shadow mode and sends no fields at all', () => {
    expect(shadowExcludedFrom({}).size).toBe(0);
    expect(shadowExcludedFrom({ mode: 'shadow' }).size).toBe(0);
  });
});
