// agent-job-queue.spec.ts: specs/20261003-020000-k8s-cluster-agent (S6). The queue over the
// in-memory list store and ports: jobs drained oldest first, an expired job dropped, a wake
// published on enqueue, a result found by a waiter that subscribed before or after it was
// stored, and a wait that times out.
import { InMemoryKeyValueStore, InMemoryPubSub } from '@landfall/kv';
import { AgentJobQueue, InMemoryAgentJobListStore, type AgentJob } from './agent-job-queue';

const T = '11111111-1111-4111-8111-111111111111';

function build() {
  const pubsub = new InMemoryPubSub({ nodeEnv: 'test' });
  const queue = new AgentJobQueue(new InMemoryAgentJobListStore(), new InMemoryKeyValueStore({ nodeEnv: 'test' }), pubsub);
  return { queue, pubsub };
}

const job = (jobId: string, deadlineInMs = 15_000, over: Partial<AgentJob> = {}): AgentJob => ({
  jobId,
  tenantId: T,
  connectionId: 'prod-eu',
  operation: 'k8s.events',
  params: {},
  deadlineAt: new Date(Date.now() + deadlineInMs).toISOString(),
  ...over,
});

describe('AgentJobQueue', () => {
  it('drains oldest first, drops an expired job and another connection\'s', async () => {
    const { queue } = build();
    await queue.enqueue(job('a'));
    await queue.enqueue(job('expired', -1));
    await queue.enqueue(job('b'));
    await queue.enqueue(job('other', 15_000, { connectionId: 'staging' }));
    expect((await queue.take(T, 'prod-eu')).map((j) => j.jobId)).toEqual(['a', 'b']);
    expect(await queue.take(T, 'prod-eu')).toEqual([]);
    expect((await queue.take(T, 'staging')).map((j) => j.jobId)).toEqual(['other']);
  });

  it('caps a poll and keeps the rest for the next one', async () => {
    const { queue } = build();
    for (let i = 0; i < 5; i++) await queue.enqueue(job(`j${i}`));
    expect((await queue.take(T, 'prod-eu', 2)).map((j) => j.jobId)).toEqual(['j0', 'j1']);
    expect((await queue.take(T, 'prod-eu', 10)).map((j) => j.jobId)).toEqual(['j2', 'j3', 'j4']);
  });

  it('wakes a held poll on enqueue', async () => {
    const { queue } = build();
    const woken = jest.fn();
    const unsubscribe = await queue.onWake(T, 'prod-eu', woken);
    await queue.enqueue(job('a'));
    expect(woken).toHaveBeenCalledTimes(1);
    await unsubscribe();
  });

  it('hands a result to a waiter, and to one that arrives after it was stored', async () => {
    const { queue } = build();
    await queue.enqueue(job('a'));
    const waiting = queue.awaitResult('a', Date.now() + 5_000);
    await queue.storeResult('a', '{"raw":1}');
    await expect(waiting).resolves.toBe('{"raw":1}');
    await expect(queue.awaitResult('a', Date.now() + 100)).resolves.toBe('{"raw":1}');
    expect(await queue.hasResult('a')).toBe(true);
    expect((await queue.job('a'))?.operation).toBe('k8s.events');
  });

  it('times out when nothing answers', async () => {
    const { queue } = build();
    await expect(queue.awaitResult('nobody', Date.now() + 50)).resolves.toBeUndefined();
  });
});
