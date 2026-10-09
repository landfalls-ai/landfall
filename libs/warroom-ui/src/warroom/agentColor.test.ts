import { HUE_COUNT, agentColor } from './agentColor';

const HUE_RE = /^var\(--hue-([1-4])\)$/;

describe('agentColor (R17: theme-aware hue tokens)', () => {
  it('returns a var(--hue-N) reference, never a literal color', () => {
    for (const id of ['alice', 'h-bob', 'user_123', 'diagnosis-agent', 'edge:carol:tab-1']) {
      expect(agentColor(id)).toMatch(HUE_RE);
    }
  });

  it('is deterministic for the same id', () => {
    expect(agentColor('alice')).toBe(agentColor('alice'));
  });

  it('spreads ids across all four hues', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) seen.add(agentColor(`user-${i}`));
    expect(seen.size).toBe(HUE_COUNT);
  });

  it('falls back to the first hue for a missing id', () => {
    expect(agentColor(undefined)).toBe('var(--hue-1)');
    expect(agentColor(null)).toBe('var(--hue-1)');
    expect(agentColor('')).toBe('var(--hue-1)');
  });

  it('has no special case for the diagnosis agent (Beacon renders on --ac elsewhere)', () => {
    expect(agentColor('diagnosis-agent')).toMatch(HUE_RE);
  });
});
