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
    expect([...live.keys()]).toEqual(['b']);
    expect(live.get('b')).toEqual({ connectionId: 'b', cluster: 'b', reason: 'person', seq: 2 });
  });

  it('a cluster added again after a removal is live again; malformed rows are skipped', () => {
    const live = foldClusterInvolvement([
      involved(1, 'a'),
      uninvolved(2, 'a'),
      { seq: 3, type: 'cluster.involved', payload: { cluster: 'no connection' } },
      { seq: BigInt(4), type: 'cluster.involved', payload: { connectionId: 'a', cluster: 'a', reason: 'person' } },
    ]);
    expect(live.get('a')?.seq).toBe(4);
    expect(live.size).toBe(1);
  });
});
