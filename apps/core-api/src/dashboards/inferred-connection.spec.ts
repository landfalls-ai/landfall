// inferred-connection.spec.ts — feature 046, FR-042a/FR-042c, SC-026.
//
// The DURABLE half of FR-042: whatever the agent infers is written into the
// signed scope ONCE, at build time. It is never re-evaluated per render, so a
// widget cannot change which account it reads after a human has looked at it.
import type { Scope } from '@landfall/dashboard-engine';
import type { StoredIntegration } from '@landfall/integrations';
import { withInferredConnection } from './dashboards.engine';

const ORG = '11111111-1111-4111-8111-111111111111';

const BASE: Scope = {
  tenantId: ORG,
  sources: ['cloudwatch'],
  operations: ['getMetricStatistics'],
  resources: ['cloudfront/5xxErrorRate'],
};

const connection = (connectionId: string, nonSecrets: Record<string, unknown>): StoredIntegration => ({
  integrationId: 'aws',
  connectionId,
  configured: true,
  nonSecrets,
  secretKeys: [],
  configuredAt: '2026-08-02T00:00:00.000Z',
});

const PROD = connection('production', { accountId: '111122223333', region: 'us-east-1' });
const STAGING = connection('staging', { accountId: '444455556666', region: 'us-east-1' });

describe('withInferredConnection (FR-042a)', () => {
  it('pins the inferred connection into the durable scope, with the evidence it inferred from', () => {
    const scope = withInferredConnection(
      BASE,
      { identifiers: ['arn:aws:cloudwatch:us-east-1:444455556666:alarm:origin-5xx'] },
      [PROD, STAGING],
    );
    expect(scope.connectionId).toBe('staging');
    // FR-042: recorded so a wrong inference can be DIAGNOSED, not merely observed.
    expect(scope.connectionEvidence).toContain('444455556666');
  });

  it('SC-026 — with a context that names NOTHING, the widget is built unresolved rather than pointed at one', () => {
    const scope = withInferredConnection(BASE, {}, [PROD, STAGING]);
    expect(scope.connectionId).toBeUndefined();
  });

  it('SC-026 — with a context that names TWO equally, the widget is built unresolved rather than tiebroken', () => {
    const scope = withInferredConnection(BASE, { region: 'us-east-1' }, [PROD, STAGING]);
    expect(scope.connectionId).toBeUndefined();
  });

  it('never overwrites a connection already pinned — inference happens ONCE (FR-042a)', () => {
    const pinned: Scope = { ...BASE, connectionId: 'production' };
    const scope = withInferredConnection(
      pinned,
      { identifiers: ['arn:aws:ecs:us-east-1:444455556666:service/web'] },
      [PROD, STAGING],
    );
    expect(scope.connectionId).toBe('production');
  });

  it('leaves the scope untouched when there is no incident context to infer from', () => {
    expect(withInferredConnection(BASE, undefined, [PROD, STAGING])).toEqual(BASE);
    expect(withInferredConnection(BASE, { region: 'us-east-1' }, [])).toEqual(BASE);
  });

  it('with exactly one connection the question does not arise — FR-023 already answers it', () => {
    expect(withInferredConnection(BASE, {}, [PROD]).connectionId).toBe('production');
  });
});
