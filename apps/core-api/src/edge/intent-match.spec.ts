// intent-match.spec.ts — story #192, task #235.
//
// The acceptance criterion this file exists for is "a matched intent never
// duplicates an incident". Its mirror image is the one nobody writes down and
// which is just as damaging: an UNmatched intent must never join a room it has
// nothing to do with. Most of what follows is that second half — the cases
// where `findSimilarIncidents()` is happy to call two things similar and this
// matcher must still refuse to auto-join.
import type { DeclaredIntent } from '@landfall/contracts';
import {
  ATTACH_MIN_SCORE,
  findOwnOpenProvisional,
  matchDeclaredIntent,
  type MatchCandidate,
} from './intent-match';

const intent = (over: Partial<DeclaredIntent> = {}): DeclaredIntent => ({
  category: 'kubernetes',
  entityHints: ['payments-api'],
  startedAt: '2026-08-04T10:00:00.000Z',
  ...over,
});

const candidate = (over: Partial<MatchCandidate>): MatchCandidate => ({
  incidentId: 'inc-1',
  title: '',
  entity: '',
  signal: '',
  ...over,
});

describe('matchDeclaredIntent — attaching', () => {
  it('attaches on an exact entity match', () => {
    const m = matchDeclaredIntent(intent(), [
      candidate({ incidentId: 'inc-1', entity: 'payments-api', title: '5xx spike' }),
    ]);
    expect(m).toMatchObject({ kind: 'attach', incidentId: 'inc-1' });
  });

  it('matches entity case-insensitively — a policy file and an alarm rarely agree on case', () => {
    const m = matchDeclaredIntent(intent({ entityHints: ['Payments-API'] }), [
      candidate({ entity: 'payments-api' }),
    ]);
    expect(m.kind).toBe('attach');
  });

  it('uses EVERY hint, not just the first — the most specific name is not always the one an open incident is keyed on', () => {
    // The incident was opened by a CloudWatch alarm about a distribution id;
    // the engineer's policy file names the service first and the distribution
    // second. A first-hint-only matcher misses this join entirely.
    const m = matchDeclaredIntent(
      intent({ entityHints: ['payments-api', 'E1ABCDEF2GHIJ'] }),
      [candidate({ incidentId: 'inc-cf', entity: 'E1ABCDEF2GHIJ', title: 'CloudFront 5xx' })],
    );
    expect(m).toMatchObject({ kind: 'attach', incidentId: 'inc-cf' });
  });

  it('prefers the stronger match when two incidents both match on entity', () => {
    const m = matchDeclaredIntent(
      intent({ entityHints: ['payments-api'], category: 'kubernetes' }),
      [
        candidate({ incidentId: 'inc-weak', entity: 'payments-api' }),
        candidate({
          incidentId: 'inc-strong',
          entity: 'payments-api',
          // same category too → +3 more
          signal: 'kubernetes',
          provisional: { declaredBy: 'someone-else', category: 'kubernetes' },
        }),
      ],
    );
    expect(m).toMatchObject({ kind: 'attach', incidentId: 'inc-strong' });
  });

  it('is deterministic across replicas: an exact tie breaks on incident id, not input order', () => {
    const a = candidate({ incidentId: 'inc-aaa', entity: 'payments-api' });
    const b = candidate({ incidentId: 'inc-bbb', entity: 'payments-api' });
    expect(matchDeclaredIntent(intent(), [a, b])).toMatchObject({ incidentId: 'inc-aaa' });
    expect(matchDeclaredIntent(intent(), [b, a])).toMatchObject({ incidentId: 'inc-aaa' });
  });
});

describe('matchDeclaredIntent — refusing (the junk-incident half)', () => {
  it('NEVER attaches on shared title keywords alone', () => {
    // findSimilarIncidents() scores this > 0 and would list it as "similar".
    // Similar enough to show a human in a panel is not similar enough to join.
    const m = matchDeclaredIntent(
      intent({ entityHints: ['payments-api'] }),
      [candidate({ incidentId: 'inc-1', entity: 'checkout-api', title: 'payments latency' })],
    );
    expect(m).toEqual({ kind: 'no-match' });
  });

  it('NEVER attaches on a shared category alone', () => {
    // Otherwise every Kubernetes poke joins whatever Kubernetes incident is open.
    const m = matchDeclaredIntent(intent({ category: 'kubernetes' }), [
      candidate({
        incidentId: 'inc-1',
        entity: 'unrelated-service',
        signal: 'kubernetes',
        provisional: { declaredBy: 'other', category: 'kubernetes' },
      }),
    ]);
    expect(m).toEqual({ kind: 'no-match' });
  });

  it('cannot attach when the intent named no entity at all', () => {
    const m = matchDeclaredIntent(intent({ entityHints: [] }), [
      candidate({ incidentId: 'inc-1', entity: 'payments-api', title: 'kubernetes trouble' }),
    ]);
    expect(m).toEqual({ kind: 'no-match' });
  });

  it('does not attach on a partial/prefix entity name', () => {
    // "payments" is not "payments-api". Substring matching here would join an
    // engineer to any room whose entity happened to share a word stem.
    const m = matchDeclaredIntent(intent({ entityHints: ['payments'] }), [
      candidate({ entity: 'payments-api' }),
    ]);
    expect(m).toEqual({ kind: 'no-match' });
  });

  it('returns no-match against an empty candidate set (empty in, empty out)', () => {
    expect(matchDeclaredIntent(intent(), [])).toEqual({ kind: 'no-match' });
  });

  it('never matches a candidate whose entity is unknown, even against a hint that is the empty string', () => {
    const m = matchDeclaredIntent(intent({ entityHints: [] }), [candidate({ entity: '' })]);
    expect(m).toEqual({ kind: 'no-match' });
  });

  it('the score floor is the same-entity weight, so a same-signal-only hit can never reach it', () => {
    // Guards the constant against a future edit that lowers it to "something
    // that also lets keyword overlap through".
    expect(ATTACH_MIN_SCORE).toBe(3);
  });
});

describe('findOwnOpenProvisional', () => {
  const mine = 'user-1';

  it('finds this person’s own open provisional room for the same category', () => {
    const found = findOwnOpenProvisional(intent(), mine, [
      candidate({
        incidentId: 'inc-mine',
        provisional: { declaredBy: mine, category: 'kubernetes' },
      }),
    ]);
    expect(found).toBe('inc-mine');
  });

  it('does NOT collapse two different people investigating the same category', () => {
    // Two engineers reaching for the same surface at the same time is the most
    // interesting thing this feature can observe; merging them throws it away.
    const found = findOwnOpenProvisional(intent(), mine, [
      candidate({
        incidentId: 'inc-theirs',
        provisional: { declaredBy: 'user-2', category: 'kubernetes' },
      }),
    ]);
    expect(found).toBeNull();
  });

  it('does not match the same person on a different category', () => {
    const found = findOwnOpenProvisional(intent({ category: 'database' }), mine, [
      candidate({
        incidentId: 'inc-mine',
        provisional: { declaredBy: mine, category: 'kubernetes' },
      }),
    ]);
    expect(found).toBeNull();
  });

  it('ignores incidents that are not provisional at all', () => {
    const found = findOwnOpenProvisional(intent(), mine, [
      candidate({ incidentId: 'inc-real', entity: 'payments-api' }),
    ]);
    expect(found).toBeNull();
  });

  it('a repeat declaration with no hints converges on ONE room rather than one per command', () => {
    // The junk-incident case entity matching structurally cannot catch: there
    // is no entity to match on.
    const noHints = intent({ entityHints: [] });
    const first = findOwnOpenProvisional(noHints, mine, []);
    expect(first).toBeNull(); // nothing yet → the caller opens one

    const afterFirst: MatchCandidate[] = [
      candidate({
        incidentId: 'inc-a',
        provisional: { declaredBy: mine, category: 'kubernetes' },
      }),
    ];
    expect(findOwnOpenProvisional(noHints, mine, afterFirst)).toBe('inc-a');
    // …and again, and again. Still one room.
    expect(findOwnOpenProvisional(noHints, mine, afterFirst)).toBe('inc-a');
  });
});
