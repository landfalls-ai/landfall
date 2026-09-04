// extraction.spec.ts — FR-002 (established vs. unconfirmed, never silently
// upgraded), FR-003 is enforced upstream (a quarantined claim never becomes a
// candidate at all — see org-memory-extraction.service.ts, not this file),
// FR-006 (revision, not overwrite), and the deterministic conflict test (T034,
// US5, FR-011).
import { buildMemoryWrites, contentDiffers } from '../src/extraction';
import type { CandidateMemoryFact, ExistingEntryForExtraction } from '../src/types';

function candidate(overrides: Partial<CandidateMemoryFact> = {}): CandidateMemoryFact {
  return {
    subjectType: 'service',
    subjectKey: 'checkout-api',
    tags: ['checkout-api', '5xx'],
    title: 'checkout-api intermittent 5xx under load',
    summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps.',
    confidence: 'established',
    sourceIncidentId: 'incident-1',
    sourceClaimRef: { incidentId: 'incident-1', seq: 10 },
    ...overrides,
  };
}

function existing(overrides: Partial<ExistingEntryForExtraction> = {}): ExistingEntryForExtraction {
  return {
    id: 'entry-1',
    subjectType: 'service',
    subjectKey: 'checkout-api',
    status: 'active',
    confidence: 'established',
    title: 'checkout-api intermittent 5xx under load',
    summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps.',
    ...overrides,
  };
}

describe('contentDiffers — the conservative, deterministic conflict test', () => {
  it('is false for identical content (idempotent revision)', () => {
    expect(contentDiffers('checkout-api flakes under load.', 'checkout-api flakes under load.')).toBe(false);
  });

  it('is false for a superset/append (a revision, not a conflict)', () => {
    expect(
      contentDiffers('checkout-api flakes under load.', 'checkout-api flakes under load. Root cause: connection pool exhaustion.'),
    ).toBe(false);
  });

  it('is false ignoring whitespace/case differences', () => {
    expect(contentDiffers('Checkout-API   flakes.', 'checkout-api flakes.')).toBe(false);
  });

  it('is true for genuinely incompatible content', () => {
    expect(contentDiffers('checkout-api flakes due to connection pool exhaustion.', 'checkout-api flakes due to a bad deploy of the payments service.')).toBe(true);
  });

  // PR #464 review — needs-human, resolved: a superset that reads as a
  // correction of the original must conflict, not silently revise.
  it('is true for a superset that reads as a correction of the original ("actually... not")', () => {
    expect(
      contentDiffers(
        'checkout-api fails due to connection pool exhaustion.',
        'checkout-api fails due to connection pool exhaustion. Actually, the root cause was a bad deploy, not the pool.',
      ),
    ).toBe(true);
  });

  it('still treats a plain elaborating superset (no correction language) as a revision', () => {
    expect(
      contentDiffers(
        'checkout-api fails due to connection pool exhaustion.',
        'checkout-api fails due to connection pool exhaustion. This also affects the retry queue.',
      ),
    ).toBe(false);
  });

  it('catches a correction phrased as the shorter side (existing text is the one appended after)', () => {
    expect(
      contentDiffers(
        'checkout-api fails due to connection pool exhaustion. Actually, it was a bad deploy, not the pool.',
        'checkout-api fails due to connection pool exhaustion.',
      ),
    ).toBe(true);
  });
});

describe('buildMemoryWrites — no existing entry', () => {
  it('creates an entry for a first-seen established fact (FR-004 attribution)', () => {
    const writes = buildMemoryWrites([candidate()], []);
    expect(writes).toEqual([
      expect.objectContaining({
        kind: 'create',
        subjectType: 'service',
        subjectKey: 'checkout-api',
        confidence: 'established',
        sourceIncidentId: 'incident-1',
        sourceClaimRef: { incidentId: 'incident-1', seq: 10 },
      }),
    ]);
  });

  it('creates an entry labeled unconfirmed for a working-theory candidate, never established (FR-002)', () => {
    const writes = buildMemoryWrites([candidate({ confidence: 'working-theory' })], []);
    expect(writes).toEqual([expect.objectContaining({ kind: 'create', confidence: 'unconfirmed' })]);
  });

  it('an incident producing zero candidates writes nothing, with no error (edge case)', () => {
    expect(buildMemoryWrites([], [])).toEqual([]);
  });
});

describe('buildMemoryWrites — an active entry already exists', () => {
  it('revises in place when the new established content is a superset/append (FR-006 handled by the caller as an append event)', () => {
    const writes = buildMemoryWrites(
      [candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.' })],
      [existing()],
    );
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', entryId: 'entry-1' })]);
  });

  it('revises rather than conflicts when only one side is established', () => {
    const writes = buildMemoryWrites(
      [candidate({ confidence: 'working-theory', summary: 'Totally different, uncorroborated theory.' })],
      [existing()],
    );
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', confidence: 'unconfirmed' })]);
  });

  it('an established candidate freely revises a merely-unconfirmed existing entry (nothing to contest)', () => {
    const writes = buildMemoryWrites(
      [candidate({ summary: 'A completely different established finding.' })],
      [existing({ confidence: 'unconfirmed' })],
    );
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', confidence: 'established' })]);
  });

  it('flags a conflict when both sides are established and content genuinely differs (US5, FR-011)', () => {
    const writes = buildMemoryWrites(
      [candidate({ summary: 'checkout-api actually fails due to a bad deploy of the payments service.' })],
      [existing()],
    );
    expect(writes).toEqual([
      expect.objectContaining({
        kind: 'conflict',
        entryId: 'entry-1',
        proposedSummary: 'checkout-api actually fails due to a bad deploy of the payments service.',
      }),
    ]);
  });

  it('never touches a subject whose only entry is conflicted/downgraded/deleted — creates fresh instead', () => {
    const writes = buildMemoryWrites([candidate()], [existing({ status: 'downgraded' })]);
    expect(writes).toEqual([expect.objectContaining({ kind: 'create' })]);
  });
});

describe('buildMemoryWrites — two candidates in one batch, same never-before-seen subject', () => {
  it('folds the second candidate into the pending create rather than proposing a duplicate', () => {
    const writes = buildMemoryWrites(
      [candidate({ summary: 'first summary' }), candidate({ summary: 'first summary and more detail' })],
      [],
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ kind: 'create', summary: 'first summary and more detail' });
  });

  it('two DIFFERENT established facts about one subject in one batch are two entries (20260904-095747 AS4)', () => {
    const writes = buildMemoryWrites(
      [
        candidate({ summary: 'checkout-api pool exhaustion caused the 5xx.', sourceClaimRef: { incidentId: 'incident-1', seq: 10 } }),
        candidate({ summary: 'checkout-api retries amplified the load on the database.', sourceClaimRef: { incidentId: 'incident-1', seq: 12 } }),
      ],
      [],
    );
    expect(writes).toHaveLength(2);
    expect(writes.map((w) => w.kind)).toEqual(['create', 'create']);
    expect(writes.map((w) => (w as { sourceClaimRef: { seq: number } }).sourceClaimRef.seq)).toEqual([10, 12]);
    for (const w of writes) expect(w).toMatchObject({ subjectType: 'service', subjectKey: 'checkout-api', confidence: 'established' });
  });
});

describe('buildMemoryWrites — tenant isolation', () => {
  it('only ever considers entries passed in — a caller that already scoped existingEntries to one tenant gets isolation for free', () => {
    // This fold has no tenant concept at all — isolation is the caller's job
    // (withTenant at the persistence boundary). Passing an empty existing-entries
    // array (as if organization B's entries were never loaded) always creates
    // fresh, never reaches across.
    const writes = buildMemoryWrites([candidate()], []);
    expect(writes).toEqual([expect.objectContaining({ kind: 'create' })]);
  });
});

// ── feature 20260904-095747 (D6, T034): match by source claim before subject ─
describe('buildMemoryWrites — matching by sourceClaimRef first (20260904-095747 R5)', () => {
  it('a re-extraction of the SAME claim under a newly derived subject revises the old tag-keyed entry rather than creating a second one', () => {
    const old = existing({
      id: 'entry-old',
      subjectType: 'other',
      subjectKey: 'checkout-api-5xx-load',
      summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps.',
      sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }],
      sourceIncidentIds: ['incident-1'],
    });
    const writes = buildMemoryWrites(
      [candidate({ subjectType: 'service', subjectKey: 'checkout-api', summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.' })],
      [old],
    );
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', entryId: 'entry-old' })]);
  });

  it('the revise carries the NEWLY derived subject, so the entry migrates off its stale tag-derived key (PR #2174 review)', () => {
    const old = existing({
      id: 'entry-old',
      subjectType: 'other',
      subjectKey: 'checkout-api-5xx-load',
      sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }],
      sourceIncidentIds: ['incident-1'],
    });
    const writes = buildMemoryWrites(
      [candidate({ subjectType: 'service', subjectKey: 'checkout-api', summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.' })],
      [old],
    );
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', entryId: 'entry-old', subjectType: 'service', subjectKey: 'checkout-api' })]);
  });

  it('a subject change ALONE, from an already-credited incident with identical content, is still a revise (not the no-op) and carries the new subject', () => {
    const old = existing({
      id: 'entry-old',
      subjectType: 'other',
      subjectKey: 'checkout-api-5xx-load',
      sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }],
      sourceIncidentIds: ['incident-1'],
    });
    // Same title, same summary, same confidence, same incident — only the subject differs.
    const writes = buildMemoryWrites([candidate({ subjectType: 'service', subjectKey: 'checkout-api' })], [old]);
    expect(writes).toEqual([
      expect.objectContaining({ kind: 'revise', entryId: 'entry-old', subjectType: 'service', subjectKey: 'checkout-api', sourceIncidentId: 'incident-1' }),
    ]);
    // And once migrated, the identical re-extraction is the no-op again.
    expect(buildMemoryWrites([candidate({ subjectType: 'service', subjectKey: 'checkout-api' })], [{ ...old, subjectType: 'service', subjectKey: 'checkout-api' }])).toEqual([]);
  });

  it('the claim match wins over a subject match on a different entry', () => {
    const bySubject = existing({ id: 'entry-subject', sourceClaimRefs: [{ incidentId: 'incident-9', seq: 1 }], sourceIncidentIds: ['incident-9'] });
    const byClaim = existing({ id: 'entry-claim', subjectType: 'other', subjectKey: 'stale-key', sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }], sourceIncidentIds: ['incident-1'] });
    const writes = buildMemoryWrites([candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. And more.' })], [bySubject, byClaim]);
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', entryId: 'entry-claim' })]);
  });

  it('falls back to the subject match when no entry rests on that claim', () => {
    const writes = buildMemoryWrites(
      [candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.', sourceClaimRef: { incidentId: 'incident-2', seq: 3 }, sourceIncidentId: 'incident-2' })],
      [existing({ sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }], sourceIncidentIds: ['incident-1'] })],
    );
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', entryId: 'entry-1' })]);
  });

  it('never matches a downgraded entry by its claim — creates fresh instead', () => {
    const writes = buildMemoryWrites([candidate()], [existing({ status: 'downgraded', sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }] })]);
    expect(writes).toEqual([expect.objectContaining({ kind: 'create' })]);
  });

  it('an unchanged re-extraction from an already-credited incident proposes nothing (a later close re-runs extraction; the revision must not creep)', () => {
    const writes = buildMemoryWrites(
      [candidate()],
      [existing({ sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }], sourceIncidentIds: ['incident-1'] })],
    );
    expect(writes).toEqual([]);
  });

  it('an identical claim from a NEW incident still revises, because the attribution is new', () => {
    const writes = buildMemoryWrites(
      [candidate({ sourceIncidentId: 'incident-2', sourceClaimRef: { incidentId: 'incident-2', seq: 4 } })],
      [existing({ sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }], sourceIncidentIds: ['incident-1'] })],
    );
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', entryId: 'entry-1', sourceIncidentId: 'incident-2' })]);
  });

  it('a fixture with no refs recorded folds by subject exactly as before', () => {
    const writes = buildMemoryWrites([candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.' })], [existing()]);
    expect(writes).toEqual([expect.objectContaining({ kind: 'revise', entryId: 'entry-1' })]);
  });
});

describe('buildMemoryWrites — a revise and a second candidate for the same subject in one batch (PR #2174, fourth review)', () => {
  // The entry is filed under its stale pre-D6 key, so ONLY the claim-ref match
  // finds it: candidate A revises it under the real subject, and candidate B
  // derives the same real subject but a different claim, so neither the
  // claim-ref match nor the (stale-snapshot) subject match finds anything for
  // B. B used to read A's phantom pending entry as "already pending" and then
  // fold into index -1 — writing nothing at all.
  const stale = () =>
    existing({
      id: 'entry-old',
      subjectType: 'other',
      subjectKey: 'checkout-api-5xx-load',
      sourceClaimRefs: [{ incidentId: 'incident-1', seq: 10 }],
      sourceIncidentIds: ['incident-1'],
    });

  it('the second candidate is never silently dropped: it folds into the revise, which keeps its entryId', () => {
    // A refines the entry rather than contradicting it, so it is a revise.
    const a = candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.', sourceClaimRef: { incidentId: 'incident-1', seq: 10 } });
    const b = candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.', sourceClaimRef: { incidentId: 'incident-1', seq: 12 } });
    const writes = buildMemoryWrites([a, b], [stale()]);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ kind: 'revise', entryId: 'entry-old', subjectType: 'service', subjectKey: 'checkout-api' });
    // the fold carries the LATEST candidate's attribution, and never turns the
    // revise into a create (which would abandon the entry it was correcting)
    expect((writes[0] as { sourceClaimRef: { seq: number } }).sourceClaimRef.seq).toBe(12);
  });

  it('a merely working-theory second candidate still lands, rather than falling through every branch', () => {
    const a = candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.', sourceClaimRef: { incidentId: 'incident-1', seq: 10 } });
    const b = candidate({ confidence: 'working-theory', summary: 'checkout-api may also be slow on cold start.', sourceClaimRef: { incidentId: 'incident-1', seq: 14 } });
    const writes = buildMemoryWrites([a, b], [stale()]);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ kind: 'revise', entryId: 'entry-old' });
    expect((writes[0] as { summary: string }).summary).toContain('cold start');
  });

  it('two DIFFERENT established facts still become the revise plus its own entry, not one folded write', () => {
    const a = candidate({ summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps. Root cause: pool exhaustion.', sourceClaimRef: { incidentId: 'incident-1', seq: 10 } });
    const b = candidate({ summary: 'checkout-api retries amplified the load on the database.', sourceClaimRef: { incidentId: 'incident-1', seq: 12 } });
    const writes = buildMemoryWrites([a, b], [stale()]);
    expect(writes.map((w) => w.kind)).toEqual(['revise', 'create']);
  });
});

describe('buildMemoryWrites — three same-subject candidates in one batch (PR #2174 review, finding 3)', () => {
  it('a continuation of the SECOND established fact folds into the second create, never the first', () => {
    const a = candidate({ subjectType: 'service', subjectKey: 'checkout-api', title: 'A', summary: 'build 4471 introduced an unindexed query on checkout-api', confidence: 'established', sourceClaimRef: { incidentId: 'i', seq: 1 } });
    const b = candidate({ subjectType: 'service', subjectKey: 'checkout-api', title: 'B', summary: 'checkout-api p95 rose from 300ms to 1.4s after the 09:10 deploy', confidence: 'established', sourceClaimRef: { incidentId: 'i', seq: 2 } });
    const c = candidate({ subjectType: 'service', subjectKey: 'checkout-api', title: 'C', summary: 'checkout-api p95 rose from 300ms to 1.4s after the 09:10 deploy of build 4471', confidence: 'established', sourceClaimRef: { incidentId: 'i', seq: 3 } });
    // sanity: c is a continuation of b, not a different fact
    expect(contentDiffers(b.summary, c.summary)).toBe(false);
    expect(contentDiffers(a.summary, b.summary)).toBe(true);
    const writes = buildMemoryWrites([a, b, c], []);
    const creates = writes.filter((w) => w.kind === 'create');
    expect(creates).toHaveLength(2);
    expect(creates[0]).toMatchObject({ title: 'A', sourceClaimRef: { incidentId: 'i', seq: 1 } });
    expect(creates[1]).toMatchObject({ title: 'C', sourceClaimRef: { incidentId: 'i', seq: 3 } });
  });
});
