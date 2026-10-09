// cluster-events.spec.ts: specs/20261003-020000-k8s-cluster-agent (task S9). The two event
// payload schemas and the involvement fold: involved until a later uninvolved for the same
// connection, idempotent, seq-ordered whatever the input order, malformed rows skipped, and
// re-involving after a removal is live again.
import {
  ClusterInvolvedPayloadSchema,
  ClusterUninvolvedPayloadSchema,
  HUMAN_ONLY_EVENT_TYPES,
  SERVER_ONLY_EVENT_TYPES,
  foldClusterInvolvement,
} from '../src';

const involved = (seq: number, connectionId: string, reason = 'person') => ({
  seq,
  type: 'cluster.involved',
  payload: { connectionId, cluster: connectionId, reason },
});
const uninvolved = (seq: number, connectionId: string) => ({ seq, type: 'cluster.uninvolved', payload: { connectionId } });

describe('cluster events', () => {
  it('cluster.involved is server-only and cluster.uninvolved human-only', () => {
    expect(SERVER_ONLY_EVENT_TYPES).toContain('cluster.involved');
    expect(HUMAN_ONLY_EVENT_TYPES).toContain('cluster.uninvolved');
    expect(HUMAN_ONLY_EVENT_TYPES as readonly string[]).not.toContain('cluster.involved');
  });

  it('validates the payloads', () => {
    expect(ClusterInvolvedPayloadSchema.safeParse({ connectionId: 'prod-eu', cluster: 'prod-eu', reason: 'person' }).success).toBe(true);
    expect(ClusterInvolvedPayloadSchema.safeParse({ connectionId: 'prod eu', cluster: 'x', reason: 'person' }).success).toBe(false);
    expect(ClusterInvolvedPayloadSchema.safeParse({ connectionId: 'p', cluster: 'x', reason: 'because' }).success).toBe(false);
    expect(
      ClusterInvolvedPayloadSchema.safeParse({
        connectionId: 'p',
        cluster: 'x',
        reason: 'match',
        matches: [{ hint: { kind: 'service', value: 'checkout-api' }, kind: 'Deployment', namespace: 'shop', name: 'checkout-api' }],
      }).success,
    ).toBe(true);
    expect(ClusterUninvolvedPayloadSchema.safeParse({ connectionId: 'prod-eu' }).success).toBe(true);
  });

  it('folds involvement per connection, in seq order', () => {
    const live = foldClusterInvolvement([uninvolved(5, 'a'), involved(1, 'a'), involved(2, 'b'), involved(3, 'b', 'match')]);
    expect([...live.keys()]).toEqual(['kubernetes/b']);
    expect(live.get('kubernetes/b')).toEqual({ connectionId: 'b', integrationId: 'kubernetes', cluster: 'b', reason: 'person', seq: 2 });
  });

  it('a cluster added again after a removal is live again; malformed rows are skipped', () => {
    const live = foldClusterInvolvement([
      involved(1, 'a'),
      uninvolved(2, 'a'),
      { seq: 3, type: 'cluster.involved', payload: { cluster: 'no connection' } },
      { seq: BigInt(4), type: 'cluster.involved', payload: { connectionId: 'a', cluster: 'a', reason: 'person' } },
    ]);
    expect(live.get('kubernetes/a')?.seq).toBe(4);
    expect(live.size).toBe(1);
  });

  // specs/20261003-030000-mysql-signals: a MySQL agent and a cluster may share a connection id;
  // they are folded apart, and an event without integrationId is a cluster's.
  it('folds per integration and connection', () => {
    const live = foldClusterInvolvement([
      { seq: 1, type: 'cluster.involved', payload: { connectionId: 'orders', cluster: 'orders', reason: 'person' } },
      { seq: 2, type: 'cluster.involved', payload: { connectionId: 'orders', integrationId: 'mysql', cluster: 'orders prod', reason: 'person' } },
      { seq: 3, type: 'cluster.uninvolved', payload: { connectionId: 'orders' } },
    ]);
    expect([...live.keys()]).toEqual(['mysql/orders']);
    expect(live.get('mysql/orders')).toMatchObject({ integrationId: 'mysql', cluster: 'orders prod' });
    expect(ClusterInvolvedPayloadSchema.safeParse({ connectionId: 'p', integrationId: 'postgres', cluster: 'x', reason: 'person' }).success).toBe(false);
  });
});
