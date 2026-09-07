// adapter-shape.spec.ts — pins the RemediationAdapter member set (pluggable-core
// T110, research R20, contracts/phase-3-ports.md). The type-level assertion
// fails `tsc` if any member is added or removed; the runtime check keeps the
// shipped in-memory adapter honest against the same list.
import type { Equal, Expect } from '@landfall/testing';
import { InMemoryRemediationAdapter, type RemediationAdapter } from '../src';

type _AdapterMembers = Expect<Equal<keyof RemediationAdapter, 'name' | 'capabilities' | 'describe' | 'dryRun'>>;

const PORT_MEMBERS = new Set(['name', 'capabilities', 'describe', 'dryRun']);

function ownMemberNames(instance: object): string[] {
  const names = new Set<string>(Object.keys(instance));
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(instance))) {
    if (key !== 'constructor') names.add(key);
  }
  return [...names];
}

describe('RemediationAdapter port shape (T110)', () => {
  it('the in-memory adapter exposes only members of the port', () => {
    const adapter = new InMemoryRemediationAdapter('test');
    const extra = ownMemberNames(adapter).filter((m) => !PORT_MEMBERS.has(m));
    expect(extra).toEqual([]);
  });

  it('the in-memory adapter previews without touching anything and refuses production', () => {
    const adapter = new InMemoryRemediationAdapter('test');
    expect(adapter.capabilities()).toEqual({ dryRun: true });
    expect(adapter.describe().name).toBe('memory');
    expect(() => new InMemoryRemediationAdapter('production')).toThrow(/must never be used in production/);
  });

  it('dryRun echoes the proposal with simulated: true', async () => {
    const adapter = new InMemoryRemediationAdapter('test');
    const proposal = {
      remediationId: 'rem-1',
      actionType: 'rollback-origin',
      params: { deployId: 'd-42' },
      description: 'roll back the origin deploy',
      dryRunPreview: 'aws deploy rollback d-42',
    };
    const result = await adapter.dryRun(proposal);
    expect(result.simulated).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.proposal).toEqual(proposal);
    expect(result.wouldTouch).toBe('aws deploy rollback d-42');
  });
});
