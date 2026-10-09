// agent-protocol.service.spec.ts: specs/20261003-020000-k8s-cluster-agent (S4). The protocol
// against the contract: register binds on first use, refuses another identity (409 with the
// first 8 of the bound uid) and an old agent (426), keeps only operations from the closed
// list; heartbeat and poll before register are 409 not-registered; poll returns queued jobs
// at once, holds when there are none and is released by an enqueue or a disconnect; matches
// are all refused not-offered (milestone 1); a result is accepted once, only for this
// connection's job, and 410 after the deadline.
import { ConflictException, GoneException, HttpException } from '@nestjs/common';
import { InMemoryKeyValueStore, InMemoryPubSub } from '@landfall/kv';
import type { PrismaService } from '@landfall/persistence';
import { AgentJobQueue, InMemoryAgentJobListStore } from '../kv/agent-job-queue';
import { AgentLivenessStore } from './agent-liveness';
import { AgentProtocolService, type PollAbort } from './agent-protocol.service';
import { HeartbeatBodySchema, RegisterBodySchema, versionBelow, type RegisterBody } from './agent-protocol.schemas';
import { FakeTable, fakePrisma, tokenRow } from './test-fixtures/fakes';

const T = '11111111-1111-4111-8111-111111111111';
const UID = 'a1b2c3d4-0000-4000-8000-000000000001';

function build() {
  const configs = new FakeTable();
  configs.rows.push({ tenantId: T, integrationId: 'kubernetes', connectionId: 'prod-eu', agentState: null, lastSeenAt: null, agentMeta: null });
  const tokens = new FakeTable();
  const token = tokenRow({ tenantId: T, connectionId: 'prod-eu', tokenHash: 'h' });
  tokens.rows.push(token);
  const prisma = fakePrisma({ integrationConfig: configs, integrationAgentToken: tokens }) as PrismaService;
  const kv = new InMemoryKeyValueStore({ nodeEnv: 'test' });
  const queue = new AgentJobQueue(new InMemoryAgentJobListStore(), kv, new InMemoryPubSub({ nodeEnv: 'test' }));
  const service = new AgentProtocolService(prisma, new AgentLivenessStore(prisma, kv), queue);
  const agent = { tenantId: T, integrationId: 'kubernetes' as const, connectionId: 'prod-eu', tokenId: token.id as string };
  return { service, queue, agent, configs, tokens };
}

const register = (over: Partial<Record<string, unknown>> = {}): RegisterBody =>
  RegisterBodySchema.parse({
    agent: { version: '0.1.0', build: 'release' },
    identity: { kind: 'cluster', clusterUid: UID, clusterName: 'prod-eu' },
    kubernetes: { version: 'v1.31.4+k3s1', nodeCount: 3 },
    modules: [
      {
        name: 'kubernetes',
        capabilities: {
          operations: [
            { id: 'k8s.events', kind: 'changes', description: 'Kubernetes events', params: { namespace: 'optional namespace', sinceSeconds: 'default 3600' } },
            { id: 'k8s.exec' },
          ],
          logs: false,
          nodeComponent: false,
        },
      },
    ],
    ...over,
  });

const never: PollAbort = { aborted: false, onAbort: () => undefined };

describe('AgentProtocolService', () => {
  it('register binds on first use and answers the contract', async () => {
    const { service, agent, tokens, configs } = build();
    const r = await service.register(agent, register());
    expect(r).toEqual({ connectionId: 'prod-eu', heartbeatSeconds: 30, pollSeconds: 25, minAgentVersion: '0.1.0', config: {} });
    expect(tokens.rows[0]).toMatchObject({ boundIdentity: `cluster:${UID}` });
    expect(configs.rows[0]).toMatchObject({ agentState: 'connected' });
    // Only operations on the server's closed list survive.
    expect((configs.rows[0].agentMeta as { modules: Array<{ operations: string[] }> }).modules[0].operations).toEqual(['k8s.events']);
    // The same identity again is fine.
    await expect(service.register(agent, register())).resolves.toMatchObject({ connectionId: 'prod-eu' });
  });

  it('register from another cluster is 409 bound-elsewhere with the first 8 of the bound uid', async () => {
    const { service, agent } = build();
    await service.register(agent, register());
    const other = register({ identity: { kind: 'cluster', clusterUid: 'ffffffff-0000-4000-8000-000000000009' } });
    const err = await service.register(agent, other).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toEqual({ error: 'bound-elsewhere', boundTo: 'a1b2c3d4' });
  });

  it('register below the minimum version is 426 agent-too-old', async () => {
    const { service, agent } = build();
    const err = await service.register(agent, register({ agent: { version: '0.0.9' } })).catch((e: unknown) => e);
    expect((err as HttpException).getStatus()).toBe(426);
    expect((err as HttpException).getResponse()).toEqual({ error: 'agent-too-old', minAgentVersion: '0.1.0' });
    expect(versionBelow('0.1.0-dev', '0.1.0')).toBe(false);
    expect(versionBelow('v0.2.0', '0.1.0')).toBe(false);
    expect(versionBelow('garbage', '0.1.0')).toBe(true);
  });

  it('heartbeat and poll before register are 409 not-registered', async () => {
    const { service, agent } = build();
    await expect(service.heartbeat(agent, { health: { status: 'ok' } })).rejects.toBeInstanceOf(ConflictException);
    await expect(service.poll(agent, { offerVersion: 0, inFlight: [] }, never)).rejects.toBeInstanceOf(ConflictException);
  });

  it('poll hands over queued jobs at once, with empty offers', async () => {
    const { service, agent, queue } = build();
    await service.register(agent, register());
    const deadlineAt = new Date(Date.now() + 15_000).toISOString();
    await queue.enqueue({ jobId: 'j1', tenantId: T, connectionId: 'kubernetes/prod-eu', incidentRef: 'abcd', operation: 'k8s.events', params: {}, deadlineAt });
    await expect(service.poll(agent, { offerVersion: 0, inFlight: [] }, never)).resolves.toEqual({
      offerVersion: 0,
      offersFull: false,
      offers: [],
      withdrawn: [],
      jobs: [{ jobId: 'j1', incidentRef: 'abcd', operation: 'k8s.events', params: {}, deadlineAt }],
    });
  });

  it('a held poll is released by an enqueue, ends empty after the hold, and ends on a disconnect', async () => {
    const { service, agent, queue } = build();
    await service.register(agent, register());
    service.pollHoldMs = 2_000;
    const held = service.poll(agent, { offerVersion: 3, inFlight: [] }, never);
    await new Promise((r) => setTimeout(r, 30));
    await queue.enqueue({ jobId: 'j2', tenantId: T, connectionId: 'kubernetes/prod-eu', operation: 'k8s.pods', params: {}, deadlineAt: new Date(Date.now() + 15_000).toISOString() });
    const answer = await held;
    expect(answer.jobs.map((j) => j.jobId)).toEqual(['j2']);
    expect(answer.offersFull).toBe(true);

    service.pollHoldMs = 50;
    await expect(service.poll(agent, { offerVersion: 0, inFlight: [] }, never)).resolves.toMatchObject({ jobs: [] });

    service.pollHoldMs = 10_000;
    let closed = false;
    const handlers: Array<() => void> = [];
    const abort = () => {
      closed = true;
      for (const h of handlers.splice(0)) h();
    };
    const abortable: PollAbort = {
      get aborted() {
        return closed;
      },
      onAbort: (h) => {
        handlers.push(h);
      },
    };
    const started = Date.now();
    const pending = service.poll(agent, { offerVersion: 0, inFlight: [] }, abortable);
    await new Promise((r) => setTimeout(r, 30));
    abort();
    await pending;
    expect(Date.now() - started).toBeLessThan(6_000);
  }, 20_000);

  it('refuses every match as not-offered', () => {
    const { service, agent } = build();
    expect(
      service.matches(agent, {
        offerVersion: 0,
        incidentRef: 'abcd',
        matches: [
          { hint: { kind: 'service', value: 'checkout-api' }, kind: 'Deployment', namespace: 'shop', name: 'checkout-api' },
          { hint: { kind: 'service', value: 'x' }, kind: 'Deployment', name: 'x' },
        ],
      }),
    ).toEqual({ accepted: [], refused: [{ index: 0, reason: 'not-offered' }, { index: 1, reason: 'not-offered' }] });
  });

  it('accepts a result once for its own job, and answers 410 for late, unknown and foreign jobs', async () => {
    const { service, agent, queue } = build();
    const soon = new Date(Date.now() + 15_000).toISOString();
    await queue.enqueue({ jobId: 'mine', tenantId: T, connectionId: 'kubernetes/prod-eu', operation: 'k8s.events', params: {}, deadlineAt: soon });
    await queue.enqueue({ jobId: 'theirs', tenantId: T, connectionId: 'staging', operation: 'k8s.events', params: {}, deadlineAt: soon });
    await queue.enqueue({ jobId: 'late', tenantId: T, connectionId: 'prod-eu', operation: 'k8s.events', params: {}, deadlineAt: new Date(Date.now() + 5).toISOString() });
    await new Promise((r) => setTimeout(r, 20));
    const body = { source: 'kubernetes', operation: 'k8s.events', params: {}, fetchedAt: new Date().toISOString(), raw: { events: [] } };
    await expect(service.result(agent, 'mine', body)).resolves.toEqual({ ok: true });
    expect(JSON.parse((await queue.awaitResult('mine', Date.now() + 10)) ?? '{}')).toEqual(body);
    await expect(service.result(agent, 'mine', { ...body, raw: { events: [1] } })).resolves.toEqual({ ok: true });
    expect(JSON.parse((await queue.awaitResult('mine', Date.now() + 10)) ?? '{}')).toEqual(body);
    for (const id of ['late', 'unknown', 'theirs']) {
      await expect(service.result(agent, id, body)).rejects.toBeInstanceOf(GoneException);
    }
  });

  it('deregister is final: a straggling heartbeat or poll is 409 not-registered, and a register after it is a fresh install', async () => {
    const { service, agent, configs } = build();
    // helm uninstall: the pre-delete hook rolls the Deployment, so a register lands just before the deregister.
    await service.register(agent, register());
    await service.register(agent, register());
    await service.deregister(agent, { reason: 'uninstall' });
    expect(configs.rows[0]).toMatchObject({ agentState: 'uninstalled' });
    const late = await service.heartbeat(agent, { health: { status: 'ok' } }).catch((e: unknown) => e);
    expect((late as ConflictException).getResponse()).toEqual({ error: 'not-registered' });
    await expect(service.poll(agent, { offerVersion: 0, inFlight: [] }, never)).rejects.toBeInstanceOf(ConflictException);
    expect(configs.rows[0]).toMatchObject({ agentState: 'uninstalled' });
    await service.register(agent, register());
    await expect(service.heartbeat(agent, { health: { status: 'ok' } })).resolves.toEqual({ configVersion: 1 });
    expect(configs.rows[0]).toMatchObject({ agentState: 'connected' });
  });

  it('an administrator re-bind makes the next heartbeat 409, so the agent registers again', async () => {
    const { service, agent, tokens } = build();
    await service.register(agent, register());
    tokens.rows[0].boundIdentity = null;
    await expect(service.heartbeat(agent, { health: { status: 'ok' } })).rejects.toBeInstanceOf(ConflictException);
    await service.register(agent, register({ identity: { kind: 'cluster', clusterUid: 'ffffffff-0000-4000-8000-000000000009' } }));
    expect(tokens.rows[0]).toMatchObject({ boundIdentity: 'cluster:ffffffff-0000-4000-8000-000000000009' });
  });

  it('accepts the agent\'s heartbeat as sent: module targets, null reasons', async () => {
    const { service, agent } = build();
    await service.register(agent, register());
    const body = HeartbeatBodySchema.parse({
      health: { status: 'ok', reason: null },
      kubernetes: { nodeCount: 3 },
      resources: { memoryBytes: 52428800, cpuMillicores: 12, bufferFillRatio: 0.1 },
      modules: [{ name: 'kubernetes', targets: [{ id: 'cluster', state: 'unreachable', reason: null }] }],
    });
    await expect(service.heartbeat(agent, body)).resolves.toEqual({ configVersion: 1 });
  });

  it('accepts a heartbeat whose reasons are long, cut to 200 characters, rather than refusing it', () => {
    const long = 'x'.repeat(239);
    const parsed = HeartbeatBodySchema.parse({
      health: { status: 'degraded', reason: long },
      modules: [{ name: 'mysql', targets: [{ id: 'orders-db', state: 'degraded', reason: long }] }],
    });
    expect(parsed.health.reason).toHaveLength(200);
    expect((parsed.modules?.[0] as { targets: Array<{ reason?: string }> }).targets[0]?.reason).toHaveLength(200);
    expect(() => HeartbeatBodySchema.parse({ health: { status: 'ok', reason: 'y'.repeat(5000) } })).toThrow();
  });
});
