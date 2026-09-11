import { isHeartbeatSilent, silenceAnchor } from '../src/decision';

describe('isHeartbeatSilent', () => {
  const registeredAt = new Date('2026-09-11T00:00:00.000Z');

  it('never pinged, within deadline -> not silent', () => {
    const now = new Date('2026-09-11T00:01:00.000Z'); // 60s in, interval+grace = 90s
    expect(isHeartbeatSilent(null, registeredAt, 60, 30, now)).toBe(false);
  });

  it('never pinged, past deadline -> silent', () => {
    const now = new Date('2026-09-11T00:01:31.000Z'); // 91s in, interval+grace = 90s
    expect(isHeartbeatSilent(null, registeredAt, 60, 30, now)).toBe(true);
  });

  it('never pinged, unbounded grace is NOT given (spec.md edge case) — silent immediately after deadline even with zero grace', () => {
    const now = new Date('2026-09-11T00:01:01.000Z'); // 61s in, interval = 60s, grace = 0
    expect(isHeartbeatSilent(null, registeredAt, 60, 0, now)).toBe(true);
  });

  it('pinged, within deadline -> not silent', () => {
    const lastSeenAt = new Date('2026-09-11T01:00:00.000Z');
    const now = new Date('2026-09-11T01:00:30.000Z');
    expect(isHeartbeatSilent(lastSeenAt, registeredAt, 60, 30, now)).toBe(false);
  });

  it('pinged, past deadline -> silent, computed from lastSeenAt not registeredAt', () => {
    const lastSeenAt = new Date('2026-09-11T01:00:00.000Z');
    const now = new Date('2026-09-11T01:01:31.000Z'); // 91s after lastSeenAt
    expect(isHeartbeatSilent(lastSeenAt, registeredAt, 60, 30, now)).toBe(true);
  });

  it('exact boundary (now === deadline) is not yet silent — silence is strictly past the deadline', () => {
    const now = new Date(registeredAt.getTime() + 90_000);
    expect(isHeartbeatSilent(null, registeredAt, 60, 30, now)).toBe(false);
  });

  it('one millisecond past the boundary is silent', () => {
    const now = new Date(registeredAt.getTime() + 90_001);
    expect(isHeartbeatSilent(null, registeredAt, 60, 30, now)).toBe(true);
  });
});

describe('silenceAnchor', () => {
  const registeredAt = new Date('2026-09-11T00:00:00.000Z');

  it('returns lastSeenAt when set', () => {
    const lastSeenAt = new Date('2026-09-11T01:00:00.000Z');
    expect(silenceAnchor(lastSeenAt, registeredAt)).toBe(lastSeenAt);
  });

  it('returns registeredAt when never pinged', () => {
    expect(silenceAnchor(null, registeredAt)).toBe(registeredAt);
  });
});
