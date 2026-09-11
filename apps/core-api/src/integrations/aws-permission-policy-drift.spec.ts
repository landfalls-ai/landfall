// aws-permission-policy-drift.spec.ts — 604-aws-iam-onboarding (FR-015, Story 3
// / issue #607, T017, research.md R5, senior design review S2).
//
// Lives in apps/core-api (never libs/integrations): it needs to read BOTH
// `@landfall/integrations` (the generator's exported action-list constants) and
// `@landfall/signals` (the LIVE CloudWatchPlugin catalog) — `libs/integrations`
// cannot take that second dependency without an Nx cycle, since `libs/signals`
// already imports `@landfall/integrations`.
import { BASE_ACTIONS, ARCHITECTURE_MAP_ACTIONS, OPTIONAL_ACTIONS } from '@landfall/integrations';
import { CloudWatchPlugin, defaultSourceFactories } from '@landfall/signals';

describe('AWS permission-policy drift guard (FR-015)', () => {
  it('the set of registered AWS-integrationId source factories is exactly the known, reviewed set (a loud guard against an UNREVIEWED new plugin silently going unchecked by this test — epic #627 landed GuardDuty/Security Hub/WAF, sharing the "aws" integrationId, WHILE this feature was in flight; none of the three is a permission-policy generator input yet — this feature scoped its least-privilege policy to CloudWatch\'s own usage only, spec.md Out of Scope — so this guard names them explicitly rather than silently widening what it accepts)', () => {
    const awsFactorySourceIds = defaultSourceFactories()
      .filter((f) => f.integrationId === 'aws')
      .map((f) => f.sourceId)
      .sort();
    expect(awsFactorySourceIds).toEqual(['cloudwatch', 'guardduty', 'securityhub', 'wafv2']);
  });

  it("CloudWatchPlugin.operations()'s iamActions/permissionTier fields, grouped, equal aws-policy-generator.ts's exported BASE_ACTIONS/ARCHITECTURE_MAP_ACTIONS/OPTIONAL_ACTIONS exactly", () => {
    const plugin = new CloudWatchPlugin({ region: 'us-east-1', accessKeyId: 'x', secretAccessKey: 'y' });
    const byTier: Record<'core' | 'architecture-map' | 'optional', Set<string>> = {
      core: new Set(),
      'architecture-map': new Set(),
      optional: new Set(),
    };

    for (const op of plugin.operations()) {
      if (!op.iamActions || op.iamActions.length === 0) continue;
      const tier = op.permissionTier ?? 'core';
      for (const action of op.iamActions) byTier[tier].add(action);
    }

    expect([...byTier.core].sort()).toEqual([...BASE_ACTIONS].sort());
    expect([...byTier['architecture-map']].sort()).toEqual([...ARCHITECTURE_MAP_ACTIONS].sort());
    expect([...byTier.optional].sort()).toEqual([...OPTIONAL_ACTIONS].sort());
  });

  it('every operation that declares iamActions also declares an explicit permissionTier (no operation silently defaults into "core" by omission)', () => {
    const plugin = new CloudWatchPlugin({ region: 'us-east-1', accessKeyId: 'x', secretAccessKey: 'y' });
    const withoutTier = plugin
      .operations()
      .filter((op) => op.iamActions && op.iamActions.length > 0 && !op.permissionTier);
    expect(withoutTier).toEqual([]);
  });
});
