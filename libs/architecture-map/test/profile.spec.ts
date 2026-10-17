import { normalizeProcessProfile, PROFILE_TEXT_MAX } from '../src/profile';

const redact = (s: string) => s.replace(/AKIA[A-Z0-9]{16}/g, '[REDACTED]');

describe('normalizeProcessProfile', () => {
  it('accepts a full profile and trims text', () => {
    const r = normalizeProcessProfile({ owner: '  Payments team ', criticalityTier: 1, rtoMinutes: 30, workaround: 'Take orders by phone', affectedWho: 'EU customers' }, redact);
    expect(r).toEqual({ ok: true, profile: { owner: 'Payments team', criticalityTier: 1, rtoMinutes: 30, workaround: 'Take orders by phone', affectedWho: 'EU customers' } });
  });

  it('clears anything left out and treats empty text as null', () => {
    const r = normalizeProcessProfile({ owner: '   ', criticalityTier: 2 }, redact);
    expect(r).toEqual({ ok: true, profile: { owner: null, criticalityTier: 2, rtoMinutes: null, workaround: null, affectedWho: null } });
  });

  it('redacts secrets in free text through the injected redactor', () => {
    const r = normalizeProcessProfile({ workaround: 'use key AKIAABCDEFGHIJKLMNOP' }, redact);
    expect(r.ok && r.profile.workaround).toBe('use key [REDACTED]');
  });

  it.each([
    [{ criticalityTier: 0 }],
    [{ criticalityTier: 5 }],
    [{ criticalityTier: 1.5 }],
    [{ criticalityTier: '1' }],
    [{ rtoMinutes: 0 }],
    [{ rtoMinutes: -5 }],
    [{ rtoMinutes: 2.5 }],
    [{ owner: 42 }],
    [{ workaround: 'x'.repeat(PROFILE_TEXT_MAX + 1) }],
    ['nope'],
    [['a']],
  ])('rejects %j', (bad) => {
    expect(normalizeProcessProfile(bad, redact).ok).toBe(false);
  });

  it('accepts a missing profile as an empty one', () => {
    expect(normalizeProcessProfile(undefined, redact)).toEqual({ ok: true, profile: { owner: null, criticalityTier: null, rtoMinutes: null, workaround: null, affectedWho: null } });
  });
});
