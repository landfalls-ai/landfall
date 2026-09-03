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

/** The Landfall Edge proposal family (`libs/vetting/src/proposals.ts`). */
const PROPOSAL_EVENTS = [
  'proposal.opened',
  'proposal.signaled',
  'proposal.voted',
  'proposal.decided',
  'proposal.withdrawn',
];

/** The families ONLY the governance view reads (feature 20260903-101046, R11):
 * roster changes, line claims, the lifecycle events `status.stage` and
 * `status.declaredAt` come from, and the pull record itself. */
const GOVERNANCE_ONLY_EVENTS = [
  ...PROPOSAL_EVENTS,
  'governance.pulled',
  'edge.participant.joined',
  'edge.participant.left',
  'line.claimed',
  'line.released',
  'stage.changed',
  'incident.opened',
];

describe('vettingCachesFor — which caches a pushed event invalidates', () => {
  it('invalidates vetting + attention + governance for every 029 context event', () => {
    for (const type of CONTEXT_EVENTS) {
      expect(vettingCachesFor(type)).toEqual(['attention', 'governance', 'vetting']);
    }
  });

  it('invalidates claims + attention + governance for every 034 claim event', () => {
    for (const type of CLAIM_EVENTS) {
      expect(vettingCachesFor(type)).toEqual(['attention', 'claims', 'governance']);
    }
  });

  it('invalidates path confidence on a path vote, and nothing else', () => {
    expect(vettingCachesFor('path.confidence.voted')).toEqual(['paths']);
  });

  it('invalidates the whole family when the incident closes', () => {
    // A closed room freezes vetting and empties every attention list. While the
    // 1s poll existed this corrected itself regardless; with the poll gone it
    // has to be pushed, or a closed room keeps soliciting votes forever.
    expect(vettingCachesFor('status.changed')).toEqual(['attention', 'claims', 'governance', 'vetting']);
  });

  it('never invalidates a vetting cache for an unrelated event', () => {
    for (const type of [
      'chat.message',
      'agent.message',
      'finding.published',
      'edge.capture.appended',
      'edge.interrupt.delivered',
      'artifact.shared',
      'voice.segment',
      'widget.built',
    ]) {
      expect(vettingCachesFor(type)).toEqual([]);
    }
  });

  it('matches on the prefix, so a future claim/context event is covered', () => {
    // The open set is deliberate (see the module header): a new event type
    // missed here would leave the panel stale with no poll to paper over it.
    expect(vettingCachesFor('claim.superseded')).toEqual(['attention', 'claims', 'governance']);
    expect(vettingCachesFor('context.appealed')).toEqual(['attention', 'governance', 'vetting']);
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
    expect(vettingCachesFor('claim.staged')).toEqual(['attention', 'claims', 'governance']);
  });

  it('covers every cache across the event families it knows about', () => {
    const reached = new Set<VettingCache>();
    for (const type of [...CONTEXT_EVENTS, ...CLAIM_EVENTS, ...GOVERNANCE_ONLY_EVENTS, 'path.confidence.voted', 'status.changed']) {
      for (const cache of vettingCachesFor(type)) reached.add(cache);
    }
    expect([...reached].sort()).toEqual(['attention', 'claims', 'governance', 'paths', 'vetting']);
  });
});

describe('vettingCachesFor — the governance view (feature 20260903-101046, R11)', () => {
  it('re-reads on every family that can move an item in or out of the main context', () => {
    for (const type of [...CONTEXT_EVENTS, ...CLAIM_EVENTS, ...GOVERNANCE_ONLY_EVENTS, 'status.changed']) {
      expect(vettingCachesFor(type)).toContain('governance');
    }
  });

  it('is the ONLY cache the governance-only families invalidate', () => {
    // A proposal vote, a roster change, a line claim or a stage advance is not
    // a flag, not a vote on someone's context and not an attention item: the
    // panels that own those caches would refetch for nothing.
    for (const type of GOVERNANCE_ONLY_EVENTS) {
      expect(vettingCachesFor(type)).toEqual(['governance']);
    }
  });

  it('governance.pulled invalidates governance and NEVER vetting or attention', () => {
    // The pull record is bookkeeping (data-model §3): it answers "does this
    // investigator's harness have the current picture?" and nothing else.
    // Waking the vetting panel or the attention badge on it would be a lie
    // about what changed.
    const result = vettingCachesFor('governance.pulled');
    expect(result).toEqual(['governance']);
    expect(result).not.toContain('vetting');
    expect(result).not.toContain('attention');
    expect(result).not.toContain('claims');
  });

  it('proposal.voted invalidates governance', () => {
    // Until this feature `proposal.*` invalidated nothing because no web
    // surface consumed it; the governance widget is that surface now.
    expect(vettingCachesFor('proposal.voted')).toEqual(['governance']);
  });

  it('matches on the prefix for every governance-only family', () => {
    expect(vettingCachesFor('proposal.reopened')).toEqual(['governance']);
    expect(vettingCachesFor('governance.settings.changed')).toEqual(['governance']);
    expect(vettingCachesFor('edge.participant.rebound')).toEqual(['governance']);
    expect(vettingCachesFor('line.contested')).toEqual(['governance']);
  });

  it('does not match a merely similar prefix or the bare namespace', () => {
    expect(vettingCachesFor('proposals.exported')).toEqual([]);
    expect(vettingCachesFor('governed.hint')).toEqual([]);
    expect(vettingCachesFor('edge.participants')).toEqual([]);
    expect(vettingCachesFor('lines.summary')).toEqual([]);
    expect(vettingCachesFor('proposal')).toEqual([]);
    expect(vettingCachesFor('governance')).toEqual([]);
    expect(vettingCachesFor('line')).toEqual([]);
    // `edge.*` that is not a participant binding stays with the presence
    // caches `useLiveRoom` already invalidates on the `edge.` prefix.
    expect(vettingCachesFor('edge.capture.appended')).toEqual([]);
    // Exact matches, not prefixes, for the two lifecycle events.
    expect(vettingCachesFor('stage.changed.later')).toEqual([]);
    expect(vettingCachesFor('incident.opened.again')).toEqual([]);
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
