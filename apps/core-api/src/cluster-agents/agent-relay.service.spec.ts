// agent-relay.service.spec.ts: specs/20261003-020000-k8s-cluster-agent (S6). The relay
// refuses a read with no incident, for an incident the cluster is not involved in, and for an
// agent that is not connected, before anything is queued; a queued job carries an opaque
// incident ref and a deadline; an answer comes back; no answer is a timeout.
import { InMemoryKeyValueStore, InMemoryPubSub } from '@landfall/kv';
import type { LiveClusterInvolvement } from '@landfall/contracts';
import { AgentJobQueue, InMemoryAgentJobListStore } from '../kv/agent-job-queue';
import type { AgentLivenessStore, AgentView } from './agent-liveness';
import { AgentRelayService, incidentRefFor } from './agent-relay.service';
import type { ClusterInvolvementPort } from './cluster-involvement.reader';

const T = '11111111-1111-4111-8111-111111111111';
const INC = '22222222-2222-4222-8222-222222222222';

function build(opts: { involved?: string[]; state?: AgentView['state'] } = {}) {
  const queue = new AgentJobQueue(new InMemoryAgentJobListStore(), new InMemoryKeyValueStore({ nodeEnv: 'test' }), new InMemoryPubSub({ nodeEnv: 'test' }));
  const liveness = {
    view: async (_t: string, connectionId: string) => ({
      connectionId,
      state: opts.state ?? 'connected',
      meta: { modules: [{ name: 'kubernetes', operations: ['k8s.events'], logs: true, nodeComponent: false }], agent: { version: '0.1.0' } },
    }),
  } as unknown as AgentLivenessStore;
  const involvement: ClusterInvolvementPort = {
    involved: async () =>
      new Map((opts.involved ?? ['prod-eu']).map((c): [string, LiveClusterInvolvement] => [`kubernetes/${c}`, { connectionId: c, integrationId: 'kubernetes', cluster: c, reason: 'person', seq: 1 }])),
  };
  return { relay: new AgentRelayService(queue, liveness, involvement), queue };
}

const req = (over: Record<string, unknown> = {}) => ({
  tenantId: T,
  connectionId: 'prod-eu',
  incidentId: INC,
  operation: 'k8s.events',
  params: { namespace: 'shop' },
  timeoutMs: 2_000,
  ...over,
});

describe('AgentRelayService', () => {
  it('refuses before queueing: no incident, not involved, agent not connected', async () => {
    const { relay, queue } = build({ involved: ['staging'] });
    expect(await relay.invoke(req({ incidentId: undefined }))).toMatchObject({ ok: false, code: 'cluster-not-involved' });
    expect(await relay.invoke(req())).toMatchObject({ ok: false, code: 'cluster-not-involved' });
    expect(await build({ state: 'unreachable' }).relay.invoke(req())).toMatchObject({ ok: false, code: 'agent-not-connected' });
    expect(await queue.take(T, 'kubernetes/prod-eu')).toEqual([]);
  });

  it('queues a job with an opaque incident ref and returns the agent answer', async () => {
    const { relay, queue } = build();
    const pending = relay.invoke(req());
    let jobs: Awaited<ReturnType<typeof queue.take>> = [];
    for (let i = 0; i < 50 && jobs.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 5));
      jobs = await queue.take(T, 'kubernetes/prod-eu');
    }
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ operation: 'k8s.events', params: { namespace: 'shop' }, incidentRef: incidentRefFor(T, 'kubernetes/prod-eu', INC) });
    expect(jobs[0].incidentRef).not.toContain(INC);
    expect(jobs[0].incidentRef).toMatch(/^[0-9a-f]{16}$/);
    await queue.storeResult(jobs[0].jobId, JSON.stringify({ raw: { events: [] }, fetchedAt: '2026-10-03T12:00:00Z' }));
    await expect(pending).resolves.toEqual({ ok: true, result: { raw: { events: [] }, fetchedAt: '2026-10-03T12:00:00Z' } });
  });

  it('times out when the agent does not answer', async () => {
    const { relay } = build();
    const outcome = await relay.invoke(req({ timeoutMs: 20 }));
    expect(outcome).toMatchObject({ ok: false, code: 'timeout' });
  }, 10_000);

  it('describes what the agent registered', async () => {
    const { relay } = build();
    await expect(relay.describe(T, 'prod-eu')).resolves.toEqual({ state: 'connected', operations: ['k8s.events'], logs: true, agentVersion: '0.1.0' });
  });
});
