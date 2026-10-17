// escalation-config.native.spec.ts — review #5: the standing approval's version
// covers the default native policy only when the org's source is Landfall.
// Editing that policy or switching the source changes the version (so a
// standing approval stops matching); a derived org's version never moves.
import { escalationPolicyVersionOf } from '@landfall/oncall';
import { EscalationConfigService } from './escalation-config.service';
import { emptyState, fakePrisma, type FakeState } from '../native-oncall/native-oncall.fake-prisma';

const T1 = '11111111-1111-4111-8111-111111111111';
const P1 = '0199a0f0-0000-7000-8000-0000000000b1';
const S1 = '0199a0f0-0000-7000-8000-0000000000a1';

function state(source: string | null): FakeState {
  const s = emptyState();
  s.orgs.push({ id: T1, slug: 'acme', oncallSource: source, oncallDefaultPolicyId: P1 });
  s.policies.push({ id: P1, tenantId: T1, name: 'Platform', steps: [{ targets: [{ kind: 'schedule', id: S1 }], waitMinutes: 5 }], repeat: 0, archivedAt: null });
  return s;
}

const versionOf = async (s: FakeState) => escalationPolicyVersionOf(await new EscalationConfigService(fakePrisma(s)).getByTenantId(T1));

describe('EscalationConfigService native policy fingerprint', () => {
  it('is absent for a derived org, so its approval version is the pre-feature one', async () => {
    const cfg = await new EscalationConfigService(fakePrisma(state(null))).getByTenantId(T1);
    expect(cfg).toEqual({ timeoutMinutes: 5, fallbackResponders: [] });
    expect(escalationPolicyVersionOf(cfg)).toBe(escalationPolicyVersionOf({ timeoutMinutes: 5, fallbackResponders: [] }));
  });

  it('switching the source to Landfall changes the version', async () => {
    expect(await versionOf(state('landfall'))).not.toBe(await versionOf(state(null)));
  });

  it('editing the default policy’s waits, targets or repeat changes the version; an unrelated edit does not', async () => {
    const base = await versionOf(state('landfall'));

    const wait = state('landfall');
    wait.policies[0].steps = [{ targets: [{ kind: 'schedule', id: S1 }], waitMinutes: 6 }];
    expect(await versionOf(wait)).not.toBe(base);

    const repeat = state('landfall');
    repeat.policies[0].repeat = 1;
    expect(await versionOf(repeat)).not.toBe(base);

    const renamed = state('landfall');
    renamed.policies[0].name = 'Renamed';
    expect(await versionOf(renamed)).toBe(base);
  });
});
