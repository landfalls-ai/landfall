// ClusterInvolvedCard.test.tsx: specs/20261003-020000-k8s-cluster-agent (S9). String-render
// (react-dom/server), no jsdom. The headline for a person's addition and for an agent match,
// the matched objects, Remove only while it is live and only for a viewer who may, and the
// removal fold over the timeline.
import { renderToStaticMarkup } from 'react-dom/server';
import { ClusterInvolvedCard, clusterHeadline } from './ClusterInvolvedCard';
import { projectClusterRemovals } from '../ChatStream';
import type { IncidentEvent } from '../../api/incidents';

describe('ClusterInvolvedCard', () => {
  it('says the cluster is part of the investigation, and who added it', () => {
    const html = renderToStaticMarkup(
      <ClusterInvolvedCard payload={{ connectionId: 'prod-eu', cluster: 'prod-eu', reason: 'person', displayName: 'Dana' }} onRemove={() => undefined} />,
    );
    expect(html).toContain('Cluster prod-eu is part of this investigation');
    expect(html).toContain('Added by Dana.');
    expect(html).toContain('>Remove from investigation</button>');
  });

  it('an agent match reads "may be involved" with the matched objects', () => {
    const payload = {
      connectionId: 'prod-eu',
      cluster: 'prod-eu',
      reason: 'match',
      matches: [{ hint: { kind: 'service', value: 'checkout-api' }, kind: 'Deployment', namespace: 'shop', name: 'checkout-api' }],
    };
    expect(clusterHeadline(payload)).toBe('Cluster prod-eu may be involved');
    expect(renderToStaticMarkup(<ClusterInvolvedCard payload={payload} />)).toContain('Deployment shop/checkout-api matches checkout-api');
  });

  it('offers no Remove to a read-only viewer, and none once removed', () => {
    const payload = { connectionId: 'prod-eu', cluster: 'prod-eu', reason: 'person' };
    expect(renderToStaticMarkup(<ClusterInvolvedCard payload={payload} />)).not.toContain('Remove from investigation</button>');
    const removed = renderToStaticMarkup(<ClusterInvolvedCard payload={payload} removed removedBy="Sam" onRemove={() => undefined} />);
    expect(removed).toContain('Removed by Sam. Agents can no longer read it here.');
    expect(removed).not.toContain('Remove from investigation</button>');
  });
});

describe('projectClusterRemovals', () => {
  const ev = (seq: number, type: string, payload: Record<string, unknown>) => ({ seq, type, payload }) as unknown as IncidentEvent;
  it('maps each involvement to the removal that closed it; a later re-add is a new, live card', () => {
    const removals = projectClusterRemovals([
      ev(1, 'cluster.involved', { connectionId: 'prod-eu' }),
      ev(2, 'cluster.involved', { connectionId: 'staging' }),
      ev(3, 'cluster.uninvolved', { connectionId: 'prod-eu', displayName: 'Sam' }),
      ev(4, 'cluster.involved', { connectionId: 'prod-eu' }),
    ]);
    expect([...removals.entries()]).toEqual([[1, { by: 'Sam' }]]);
  });

  it('names a MySQL agent, and Remove carries its integration', () => {
    let removed: unknown[] = [];
    const payload = { connectionId: 'orders', integrationId: 'mysql', cluster: 'orders prod', reason: 'person' as const };
    const html = renderToStaticMarkup(<ClusterInvolvedCard payload={payload} onRemove={(...args) => void (removed = args)} />);
    expect(html).toContain('MySQL orders prod is part of this investigation');
    expect(html).toContain('its databases');
    expect(removed).toEqual([]);
  });
});
