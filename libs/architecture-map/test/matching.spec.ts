import {
  decideDeletion,
  decideElementMatch,
  decideRelationshipMatch,
  isDuplicateUpload,
  normalizeElementKey,
  relationshipKeyOf,
  withAttestation,
  withoutAttestation,
} from '../src/matching';

describe('normalizeElementKey', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normalizeElementKey('  Checkout   Service ')).toBe('checkout service');
  });
});

describe('relationshipKeyOf', () => {
  it('builds the FK-based composite key', () => {
    expect(relationshipKeyOf('a', 'b', 'depends_on')).toBe('a::depends_on::b');
  });
});

describe('isDuplicateUpload (data-model.md §7a)', () => {
  it('is true when the sha256 already exists for this tenant', () => {
    expect(isDuplicateUpload(['abc', 'def'], 'abc')).toBe(true);
  });
  it('is false for a genuinely new sha256', () => {
    expect(isDuplicateUpload(['abc', 'def'], 'zzz')).toBe(false);
  });
});

describe('decideElementMatch (data-model.md §7c, M9)', () => {
  it('creates when no existing row matched', () => {
    expect(decideElementMatch(undefined, { elementType: 'service' })).toEqual({ kind: 'create' });
  });

  it('revises on wording-only difference (never a conflict) — the core M9 fix', () => {
    // existing elementType is identical; only title/summary would differ in a
    // real caller, which this pure decision function doesn't even see —
    // proving wording drift structurally cannot reach 'conflict'.
    const decision = decideElementMatch({ elementType: 'service', humanCorrected: false }, { elementType: 'service' });
    expect(decision).toEqual({ kind: 'revise' });
  });

  it('conflicts on a genuine elementType change (a real structural claim)', () => {
    const decision = decideElementMatch({ elementType: 'data_store', humanCorrected: false }, { elementType: 'service' });
    expect(decision).toEqual({ kind: 'conflict', reason: 'structural_change' });
  });

  it('unconditionally conflicts when humanCorrected, regardless of content (FR-014)', () => {
    const decision = decideElementMatch({ elementType: 'service', humanCorrected: true }, { elementType: 'service' });
    expect(decision).toEqual({ kind: 'conflict', reason: 'human_corrected' });
  });
});

describe('decideRelationshipMatch (data-model.md §7c)', () => {
  it('creates when no existing row matched', () => {
    expect(decideRelationshipMatch(undefined)).toEqual({ kind: 'create' });
  });
  it('revises a repeat observation of the same edge — never a conflict at this level', () => {
    expect(decideRelationshipMatch({ humanCorrected: false })).toEqual({ kind: 'revise' });
  });
  it('unconditionally conflicts when humanCorrected', () => {
    expect(decideRelationshipMatch({ humanCorrected: true })).toEqual({ kind: 'conflict', reason: 'human_corrected' });
  });
});

describe('decideDeletion (data-model.md §7d, S6)', () => {
  it('no-ops when the target never attested the superseded source at all', () => {
    expect(decideDeletion({ sourceIds: ['other'], humanCorrected: false }, 'superseded')).toEqual({ kind: 'no_op' });
  });
  it('shrinks sourceIds when another source still attests it', () => {
    expect(decideDeletion({ sourceIds: ['superseded', 'other'], humanCorrected: false }, 'superseded')).toEqual({ kind: 'shrink_sources' });
  });
  it('deletes when only the superseded source attested it and it is not humanCorrected', () => {
    expect(decideDeletion({ sourceIds: ['superseded'], humanCorrected: false }, 'superseded')).toEqual({ kind: 'delete' });
  });
  it('raises a conflict instead of deleting a humanCorrected row (FR-014 applied to disappearance)', () => {
    expect(decideDeletion({ sourceIds: ['superseded'], humanCorrected: true }, 'superseded')).toEqual({ kind: 'conflict_absent' });
  });
});

describe('withAttestation / withoutAttestation', () => {
  it('deduplicates on append (sourceIds is a SET)', () => {
    expect(withAttestation(['a'], 'a')).toEqual(['a']);
    expect(withAttestation(['a'], 'b')).toEqual(['a', 'b']);
  });
  it('removes exactly one id', () => {
    expect(withoutAttestation(['a', 'b'], 'a')).toEqual(['b']);
  });
});

// specs/20261002-second-brain-learning-cycle, review round R9.
describe('decideDeletion ignores incident-origin sources', () => {
  const incidents = new Set(['inc-1', 'inc-2']);

  it('a resource the superseding document dropped is deleted even though an incident once saw it', () => {
    expect(decideDeletion({ sourceIds: ['doc-1', 'inc-1'], humanCorrected: false }, 'doc-1', incidents)).toEqual({ kind: 'delete' });
    // Without telling it which sources are incidents, the incident would read as attestation.
    expect(decideDeletion({ sourceIds: ['doc-1', 'inc-1'], humanCorrected: false }, 'doc-1')).toEqual({ kind: 'shrink_sources' });
  });

  it('a human-corrected one is still raised as a conflict, never silently retired', () => {
    expect(decideDeletion({ sourceIds: ['doc-1', 'inc-1', 'inc-2'], humanCorrected: true }, 'doc-1', incidents)).toEqual({ kind: 'conflict_absent' });
  });

  it('another document or the inventory still attests it: only the superseded source is taken off', () => {
    expect(decideDeletion({ sourceIds: ['doc-1', 'aws-1', 'inc-1'], humanCorrected: false }, 'doc-1', incidents)).toEqual({ kind: 'shrink_sources' });
  });

  it('a resource known only from incidents is not touched by a document it never came from', () => {
    expect(decideDeletion({ sourceIds: ['inc-1'], humanCorrected: false }, 'doc-1', incidents)).toEqual({ kind: 'no_op' });
  });
});
