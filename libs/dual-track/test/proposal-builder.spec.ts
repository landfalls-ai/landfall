// proposal-builder.spec.ts — dual-track builder gate (feature 027). The honesty +
// safety invariants of contracts/dual-track.md §1: temporary always set, blast
// radius + undo required, follow-up required when a mitigation exists, no
// fabricated root-cause fix, provenance≥1 OR insufficientEvidence.
import { buildFastStabilization, buildProductionMitigation, type ProvenanceRef } from '../src';

const PROV: ProvenanceRef[] = [{ sourceType: 'finding', sourceSeq: 42, quote: '5xx spiked after deploy d-991' }];

describe('buildFastStabilization (US1)', () => {
  const base = {
    remediationId: 'rem_fast',
    actionType: 'rollback-origin',
    params: { toVersion: 'prev' },
    description: 'Roll origin back to the previous release',
    blastRadius: 'All origin traffic; ~30s of 5xx during switch',
    undo: 'Re-deploy the current release',
    followUpMitigationId: 'rem_mit',
    mitigationExists: true,
    provenance: PROV,
  };

  it('INV-4: always temporary===true and includes blastRadius + undo (FR-003)', () => {
    const p = buildFastStabilization(base);
    expect(p.temporary).toBe(true);
    expect(p.track).toBe('fast-stabilization');
    expect(p.blastRadius).toBeTruthy();
    expect(p.undo).toBeTruthy();
  });

  it('INV-3: throws if followUpMitigationId is missing when a mitigation exists (FR-004)', () => {
    expect(() => buildFastStabilization({ ...base, followUpMitigationId: undefined })).toThrow(/follow/i);
  });

  it('does NOT throw when no mitigation exists yet (follow-up optional)', () => {
    expect(() => buildFastStabilization({ ...base, mitigationExists: false, followUpMitigationId: undefined })).not.toThrow();
  });

  it('rejects an action proposal missing blastRadius or undo (FR-003)', () => {
    expect(() => buildFastStabilization({ ...base, blastRadius: undefined })).toThrow(/blastRadius/);
    expect(() => buildFastStabilization({ ...base, undo: undefined })).toThrow(/undo/);
  });

  it('INV-6: provenance≥1 OR insufficientEvidence===true (SC-006)', () => {
    expect(buildFastStabilization(base).insufficientEvidence).toBe(false);
    const noEvidence = buildFastStabilization({ ...base, provenance: [] });
    expect(noEvidence.insufficientEvidence).toBe(true);
    expect(noEvidence.provenance).toEqual([]);
  });

  it('honest none sentinel: kind:none, temporary still true, no action required (FR-014)', () => {
    const none = buildFastStabilization({ remediationId: 'rem_fast', kind: 'none', mitigationExists: false });
    expect(none.kind).toBe('none');
    expect(none.temporary).toBe(true);
    expect(none.actionType).toBe('none');
  });
});

describe('buildProductionMitigation (US2)', () => {
  it('known root cause + stable fix → an action proposal that names the root cause', () => {
    const p = buildProductionMitigation({
      remediationId: 'rem_mit',
      rootCause: 'Deploy d-991 shipped a bad origin config',
      rootCauseConfidence: 0.8,
      stableFix: 'Add a config-schema gate to the deploy pipeline',
      provenance: PROV,
    });
    expect(p.kind).toBe('action');
    expect(p.rootCauseUndetermined).toBe(false);
    expect(p.rootCause).toContain('d-991');
    expect(p.stableFix).toBeTruthy();
    expect(p.insufficientEvidence).toBe(false);
  });

  it('INV-5: unknown root cause → kind:none, rootCauseUndetermined===true, NO fabricated fix (FR-005/FR-014)', () => {
    const p = buildProductionMitigation({ remediationId: 'rem_mit' });
    expect(p.kind).toBe('none');
    expect(p.rootCauseUndetermined).toBe(true);
    expect(p.rootCause).toBe('');
    expect(p.stableFix).toBe('');
  });

  it('a root cause without a stable fix is still honest "undetermined" (no half-fabrication)', () => {
    const p = buildProductionMitigation({ remediationId: 'rem_mit', rootCause: 'maybe the cache?' });
    expect(p.kind).toBe('none');
    expect(p.rootCauseUndetermined).toBe(true);
    expect(p.stableFix).toBe('');
  });

  it('INV-6: provenance≥1 OR insufficientEvidence===true (SC-006)', () => {
    const p = buildProductionMitigation({ remediationId: 'rem_mit', rootCause: 'x', stableFix: 'y' });
    expect(p.insufficientEvidence).toBe(true); // no provenance passed
  });
});
