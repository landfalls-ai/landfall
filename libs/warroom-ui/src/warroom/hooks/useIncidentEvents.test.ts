// useIncidentEvents.test.ts — the paging half of the timeline (feature
// 20260921-101054, FR-020): an older page merges under the cache by seq, a
// full page means more may exist, and a real row replaces a pending echo of
// the same seq no matter which direction it arrived from.
import type { IncidentEvent } from '../../api/incidents';
import {
  EVENTS_PAGE_LIMIT,
  firstSeqOf,
  mergeEvents,
  mergeOlder,
  pageHasOlder,
} from './eventsPolling';
import { eventsKey, eventsPageKey } from './useIncidentEvents';

const ev = (seq: number, extra: Partial<IncidentEvent> = {}): IncidentEvent => ({
  seq,
  type: 'chat.message',
  payload: {},
  ...extra,
});

describe('mergeOlder', () => {
  it('prepends an older page, deduped by seq and sorted', () => {
    const cached = [ev(200), ev(201), ev(202)];
    const older = [ev(198), ev(199), ev(200)];
    const out = mergeOlder(cached, older);
    expect(out.map((e) => e.seq)).toEqual([198, 199, 200, 201, 202]);
  });

  it('returns the same reference when the page brought nothing new', () => {
    const cached = [ev(1), ev(2)];
    expect(mergeOlder(cached, [ev(1), ev(2)])).toBe(cached);
    expect(mergeOlder(cached, [])).toBe(cached);
  });

  it('interleaves with a newer delta (both directions share one seq set)', () => {
    const cached = [ev(10), ev(11)];
    const withOlder = mergeOlder(cached, [ev(8), ev(9)]);
    const withNewer = mergeEvents(withOlder, [ev(12), ev(11)]);
    expect(withNewer.map((e) => e.seq)).toEqual([8, 9, 10, 11, 12]);
  });
});

describe('mergeEvents and pending echoes', () => {
  it('a real row replaces a pending echo at the same seq', () => {
    const cached = [ev(1), ev(2, { pending: true, payload: { text: 'hi' } })];
    const out = mergeEvents(cached, [ev(2, { payload: { text: 'hi', displayName: 'Ana' } })]);
    expect(out).toHaveLength(2);
    expect(out[1].pending).toBeUndefined();
    expect(out[1].payload).toEqual({ text: 'hi', displayName: 'Ana' });
  });

  it('a settled row is never replaced by a later copy', () => {
    const cached = [ev(1), ev(2, { payload: { text: 'first' } })];
    expect(mergeEvents(cached, [ev(2, { payload: { text: 'second' } })])).toBe(cached);
  });
});

describe('pageHasOlder / firstSeqOf', () => {
  it('a full page may have more behind it; a short one is the beginning', () => {
    const full = Array.from({ length: EVENTS_PAGE_LIMIT }, (_, i) => ev(i));
    expect(pageHasOlder(full)).toBe(true);
    expect(pageHasOlder(full.slice(1))).toBe(false);
    expect(pageHasOlder([])).toBe(false);
    expect(pageHasOlder([ev(1), ev(2)], 2)).toBe(true);
  });

  it('firstSeqOf is the lowest numeric seq, -1 when none', () => {
    expect(firstSeqOf([ev(5), ev(3), ev(9)])).toBe(3);
    expect(firstSeqOf([{ type: 'x', payload: {} }])).toBe(-1);
    expect(firstSeqOf(undefined)).toBe(-1);
  });
});

describe('query keys', () => {
  it('the page state lives beside, not inside, the events cache', () => {
    expect(eventsKey('acme', 'i1')).toEqual(['incident-events', 'acme', 'i1']);
    expect(eventsPageKey('acme', 'i1')).toEqual(['incident-events-page', 'acme', 'i1']);
    expect(eventsPageKey('acme', 'i1')[0]).not.toBe(eventsKey('acme', 'i1')[0]);
  });
});
