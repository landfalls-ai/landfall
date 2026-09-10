import { CONFIDENT_MATCH_THRESHOLD, clearsWriteGate, githubEvidenceScore, nameMatchScore } from './match-scoring';

describe('match-scoring (T015)', () => {
  describe('nameMatchScore', () => {
    it('scores an exact case-insensitive match at 1', () => {
      expect(nameMatchScore('checkout', 'Checkout')).toBe(1);
      expect(nameMatchScore('CHECKOUT', 'checkout')).toBe(1);
    });

    it('scores a substring match (either direction) at 0.5', () => {
      expect(nameMatchScore('checkout-service', 'checkout')).toBe(0.5);
      expect(nameMatchScore('checkout', 'checkout-service')).toBe(0.5);
    });

    it('scores no relation at 0', () => {
      expect(nameMatchScore('checkout', 'orders')).toBe(0);
    });
  });

  describe('githubEvidenceScore', () => {
    it('scores a manifest entry higher than an SDK import or env-var reference', () => {
      expect(githubEvidenceScore('manifest-entry')).toBe(1);
      expect(githubEvidenceScore('sdk-import')).toBe(0.5);
      expect(githubEvidenceScore('env-var-reference')).toBe(0.5);
      expect(githubEvidenceScore('manifest-entry')).toBeGreaterThan(githubEvidenceScore('sdk-import'));
    });
  });

  describe('clearsWriteGate / CONFIDENT_MATCH_THRESHOLD', () => {
    it('clears at and above the threshold, not below it', () => {
      expect(CONFIDENT_MATCH_THRESHOLD).toBe(0.9);
      expect(clearsWriteGate(1)).toBe(true);
      expect(clearsWriteGate(0.9)).toBe(true);
      expect(clearsWriteGate(0.89)).toBe(false);
      expect(clearsWriteGate(0.5)).toBe(false);
      expect(clearsWriteGate(0)).toBe(false);
    });
  });
});
