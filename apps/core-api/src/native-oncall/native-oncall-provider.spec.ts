// native-oncall-provider.spec.ts — the native OnCallProvider
// (specs/20261017-130858-native-oncall, R4, review #6, #11, #17): the shared
// conformance battery, configured and unconfigured, plus what the battery
// cannot see (stable levels with waits and skips, unmerged current/next,
// leavers as gaps, and another tenant's ids answering nothing).
import { runOnCallProviderConformance } from '@landfall/integrations/conformance';
import type { OnCallProvider } from '@landfall/integrations';
import { NativeOnCallProvider } from './native-oncall-provider';
import { emptyState, fakePrisma, type FakeState } from './native-oncall.fake-prisma';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const S1 = '0199a0f0-0000-7000-8000-0000000000a1';
const S2 = '0199a0f0-0000-7000-8000-0000000000a2';
const P1 = '0199a0f0-0000-7000-8000-0000000000b1';
const P2 = '0199a0f0-0000-7000-8000-0000000000b2';
const U1 = '0199a0f0-0000-7000-8000-0000000000c1';
const U2 = '0199a0f0-0000-7000-8000-0000000000c2';
const U3 = '0199a0f0-0000-7000-8000-0000000000c3';
const NOW = Date.parse('2026-09-07T12:00:00.000Z');

function state(): FakeState {
  const s = emptyState();
  s.orgs.push(
    { id: T1, slug: 'acme', oncallSource: 'landfall', oncallDefaultPolicyId: P1 },
    { id: T2, slug: 'other', oncallSource: null, oncallDefaultPolicyId: null },
  );
  s.users.push(
    { id: U1, displayName: 'Alice', email: 'alice@acme.example' },
    { id: U2, displayName: 'Bob', email: 'bob@acme.example' },
    { id: U3, displayName: null, email: 'carol@acme.example' },
  );
  for (const u of [U1, U2, U3]) s.memberships.push({ tenantId: T1, userId: u, status: 'active' });
  s.schedules.push(
    { id: S1, tenantId: T1, name: 'Platform primary', timeZone: 'Europe/London', archivedAt: null },
    { id: S2, tenantId: T1, name: 'Platform secondary', timeZone: 'Europe/London', archivedAt: null },
  );
  // Weekly from Monday 31 Aug 09:00 BST (08:00Z): Alice, then Bob from 7 Sep 08:00Z.
  s.layers.push({
    id: 'L1',
    tenantId: T1,
    scheduleId: S1,
    name: 'Weekly',
    precedence: 1,
    startsAtLocal: '2026-08-31T09:00',
    endsAtLocal: null,
    shiftKind: 'weekly',
    shiftHours: null,
    handoffTime: '09:00',
    memberUserIds: [U1, U2],
    restrictions: [],
  });
  // S2 has no layers: nobody is ever on call there.
  s.policies.push({
    id: P1,
    tenantId: T1,
    name: 'Platform',
    steps: [
      { targets: [{ kind: 'schedule', id: S1 }], waitMinutes: 5 },
      { targets: [{ kind: 'user', id: U3 }], waitMinutes: 10 },
    ],
    repeat: 0,
  });
  return s;
}

const report = runOnCallProviderConformance('NativeOnCallProvider', () => new NativeOnCallProvider(fakePrisma(state())), {
  configuredTenantId: T1,
  unconfiguredTenantId: T2,
  escalationPolicyIds: [P1],
  scheduleIds: [S1],
});

describe('NativeOnCallProvider beyond the battery', () => {
  it('declares every capability, so the battery skipped nothing', () => {
    expect(report.skipped).toEqual([]);
  });

  it('readOnCall with no ids answers step 1 of the default policy, as primary, with name and email from users', async () => {
    const p = new NativeOnCallProvider(fakePrisma(state()));
    await expect(p.readOnCall({}, { tenantId: T1, nowMs: NOW })).resolves.toEqual({
      outcome: 'resolved',
      responders: [{ id: U2, name: 'Bob', email: 'bob@acme.example', role: 'primary', escalationPolicyRef: P1 }],
    });
  });

  it('readSchedules answers the unmerged current and next shift with real boundaries', async () => {
    const p = new NativeOnCallProvider(fakePrisma(state()));
    const [r] = await p.readSchedules({ scheduleIds: [S1] }, { tenantId: T1, nowMs: NOW });
    expect(r).toMatchObject({
      scheduleId: S1,
      outcome: 'resolved',
      current: { startsAt: '2026-09-07T08:00:00.000Z', endsAt: '2026-09-14T08:00:00.000Z', responders: [{ id: U2, name: 'Bob' }] },
      next: { startsAt: '2026-09-14T08:00:00.000Z', endsAt: '2026-09-21T08:00:00.000Z', responders: [{ id: U1, name: 'Alice' }] },
    });
  });

  it('expands repeat into stable levels with waits, and keeps a step with nobody on call as skipped', async () => {
    const s = state();
    s.policies[0].steps = [
      { targets: [{ kind: 'schedule', id: S1 }], waitMinutes: 5 },
      { targets: [{ kind: 'schedule', id: S2 }], waitMinutes: 10 },
    ];
    s.policies[0].repeat = 1;
    const [r] = await new NativeOnCallProvider(fakePrisma(s)).readEscalationPolicy({ policyIds: [P1] }, { tenantId: T1, nowMs: NOW });
    expect(r.stableLevels).toBe(true);
    expect(r.levels.map((l) => [l.level, l.waitMinutes, l.responders.map((x) => x.id), l.scheduleIds])).toEqual([
      [1, 5, [U2], [S1]],
      [2, 10, [], [S2]],
      [3, 5, [U2], [S1]],
      [4, 10, [], [S2]],
    ]);
    expect(r.levels[1].skipped).toEqual({ reason: 'nobody-on-call', scheduleIds: [S2], scheduleNames: ['Platform secondary'] });
  });

  it('a member who left is a gap, not a page to a former member (FR-006)', async () => {
    const s = state();
    s.memberships = s.memberships.filter((m) => m.userId !== U2);
    const p = new NativeOnCallProvider(fakePrisma(s));
    await expect(p.readOnCall({}, { tenantId: T1, nowMs: NOW })).resolves.toEqual({ outcome: 'no-oncall', responders: [] });
    const [sched] = await p.readSchedules({ scheduleIds: [S1] }, { tenantId: T1, nowMs: NOW });
    expect(sched.outcome).toBe('no-coverage');
  });

  it('another tenant’s policy or schedule ids answer nothing (FR-014)', async () => {
    const s = state();
    s.orgs[1] = { ...s.orgs[1], oncallSource: 'landfall', oncallDefaultPolicyId: P2 };
    s.policies.push({ id: P2, tenantId: T2, name: 'Theirs', steps: [{ targets: [{ kind: 'schedule', id: S1 }], waitMinutes: 5 }], repeat: 0 });
    const p = new NativeOnCallProvider(fakePrisma(s));
    // T2 asks for T1's policy and schedule.
    await expect(p.readEscalationPolicy({ policyIds: [P1] }, { tenantId: T2, nowMs: NOW })).resolves.toEqual([{ policyId: P1, levels: [] }]);
    await expect(p.readSchedules({ scheduleIds: [S1] }, { tenantId: T2, nowMs: NOW })).resolves.toEqual([
      { scheduleId: S1, outcome: 'no-coverage', current: null, next: null },
    ]);
    // And T2's own policy targeting T1's schedule resolves to nobody.
    const [theirs] = await p.readEscalationPolicy({ policyIds: [P2] }, { tenantId: T2, nowMs: NOW });
    expect(theirs.levels[0].responders).toEqual([]);
  });

  it('landfall source without a default policy is not configured: reads throw, the default is undefined', async () => {
    const s = state();
    s.orgs[0].oncallDefaultPolicyId = null;
    const p = new NativeOnCallProvider(fakePrisma(s));
    await expect(p.readOnCall({}, { tenantId: T1, nowMs: NOW })).rejects.toThrow(/not configured/);
    await expect(p.defaultEscalationPolicyIds({ tenantId: T1 })).resolves.toBeUndefined();
  });

  it('never routes by category in this slice', async () => {
    const port: OnCallProvider = new NativeOnCallProvider(fakePrisma(state()));
    await expect(port.categoryEscalationPolicyId('security', { tenantId: T1 })).resolves.toBeUndefined();
  });
});
