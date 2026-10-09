import { CONFIDENT_MATCH_THRESHOLD } from './match-scoring';
import {
  awsEcsServiceKey,
  awsExternalManagedKey,
  githubServiceKey,
  newCrossProviderServiceIndex,
  recordAwsService,
  resolveOrMintServiceKey,
} from './subject-key';

describe('subject-key (T016)', () => {
  describe('per-connection/per-account collision safety (M5)', () => {
    it('two AWS connections with an identically-named ECS service never collide', () => {
      const a = awsEcsServiceKey({ connectionId: 'conn-a' }, 'prod', 'checkout');
      const b = awsEcsServiceKey({ connectionId: 'conn-b' }, 'prod', 'checkout');
      expect(a).not.toBe(b);
    });

    it('two AWS member accounts under the SAME connection with an identically-named service never collide', () => {
      const a = awsEcsServiceKey({ connectionId: 'conn-a', accountId: '111122223333' }, 'prod', 'checkout');
      const b = awsEcsServiceKey({ connectionId: 'conn-a', accountId: '444455556666' }, 'prod', 'checkout');
      expect(a).not.toBe(b);
    });

    it('the same connection/account/cluster/service always produces the same key (FR-015 revise-in-place)', () => {
      const scope = { connectionId: 'conn-a', accountId: '111122223333' };
      expect(awsEcsServiceKey(scope, 'prod', 'checkout')).toBe(awsEcsServiceKey(scope, 'prod', 'checkout'));
    });

    it('two GitHub connections with an identically-named repo never collide', () => {
      const a = githubServiceKey('conn-a', 'checkout-service');
      const b = githubServiceKey('conn-b', 'checkout-service');
      expect(a).not.toBe(b);
    });

    it('an AWS external-managed key differs across accounts even for the same resourceId', () => {
      const a = awsExternalManagedKey({ connectionId: 'conn-a', accountId: '111122223333' }, 'rds', 'prod-orders');
      const b = awsExternalManagedKey({ connectionId: 'conn-a', accountId: '444455556666' }, 'rds', 'prod-orders');
      expect(a).not.toBe(b);
    });
  });

  describe('cross-provider correlation index (FR-006, data-model.md §2a, found during /speckit.analyze)', () => {
    it('reuses the AWS-derived subjectKey for a confident repo/service name match', () => {
      const index = newCrossProviderServiceIndex();
      const awsKey = awsEcsServiceKey({ connectionId: 'conn-a' }, 'prod', 'checkout');
      recordAwsService(index, 'checkout', awsKey);

      const resolution = resolveOrMintServiceKey(index, 'checkout', 'gh-conn', 'checkout-service', CONFIDENT_MATCH_THRESHOLD);

      expect(resolution.correlatedWithAws).toBe(true);
      expect(resolution.subjectKey).toBe(awsKey);
    });

    it('mints its own GitHub-only key when no AWS-derived match exists (Edge Case: checked-in but abandoned)', () => {
      const index = newCrossProviderServiceIndex();
      recordAwsService(index, 'orders', awsEcsServiceKey({ connectionId: 'conn-a' }, 'prod', 'orders'));

      const resolution = resolveOrMintServiceKey(index, 'payments', 'gh-conn', 'payments-service', CONFIDENT_MATCH_THRESHOLD);

      expect(resolution.correlatedWithAws).toBe(false);
      expect(resolution.subjectKey).toBe(githubServiceKey('gh-conn', 'payments-service'));
    });

    it('does not correlate on a merely substring (weak) match — mints its own key instead', () => {
      const index = newCrossProviderServiceIndex();
      recordAwsService(index, 'checkout', awsEcsServiceKey({ connectionId: 'conn-a' }, 'prod', 'checkout'));

      // "checkout-legacy" only substring-matches "checkout" (score 0.5), below the 0.9 gate.
      const resolution = resolveOrMintServiceKey(index, 'checkout-legacy', 'gh-conn', 'checkout-legacy-service', CONFIDENT_MATCH_THRESHOLD);

      expect(resolution.correlatedWithAws).toBe(false);
    });
  });
});
