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
