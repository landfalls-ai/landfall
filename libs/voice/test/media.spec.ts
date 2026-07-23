// media.spec.ts — feature 020b: simulated media token + recording consent guard.
import { checkRecordingConsent, recordingProvenance, SimulatedMediaServerAdapter } from '../src';

describe('SimulatedMediaServerAdapter (020b)', () => {
  const a = new SimulatedMediaServerAdapter();

  it('is flagged simulated and mints a deterministic, obviously-fake token (no real SFU cred)', () => {
    const t1 = a.issueToken({ room: 'inc-1', identity: 'alice', nowMs: 1_700_000_000_000 });
    const t2 = a.issueToken({ room: 'inc-1', identity: 'alice', nowMs: 1_700_000_000_000 });
    expect(a.simulated).toBe(true);
    expect(t1.simulated).toBe(true);
    expect(t1.token.startsWith('sim.')).toBe(true); // clearly a simulation, not a JWT from a real SFU
    expect(t1).toEqual(t2); // deterministic for a fixed clock
    expect(t1.url).toBe('wss://simulated.local/rtc');
    expect(t1.expiresAt).toBe(new Date(1_700_000_000_000 + 3_600_000).toISOString());
  });

  it('encodes room + identity in the token claims', () => {
    const t = a.issueToken({ room: 'inc-9', identity: 'bob', nowMs: 1_700_000_000_000 });
    const claims = JSON.parse(Buffer.from(t.token.slice('sim.'.length), 'base64url').toString());
    expect(claims).toMatchObject({ room: 'inc-9', identity: 'bob', sim: true });
  });
});

describe('checkRecordingConsent (020b)', () => {
  it('requires explicit consent === true', () => {
    expect(checkRecordingConsent(true)).toEqual({ ok: true });
    expect(checkRecordingConsent(false).ok).toBe(false);
    expect(checkRecordingConsent(undefined).ok).toBe(false);
    expect(checkRecordingConsent('yes').ok).toBe(false); // truthy but not an explicit boolean true
    expect(checkRecordingConsent(1).ok).toBe(false);
  });
});

describe('recordingProvenance (020b)', () => {
  it('labels provenance with the adapter id + mode', () => {
    const a = new SimulatedMediaServerAdapter();
    expect(recordingProvenance(a, 'batch', 'rec/x.ogg')).toEqual({ engine: 'simulated', mode: 'batch', recordingKey: 'rec/x.ogg' });
    expect(recordingProvenance(a, 'live')).toEqual({ engine: 'simulated', mode: 'live' });
  });
});
