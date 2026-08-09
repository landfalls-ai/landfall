// downgrade.spec.ts — FR-015: does the exact claim a memory entry rested on
// still hold up, asked again later against the recorded seq (R5).
import { isSourceClaimStillAdmitted } from '../src/downgrade';

const ref = { incidentId: 'inc-1', seq: 42 };

describe('isSourceClaimStillAdmitted', () => {
  it('is false when the claim is now quarantined, regardless of admission', () => {
    expect(isSourceClaimStillAdmitted(ref, new Set([42]), new Set([42]))).toBe(false);
  });

  it('is true when the claim is verified, even if not in admittedSeqs', () => {
    expect(isSourceClaimStillAdmitted(ref, new Set(), new Set(), new Set([42]))).toBe(true);
  });

  it('is true when no admission information exists at all (no evidence of demotion)', () => {
    expect(isSourceClaimStillAdmitted(ref, new Set(), new Set())).toBe(true);
  });

  it('is false when other claims are admitted but this one no longer is (a real demotion)', () => {
    expect(isSourceClaimStillAdmitted(ref, new Set(), new Set([1, 2, 3]))).toBe(false);
  });

  it('is true when this claim remains among the admitted set', () => {
    expect(isSourceClaimStillAdmitted(ref, new Set(), new Set([42]))).toBe(true);
  });
});
