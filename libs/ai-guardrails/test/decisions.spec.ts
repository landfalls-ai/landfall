import { DEFAULT_AI_LIMITS, decideCountCap, decideModelCall, globalDailyCapRefusal, needsVerifiedEmail, type AiLimits, type DecideInput } from '../src';

const NOW = new Date('2026-10-12T12:00:00Z');

function input(over: Omit<Partial<DecideInput>, 'limits'> & { limits?: Partial<AiLimits> } = {}): DecideInput {
  const { limits, ...rest } = over;
  return {
    limits: { ...DEFAULT_AI_LIMITS, ...limits },
    kind: 'diagnosis',
    now: NOW,
    orgAiDisabled: false,
    owner: null,
    actor: null,
    orgCallsLast24h: 0,
    ...rest,
  };
}

describe('decideModelCall', () => {
  it('allows a call that breaks no limit', () => {
    expect(decideModelCall(input())).toEqual({ ok: true });
  });

  describe('the kill switch', () => {
    it('refuses every kind of call with 503 when AI is off', () => {
      for (const kind of ['diagnosis', 'chat', 'learning', 'architecture_ingest', 'embedding'] as const) {
        const d = decideModelCall(input({ kind, limits: { enabled: false } }));
        expect(d).toMatchObject({ ok: false, code: 'ai_disabled', status: 503 });
      }
    });

    it('says incidents still open, so a person is not left thinking the product is down', () => {
      const d = decideModelCall(input({ limits: { enabled: false } }));
      expect(d.ok === false && d.message).toMatch(/Incidents still open/);
    });

    it('wins over every other reason', () => {
      const d = decideModelCall(input({ limits: { enabled: false }, orgAiDisabled: true, orgCallsLast24h: 9999 }));
      expect(d.ok === false && d.code).toBe('ai_disabled');
    });
  });

  describe('the per-organization switch', () => {
    it('refuses with 403', () => {
      expect(decideModelCall(input({ orgAiDisabled: true }))).toMatchObject({ ok: false, code: 'org_ai_disabled', status: 403 });
    });
  });

  describe('verified email', () => {
    const since = new Date('2026-10-10T00:00:00Z');
    const limits = { requireVerifiedEmailSince: since };
    const before = { createdAt: new Date('2026-10-01T00:00:00Z'), emailVerified: false };
    const afterUnverified = { createdAt: new Date('2026-10-11T00:00:00Z'), emailVerified: false };
    const afterVerified = { createdAt: new Date('2026-10-11T00:00:00Z'), emailVerified: true };

    it('is off when no cutover is set', () => {
      expect(decideModelCall(input({ owner: afterUnverified }))).toEqual({ ok: true });
    });

    it('grandfathers an account created before the cutover', () => {
      expect(decideModelCall(input({ limits, owner: before }))).toEqual({ ok: true });
    });

    it('refuses an unverified owner created at or after the cutover, which covers webhook and background calls', () => {
      expect(decideModelCall(input({ limits, owner: afterUnverified }))).toMatchObject({
        ok: false,
        code: 'email_not_verified',
        status: 403,
      });
    });

    it('applies from the exact cutover instant', () => {
      expect(decideModelCall(input({ limits, owner: { createdAt: since, emailVerified: false } })).ok).toBe(false);
    });

    it('refuses when the acting person is unverified even if the owner is verified', () => {
      expect(decideModelCall(input({ limits, owner: afterVerified, actor: afterUnverified })).ok).toBe(false);
    });

    it('allows a verified owner and a verified actor', () => {
      expect(decideModelCall(input({ limits, owner: afterVerified, actor: afterVerified }))).toEqual({ ok: true });
    });

    it('needsVerifiedEmail is false for an unknown user', () => {
      expect(needsVerifiedEmail({ ...DEFAULT_AI_LIMITS, requireVerifiedEmailSince: since }, null)).toBe(false);
    });
  });

  describe('the per-organization daily cap', () => {
    it.each([
      ['diagnosis', 'diagnosisRunsPerOrgPerDay'],
      ['chat', 'chatRepliesPerOrgPerDay'],
      ['learning', 'learningPassesPerOrgPerDay'],
      ['architecture_ingest', 'architectureIngestsPerOrgPerDay'],
      ['embedding', 'embeddingCallsPerOrgPerDay'],
    ] as const)('%s uses %s', (kind, field) => {
      const cap = DEFAULT_AI_LIMITS[field];
      expect(decideModelCall(input({ kind, orgCallsLast24h: cap - 1 })).ok).toBe(true);
      expect(decideModelCall(input({ kind, orgCallsLast24h: cap }))).toMatchObject({ ok: false, code: 'org_daily_cap', status: 429 });
    });

    it('names the cap and the thing capped in the message', () => {
      const d = decideModelCall(input({ kind: 'chat', limits: { chatRepliesPerOrgPerDay: 5 }, orgCallsLast24h: 5 }));
      expect(d.ok === false && d.message).toMatch(/limit of 5 chat replies/);
    });

    it('says when room frees up, never sooner than a minute', () => {
      const oldest = new Date(NOW.getTime() - 24 * 60 * 60 * 1000 + 30_000); // frees in 30 seconds
      const d = decideModelCall(input({ orgCallsLast24h: 20, oldestCallInWindowAt: oldest }));
      expect(d.ok === false && d.retryAfterSeconds).toBe(60);
      const older = new Date(NOW.getTime() - 3 * 60 * 60 * 1000);
      const e = decideModelCall(input({ orgCallsLast24h: 20, oldestCallInWindowAt: older }));
      expect(e.ok === false && e.retryAfterSeconds).toBe(21 * 60 * 60);
    });

    it('a cap of 0 refuses outright', () => {
      expect(decideModelCall(input({ limits: { diagnosisRunsPerOrgPerDay: 0 } })).ok).toBe(false);
    });
  });

  describe('the per-incident diagnosis cap and cooldown', () => {
    it('refuses the run after the per-incident cap', () => {
      expect(decideModelCall(input({ incidentRuns: 2 })).ok).toBe(true);
      expect(decideModelCall(input({ incidentRuns: 3 }))).toMatchObject({ ok: false, code: 'incident_run_cap', status: 429 });
    });

    it('refuses a run that starts inside the cooldown, and says how long to wait', () => {
      const last = new Date(NOW.getTime() - 100_000); // 100 s ago, cooldown 120 s
      const d = decideModelCall(input({ incidentRuns: 1, lastIncidentRunAt: last }));
      expect(d).toMatchObject({ ok: false, code: 'incident_cooldown', status: 429, retryAfterSeconds: 20 });
    });

    it('allows a run once the cooldown has passed', () => {
      const last = new Date(NOW.getTime() - 121_000);
      expect(decideModelCall(input({ incidentRuns: 1, lastIncidentRunAt: last })).ok).toBe(true);
    });

    it('a cooldown of 0 disables the cooldown', () => {
      const last = new Date(NOW.getTime() - 1000);
      expect(decideModelCall(input({ limits: { diagnosisCooldownSeconds: 0 }, incidentRuns: 1, lastIncidentRunAt: last })).ok).toBe(true);
    });

    it('does not apply to other kinds', () => {
      expect(decideModelCall(input({ kind: 'chat', incidentRuns: 99, lastIncidentRunAt: NOW })).ok).toBe(true);
    });
  });
});

describe('decideCountCap', () => {
  it('allows below the cap and refuses at it', () => {
    expect(decideCountCap({ used: 9, cap: 10, what: 'incidents', per: 'a day' })).toEqual({ ok: true });
    expect(decideCountCap({ used: 10, cap: 10, what: 'incidents', per: 'a day' })).toMatchObject({
      ok: false,
      code: 'limit_reached',
      status: 429,
    });
  });

  it('says what the limit is on', () => {
    const d = decideCountCap({ used: 2, cap: 2, what: 'organizations', per: 'per person' });
    expect(d.ok === false && d.message).toMatch(/limit of 2 organizations per person/);
  });
});

describe('wording that tells the truth about whether waiting helps (review S3)', () => {
  it('a rolling window says it frees up and gives a retry hint', () => {
    const d = decideCountCap({ used: 3, cap: 3, what: 'shared files', per: 'per day' });
    expect(d.ok === false && d.message).toMatch(/frees up gradually/);
    expect(d.ok === false && d.retryAfterSeconds).toBe(60);
  });

  it('a permanent limit never says try again later and carries no retry hint', () => {
    const d = decideCountCap({ used: 2, cap: 2, what: 'organizations', per: 'per person', permanent: true });
    expect(d.ok === false && d.message).not.toMatch(/try again|later|frees up/i);
    expect(d.ok === false && d.message).toMatch(/limit, not a delay/);
    expect(d.ok === false && d.retryAfterSeconds).toBeUndefined();
  });

  it('the global daily cap is a 503 for everyone with a retry hint', () => {
    expect(globalDailyCapRefusal(200)).toMatchObject({ ok: false, code: 'global_daily_cap', status: 503, retryAfterSeconds: 3600 });
  });
});
