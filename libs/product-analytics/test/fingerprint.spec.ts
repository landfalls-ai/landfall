// fingerprint.spec.ts — the fingerprint is magnitude-independent; the marker
// round-trips through render/parse (FR-009, research.md Decision 8).
import { fingerprint, renderMarker, parseMarker, bodyMatchesFingerprint } from '../src/fingerprint';
import type { StepTransition } from '../src/funnels';

const TRANSITION: StepTransition = {
  funnelId: 'golden-path',
  from: 'landing.cta_clicked',
  to: 'signup.completed',
};

describe('fingerprint', () => {
  it('is `${funnelId}:${from}>${to}`', () => {
    expect(fingerprint(TRANSITION)).toBe('golden-path:landing.cta_clicked>signup.completed');
  });

  it('is magnitude-independent — recomputing it never takes the drop size as input', () => {
    // There is no way to even pass a magnitude to fingerprint(); this test
    // documents the guarantee: the same transition always yields the same
    // fingerprint no matter how the regression evolves.
    expect(fingerprint(TRANSITION)).toBe(fingerprint({ ...TRANSITION }));
  });
});

describe('marker render/parse round-trip', () => {
  it('round-trips through renderMarker -> parseMarker', () => {
    const fp = fingerprint(TRANSITION);
    const marker = renderMarker(fp);
    expect(marker).toBe('<!-- lf-analytics-regression: golden-path:landing.cta_clicked>signup.completed -->');
    expect(parseMarker(marker)).toBe(fp);
  });

  it('finds the marker inside a full issue body, surviving surrounding prose', () => {
    const fp = fingerprint(TRANSITION);
    const body = `${renderMarker(fp)}\n\n## What regressed\n\nSome human-edited title and text.\n`;
    expect(parseMarker(body)).toBe(fp);
    expect(bodyMatchesFingerprint(body, fp)).toBe(true);
  });

  it('returns null when no marker is present', () => {
    expect(parseMarker('just a normal issue body')).toBeNull();
  });

  it('bodyMatchesFingerprint is false for a different fingerprint', () => {
    const body = renderMarker(fingerprint(TRANSITION));
    expect(bodyMatchesFingerprint(body, 'golden-path:org.created>onboarding.completed')).toBe(false);
  });

  it('survives a human retitling the issue (title matching would have broken this)', () => {
    const fp = fingerprint(TRANSITION);
    const body = `${renderMarker(fp)}\n\n# A totally different human-chosen title\n`;
    expect(bodyMatchesFingerprint(body, fp)).toBe(true);
  });
});
