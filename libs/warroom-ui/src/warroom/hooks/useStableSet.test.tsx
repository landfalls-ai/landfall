// useStableSet (Phase 2 review, finding 12): a Set built anew every render keeps its identity while its members hold.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { sameMembers, useStableSet } from './useStableSet';

describe('sameMembers', () => {
  it('is true for the same members in any order, and for the same or two absent sets', () => {
    expect(sameMembers(new Set([1, 2, 3]), new Set([3, 2, 1]))).toBe(true);
    expect(sameMembers(new Set<number>(), new Set<number>())).toBe(true);
    expect(sameMembers(undefined, undefined)).toBe(true);
    const s = new Set([1]);
    expect(sameMembers(s, s)).toBe(true);
  });

  it('is false when a member differs, the size differs or one side is absent', () => {
    expect(sameMembers(new Set([1, 2]), new Set([1, 3]))).toBe(false);
    expect(sameMembers(new Set([1, 2]), new Set([1, 2, 3]))).toBe(false);
    expect(sameMembers(new Set([1]), undefined)).toBe(false);
    expect(sameMembers(undefined, new Set([1]))).toBe(false);
  });
});

describe('useStableSet', () => {
  it('returns the set it was given on the first render, and undefined for none', () => {
    const seen: Array<ReadonlySet<number> | undefined> = [];
    function Probe({ value }: { value?: Set<number> }): React.ReactElement {
      seen.push(useStableSet(value));
      return <i />;
    }
    const given = new Set([1, 2]);
    renderToStaticMarkup(<Probe value={given} />);
    renderToStaticMarkup(<Probe />);
    expect(seen[0]).toBe(given);
    expect(seen[1]).toBeUndefined();
  });
});
