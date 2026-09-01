// Task #251 — the mapping from a pushed timeline event to the caches it
// invalidates, and the polling fallback that replaces the unconditional 1s
// `refetchInterval` the vetting family used to carry.
//
// This is where the ticket's "zero polling" and "within one socket event of the
// append" are actually pinned down: the hooks themselves import the API client
// (which uses `import.meta`) and so cannot be loaded by this jest project, but
// the whole decision they make lives in this pure module.
import {
  VETTING_POLL_FALLBACK_MS,
  vettingCachesFor,
  vettingRefetchInterval,
  type VettingCache,
} from './vettingRealtime';

/** Every 029 event type in `libs/vetting/src/events.ts`. */
const CONTEXT_EVENTS = [
  'context.flagged',
  'context.voted',
  'context.quarantined',
  'context.restored',
  'context.override',
];

/** Every 034 event type in `libs/vetting/src/events.ts`. */
const CLAIM_EVENTS = [
  'claim.staged',
  'claim.corroborated',
  'claim.contested',
  'claim.verified',
  'claim.admitted',
  'claim.demoted',
  'claim.withdrawn',
];

describe('vettingCachesFor — which caches a pushed event invalidates', () => {
  it('invalidates vetting + attention for every 029 context event', () => {
    for (const type of CONTEXT_EVENTS) {
      expect(vettingCachesFor(type)).toEqual(['attention', 'vetting']);
    }
  });

  it('invalidates claims + attention for every 034 claim event', () => {
    for (const type of CLAIM_EVENTS) {
      expect(vettingCachesFor(type)).toEqual(['attention', 'claims']);
    }
  });

  it('invalidates path confidence on a path vote, and nothing else', () => {
    expect(vettingCachesFor('path.confidence.voted')).toEqual(['paths']);
  });

  it('invalidates the whole family when the incident closes', () => {
    // A closed room freezes vetting and empties every attention list. While the
    // 1s poll existed this corrected itself regardless; with the poll gone it
    // has to be pushed, or a closed room keeps soliciting votes forever.
    expect(vettingCachesFor('status.changed')).toEqual(['attention', 'claims', 'vetting']);
  });

  it('never invalidates a vetting cache for an unrelated event', () => {
    for (const type of [
      'chat.message',
      'agent.message',
      'finding.published',
      'edge.participant.joined',
      'artifact.shared',
      'voice.segment',
      'widget.built',
      'incident.opened',
    ]) {
      expect(vettingCachesFor(type)).toEqual([]);
    }
  });

  it('matches on the prefix, so a future claim/context event is covered', () => {
    // The open set is deliberate (see the module header): a new event type
    // missed here would leave the panel stale with no poll to paper over it.
    expect(vettingCachesFor('claim.superseded')).toEqual(['attention', 'claims']);
    expect(vettingCachesFor('context.appealed')).toEqual(['attention', 'vetting']);
  });

  it('does not match a merely similar prefix', () => {
    // `claims.*` and `contextual.*` are not `claim.*` / `context.*`.
    expect(vettingCachesFor('claims.exported')).toEqual([]);
    expect(vettingCachesFor('contextual.hint')).toEqual([]);
    expect(vettingCachesFor('pathological.event')).toEqual([]);
    // A prefix match must not fire on the bare namespace with no member.
    expect(vettingCachesFor('claim')).toEqual([]);
    expect(vettingCachesFor('context')).toEqual([]);
  });

  it('is total — a missing or malformed type never throws', () => {
    for (const bad of [undefined, null, '', 'x', '.', '...']) {
      expect(() => vettingCachesFor(bad as string)).not.toThrow();
      expect(vettingCachesFor(bad as string)).toEqual([]);
    }
  });

  it('returns a stable, deduplicated, sorted list', () => {
    // `status.changed` hits three rules; the caller iterates the result, so a
    // duplicate would mean a duplicate refetch.
    const result = vettingCachesFor('status.changed');
    expect(new Set(result).size).toBe(result.length);
    expect([...result].sort()).toEqual(result);
    // Same input, same output — twice.
    expect(vettingCachesFor('status.changed')).toEqual(result);
  });

  it('returns a fresh array the caller cannot use to corrupt the next answer', () => {
    const first = vettingCachesFor('claim.staged');
    first.push('paths' as VettingCache);
    expect(vettingCachesFor('claim.staged')).toEqual(['attention', 'claims']);
  });

  it('covers every cache across the event families it knows about', () => {
    const reached = new Set<VettingCache>();
    for (const type of [...CONTEXT_EVENTS, ...CLAIM_EVENTS, 'path.confidence.voted', 'status.changed']) {
      for (const cache of vettingCachesFor(type)) reached.add(cache);
    }
    expect([...reached].sort()).toEqual(['attention', 'claims', 'paths', 'vetting']);
  });
});

describe('vettingRefetchInterval — polling is a fallback, not the mechanism', () => {
  it('polls not at all while the realtime socket is connected', () => {
    // The ticket's "zero polling". This is the normal case.
    expect(vettingRefetchInterval(true)).toBe(false);
  });

  it('falls back to the historical 1s cadence when the socket is down', () => {
    // Deleting the interval outright would have converted a gracefully
    // degrading room into a silently frozen one.
    expect(vettingRefetchInterval(false)).toBe(VETTING_POLL_FALLBACK_MS);
    expect(VETTING_POLL_FALLBACK_MS).toBe(1000);
  });

  it('never returns 0 — a falsy-but-numeric interval would busy-loop', () => {
    for (const connected of [true, false]) {
      expect(vettingRefetchInterval(connected)).not.toBe(0);
    }
  });
});
