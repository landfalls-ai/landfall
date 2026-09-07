// oncall-provider-conformance.ts — the conformance battery every OnCallProvider
// must pass (pluggable-core FR-006, spec edge case "the conformance suite is run
// against an implementation that partially supports the port"). Deliberately NOT
// exported from the `@landfall/integrations` barrel: it is test tooling, reached
// as `@landfall/integrations/conformance`.
//
// Contract, per capability declared by `capabilities()`:
//   • always: `readOnCall` returns a shaped result; an unconfigured tenant is an
//     honest throw (never a fabricated responder); `page()` returns the draft
//     unchanged in every field the comms gate reads and never sends.
//   • schedules: `readSchedules` returns one entry per requested id.
//   • escalationPolicies: `readEscalationPolicy` returns one entry per id with
//     1-based ascending levels; `defaultEscalationPolicyIds` is undefined or a
//     non-empty list.
//   • a capability declared FALSE is skipped and reported; declared TRUE but
//     rejecting is a failure.
import type {
  OnCallPageDraft,
  OnCallProvider,
  OnCallProviderContext,
} from '../src/oncall-provider';

export interface OnCallConformanceFixture {
  /** A tenant the provider IS configured for. */
  readonly configuredTenantId: string;
  /** A tenant the provider is NOT configured for (expected: an honest throw). */
  readonly unconfiguredTenantId?: string;
  /** Ids the configured tenant's provider knows. */
  readonly escalationPolicyIds: string[];
  readonly scheduleIds: string[];
}

/** Which capabilities were skipped because the provider declared them off. */
export interface OnCallConformanceReport {
  skipped: string[];
}

export function runOnCallProviderConformance(
  name: string,
  makeProvider: () => OnCallProvider | Promise<OnCallProvider>,
  fixture: OnCallConformanceFixture,
): OnCallConformanceReport {
  const report: OnCallConformanceReport = { skipped: [] };
  let provider: OnCallProvider;
  const ctx = (): OnCallProviderContext => ({ tenantId: fixture.configuredTenantId, nowMs: Date.parse('2026-09-07T12:00:00.000Z') });

  describe(`OnCallProvider conformance: ${name}`, () => {
    beforeAll(async () => {
      provider = await makeProvider();
      const caps = provider.capabilities();
      if (!caps.schedules) report.skipped.push('schedules');
      if (!caps.escalationPolicies) report.skipped.push('escalationPolicies');
      if (!caps.paging) report.skipped.push('paging');
    });

    it('names itself and declares its capabilities as booleans', () => {
      expect(typeof provider.name).toBe('string');
      expect(provider.name.length).toBeGreaterThan(0);
      const caps = provider.capabilities();
      for (const k of ['schedules', 'escalationPolicies', 'paging'] as const) expect(typeof caps[k]).toBe('boolean');
    });

    it('readOnCall returns a shaped result for a configured tenant', async () => {
      const res = await provider.readOnCall({ escalationPolicyIds: fixture.escalationPolicyIds }, ctx());
      expect(['resolved', 'no-oncall']).toContain(res.outcome);
      expect(Array.isArray(res.responders)).toBe(true);
      for (const r of res.responders) {
        expect(typeof r.id).toBe('string');
        expect(typeof r.name).toBe('string');
        expect(['primary', 'secondary', 'other']).toContain(r.role);
      }
      if (res.outcome === 'no-oncall') expect(res.responders).toHaveLength(0);
    });

    it('readOnCall for an unconfigured tenant is an honest throw, never a fabricated responder', async () => {
      if (!fixture.unconfiguredTenantId) return;
      await expect(provider.readOnCall({ escalationPolicyIds: fixture.escalationPolicyIds }, { tenantId: fixture.unconfiguredTenantId })).rejects.toThrow(/not configured/);
    });

    it('readSchedules returns one entry per requested id (or is declared unsupported)', async () => {
      if (!provider.capabilities().schedules) {
        await expect(provider.readSchedules({ scheduleIds: fixture.scheduleIds }, ctx())).rejects.toThrow();
        return;
      }
      const res = await provider.readSchedules({ scheduleIds: fixture.scheduleIds }, ctx());
      expect(res.map((s) => s.scheduleId)).toEqual(fixture.scheduleIds);
      for (const s of res) {
        expect(['resolved', 'no-coverage', 'lookup-failed']).toContain(s.outcome);
        if (s.outcome === 'resolved') expect(s.current || s.next).toBeTruthy();
        for (const shift of [s.current, s.next]) {
          if (!shift) continue;
          expect(Number.isFinite(Date.parse(shift.startsAt))).toBe(true);
          expect(Number.isFinite(Date.parse(shift.endsAt))).toBe(true);
        }
      }
    });

    it('readEscalationPolicy returns 1-based ascending levels per policy (or is declared unsupported)', async () => {
      if (!provider.capabilities().escalationPolicies) {
        await expect(provider.readEscalationPolicy({ policyIds: fixture.escalationPolicyIds }, ctx())).rejects.toThrow();
        return;
      }
      const res = await provider.readEscalationPolicy({ policyIds: fixture.escalationPolicyIds }, ctx());
      expect(res.map((p) => p.policyId)).toEqual(fixture.escalationPolicyIds);
      for (const p of res) {
        p.levels.forEach((l, i) => {
          expect(l.level).toBe(i + 1);
          expect(l.responders.length).toBeGreaterThan(0);
        });
      }
    });

    it('defaultEscalationPolicyIds is undefined or a non-empty list of strings', async () => {
      const ids = await provider.defaultEscalationPolicyIds(ctx());
      if (ids === undefined) return;
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(typeof id).toBe('string');
    });

    it('page() hands back a draft for the comms gate and sends nothing', async () => {
      const draft: OnCallPageDraft = {
        kind: 'page',
        channel: 'U0CONFORMANCE',
        body: 'conformance page',
        responderId: 'r-conformance',
        idempotencyKey: 'page:conformance:1',
        dashboardUrl: 'https://app.example/j/abc',
        onboardingSnippet: 'landfall join …',
      };
      if (!provider.capabilities().paging) {
        await expect(provider.page(draft, ctx())).rejects.toThrow();
        return;
      }
      const out = await provider.page(draft, ctx());
      // The gate reads these; a provider may re-address `channel`/`body` but
      // must not change what the draft IS.
      expect(out.kind).toBe('page');
      expect(out.responderId).toBe(draft.responderId);
      expect(out.idempotencyKey).toBe(draft.idempotencyKey);
      expect(out.dashboardUrl).toBe(draft.dashboardUrl);
      expect(out.onboardingSnippet).toBe(draft.onboardingSnippet);
      expect(typeof out.channel).toBe('string');
      expect(typeof out.body).toBe('string');
    });

    it('has no member that could send (FR-009: the port cannot bypass the approval gate)', () => {
      const proto = Object.getPrototypeOf(provider) as object;
      const members = new Set([...Object.getOwnPropertyNames(proto), ...Object.keys(provider)]);
      for (const forbidden of ['send', 'sendMessage', 'notify', 'dispatch', 'trigger']) expect(members.has(forbidden)).toBe(false);
    });
  });

  return report;
}
