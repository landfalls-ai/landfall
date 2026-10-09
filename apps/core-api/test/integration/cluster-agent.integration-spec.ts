// cluster-agent.integration-spec.ts: specs/20261003-020000-k8s-cluster-agent (task S10).
//
// A TypeScript fake agent speaks Landfall Agent Protocol v1 (contracts/agent-protocol.md)
// to the real app over HTTP, against Postgres, Redis, NATS and OpenFGA containers:
//
//   an administrator adds a cluster and mints a token (the install command comes back once);
//   every authentication failure is the same 401; a heartbeat before register is 409; the
//   token binds to the first cluster that registers and refuses another (409 bound-elsewhere);
//   heartbeat makes the card Connected with the versions; a held poll ends empty; matches are
//   refused not-offered; a cluster read for an incident that does not involve the cluster is
//   refused and the catalog does not list it; a person involves it, the catalog lists it, a
//   read is queued, the fake agent polls the job and answers it, and the read returns the
//   agent's raw; a late answer is 410; uninvolving refuses again; rotating keeps the old token
//   for the overlap; deregister shows Uninstalled; revoking refuses the next call; and the
//   token resolver works on a `landfall_app` (RLS-enforcing) connection while a direct read
//   of the token table there sees nothing.
import request from 'supertest';
import type { Server } from 'node:http';
import { resolveAgentTokenByHash } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { appRoleClient, assertDefaultDeny, provisionRlsAndAppRole } from './rls-role';
import { AgentProtocolService } from '../../src/cluster-agents/agent-protocol.service';
import { hashAgentToken } from '../../src/cluster-agents/agent-token';

jest.setTimeout(240_000);

const UID = 'a1b2c3d4-5e6f-4a7b-8c9d-000000000001';
const OTHER_UID = 'ffffffff-5e6f-4a7b-8c9d-000000000002';

describe('Landfall cluster agent, server side (specs/20261003-020000-k8s-cluster-agent)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let owner: string;
  const slug = 'cluster-agent-org';
  let token: string;
  let incidentId: string;

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const agent = (t: string, connection = 'prod-eu') => ({ Authorization: `Bearer ${t}`, 'X-Landfall-Connection': connection });

  const registerBody = (clusterUid = UID) => ({
    agent: { version: '0.1.0', build: 'release' },
    identity: { kind: 'cluster', clusterUid, clusterName: 'prod-eu' },
    kubernetes: { version: 'v1.31.4+k3s1', nodeCount: 3 },
    modules: [
      {
        name: 'kubernetes',
        capabilities: {
          operations: ['k8s.workloads.status', 'k8s.events', 'k8s.rollouts', 'k8s.pods', 'k8s.topology', 'k8s.resources'].map((id) => ({ id })),
          logs: false,
          nodeComponent: false,
        },
      },
    ],
  });

  async function clusters(): Promise<Array<Record<string, unknown>>> {
    const res = await request(server).get(`/o/${slug}/integrations/kubernetes/clusters`).set(auth(owner)).expect(200);
    return res.body.clusters as Array<Record<string, unknown>>;
  }

  async function catalog(): Promise<string[]> {
    const res = await request(server).get(`/o/${slug}/incidents/${incidentId}/plugins`).set(auth(owner)).expect(200);
    return (res.body as Array<{ source: string; connectionId?: string }>).map((p) => `${p.source}/${p.connectionId ?? ''}`);
  }

  function invokeEvents(): Promise<request.Response> {
    return request(server)
      .post(`/o/${slug}/incidents/${incidentId}/plugins/kubernetes/invoke`)
      .set(auth(owner))
      .send({ operation: 'k8s.events', params: { namespace: 'shop' } })
      .then((r) => r);
  }

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    // A held poll is 25 s in production; a second here keeps the suite quick.
    stack.app.get(AgentProtocolService).pollHoldMs = 1_000;
    owner = await onboardUser(stack.app, 'cluster-agent-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth(owner)).send({ name: 'Cluster Agent Org', slug }).expect(201);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('an administrator adds a cluster and mints a token; the install command comes back once', async () => {
    await request(server)
      .post(`/o/${slug}/integrations/kubernetes/connections`)
      .set(auth(owner))
      .send({ connectionId: 'prod-eu', label: 'prod-eu', config: { clusterName: 'prod-eu' } })
      .expect(201);
    expect((await clusters())[0]).toMatchObject({ connectionId: 'prod-eu', state: 'never', token: { live: false } });

    const minted = await request(server).post(`/o/${slug}/integrations/kubernetes/connections/prod-eu/agent-token`).set(auth(owner)).expect(201);
    token = minted.body.token as string;
    expect(token).toMatch(/^lfa_[0-9A-Za-z]{40}$/);
    expect(minted.body).toMatchObject({ rotated: false, connectionId: 'prod-eu' });
    expect(minted.body.helmInstall).toContain(`--set token=${token}`);
    expect(minted.body.helmInstall).toContain('--set landfall.connectionId=prod-eu');
    // The list never carries the token, only its last four.
    const listed = JSON.stringify(await clusters());
    expect(listed).not.toContain(token);
    expect(listed).toContain(token.slice(-4));
  });

  it('every authentication failure is the same 401 {"error":"unauthorized"}', async () => {
    const attempts = [
      request(server).post('/agents/v1/heartbeat').send({ health: { status: 'ok' } }),
      request(server).post('/agents/v1/heartbeat').set(agent('lfa_short')).send({ health: { status: 'ok' } }),
      request(server).post('/agents/v1/heartbeat').set(agent(`lfa_${'Z'.repeat(40)}`)).send({ health: { status: 'ok' } }),
      request(server).post('/agents/v1/heartbeat').set(agent(token, 'staging')).send({ health: { status: 'ok' } }),
      request(server).post('/agents/v1/register').set({ Authorization: `Bearer ${token}` }).send(registerBody()),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
    }
  });

  it('a heartbeat before register is 409; register binds the token; another cluster is 409 bound-elsewhere', async () => {
    const early = await request(server).post('/agents/v1/heartbeat').set(agent(token)).send({ health: { status: 'ok' } }).expect(409);
    expect(early.body).toEqual({ error: 'not-registered' });

    const registered = await request(server).post('/agents/v1/register').set(agent(token)).send(registerBody()).expect(200);
    expect(registered.body).toEqual({ connectionId: 'prod-eu', heartbeatSeconds: 30, pollSeconds: 25, minAgentVersion: '0.1.0', config: {} });

    const elsewhere = await request(server).post('/agents/v1/register').set(agent(token)).send(registerBody(OTHER_UID)).expect(409);
    expect(elsewhere.body).toEqual({ error: 'bound-elsewhere', boundTo: 'a1b2c3d4' });

    const old = await request(server)
      .post('/agents/v1/register')
      .set(agent(token))
      .send({ ...registerBody(), agent: { version: '0.0.1' } })
      .expect(426);
    expect(old.body).toEqual({ error: 'agent-too-old', minAgentVersion: '0.1.0' });
  });

  it('heartbeat makes the cluster Connected with its versions; a held poll ends empty; matches are refused', async () => {
    await request(server)
      .post('/agents/v1/heartbeat')
      .set(agent(token))
      .send({ health: { status: 'ok' }, kubernetes: { nodeCount: 4 }, resources: { memoryBytes: 52428800, cpuMillicores: 12, bufferFillRatio: 0.1 } })
      .expect(200, { configVersion: 1 });
    expect((await clusters())[0]).toMatchObject({
      state: 'connected',
      agentVersion: '0.1.0',
      kubernetesVersion: 'v1.31.4+k3s1',
      token: { live: true, boundTo: 'a1b2c3d4' },
    });

    const poll = await request(server).post('/agents/v1/poll').set(agent(token)).send({ offerVersion: 0, inFlight: [] }).expect(200);
    expect(poll.body).toEqual({ offerVersion: 0, offersFull: false, offers: [], withdrawn: [], jobs: [] });

    const matches = await request(server)
      .post('/agents/v1/matches')
      .set(agent(token))
      .send({ offerVersion: 0, incidentRef: 'a1b2c3d4e5f6a7b8', matches: [{ hint: { kind: 'service', value: 'checkout-api' }, kind: 'Deployment', namespace: 'shop', name: 'checkout-api' }] })
      .expect(200);
    expect(matches.body).toEqual({ accepted: [], refused: [{ index: 0, reason: 'not-offered' }] });
  });

  it('the cluster is neither listed nor readable for an incident that does not involve it', async () => {
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth(owner))
      .send({ title: 'checkout 5xx', entityHint: 'service:checkout-api', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;
    expect(await catalog()).not.toContain('kubernetes/prod-eu');
    const refused = await invokeEvents();
    expect(refused.status).toBe(201);
    expect(refused.body).toMatchObject({ partial: true, error: expect.stringMatching(/^cluster-not-involved/) });
  });

  it('once a person involves it, a read is queued, the fake agent answers, and the raw comes back', async () => {
    const involved = await request(server).post(`/o/${slug}/incidents/${incidentId}/clusters/prod-eu/involve`).set(auth(owner)).expect(201);
    expect(involved.body).toMatchObject({ type: 'cluster.involved', payload: { connectionId: 'prod-eu', cluster: 'prod-eu', reason: 'person' } });
    await request(server).post(`/o/${slug}/incidents/${incidentId}/clusters/prod-eu/involve`).set(auth(owner)).expect(400);
    expect(await catalog()).toContain('kubernetes/prod-eu');

    const read = invokeEvents();
    let job: { jobId: string; operation: string; params: Record<string, unknown>; incidentRef?: string; deadlineAt: string } | undefined;
    for (let i = 0; i < 10 && !job; i++) {
      const poll = await request(server).post('/agents/v1/poll').set(agent(token)).send({ offerVersion: 0, inFlight: [] }).expect(200);
      job = poll.body.jobs[0];
    }
    expect(job).toMatchObject({ operation: 'k8s.events', params: { namespace: 'shop' } });
    expect(job!.incidentRef).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(job)).not.toContain(incidentId);
    const raw = { events: [{ at: new Date().toISOString(), type: 'Warning', reason: 'BackOff', message: 'Back-off restarting failed container', object: { kind: 'Pod', namespace: 'shop', name: 'checkout-api-7d9' }, count: 4 }] };
    await request(server)
      .post(`/agents/v1/results/${job!.jobId}`)
      .set(agent(token))
      .send({ source: 'kubernetes', operation: 'k8s.events', params: { namespace: 'shop' }, fetchedAt: new Date().toISOString(), raw, partial: false })
      .expect(200, { ok: true });
    const answered = await read;
    expect(answered.status).toBe(201);
    expect(answered.body).toMatchObject({ source: 'kubernetes', operation: 'k8s.events', raw });
    expect(answered.body.partial).toBeUndefined();

    // A result for a job nobody is waiting on any more (or never issued) is 410.
    await request(server)
      .post('/agents/v1/results/00000000-0000-4000-8000-000000000000')
      .set(agent(token))
      .send({ source: 'kubernetes', operation: 'k8s.events', params: {}, fetchedAt: new Date().toISOString(), raw: {} })
      .expect(410);
  });

  it('uninvolving takes it out of the catalog and refuses reads again', async () => {
    const out = await request(server).post(`/o/${slug}/incidents/${incidentId}/clusters/prod-eu/uninvolve`).set(auth(owner)).expect(201);
    expect(out.body).toMatchObject({ type: 'cluster.uninvolved', payload: { connectionId: 'prod-eu' } });
    expect(await catalog()).not.toContain('kubernetes/prod-eu');
    expect((await invokeEvents()).body).toMatchObject({ partial: true, error: expect.stringMatching(/^cluster-not-involved/) });
    // The generic append route refuses both types.
    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/events`)
      .set(auth(owner))
      .send({ type: 'cluster.involved', expectedSeq: 99, payload: { connectionId: 'prod-eu', cluster: 'prod-eu', reason: 'person' } })
      .expect(403);
  });

  it('rotation keeps the old token for the overlap; deregister shows Uninstalled; revoke refuses the next call', async () => {
    const rotated = await request(server).post(`/o/${slug}/integrations/kubernetes/connections/prod-eu/agent-token`).set(auth(owner)).expect(201);
    expect(rotated.body.rotated).toBe(true);
    const next = rotated.body.token as string;
    expect(next).not.toBe(token);
    await request(server).post('/agents/v1/heartbeat').set(agent(token)).send({ health: { status: 'ok' } }).expect(200);
    await request(server).post('/agents/v1/heartbeat').set(agent(next)).send({ health: { status: 'degraded', reason: 'buffer full' } }).expect(200);
    expect((await clusters())[0]).toMatchObject({ state: 'degraded', reason: 'buffer full' });

    await request(server).post('/agents/v1/deregister').set(agent(next)).send({ reason: 'uninstall' }).expect(200);
    expect((await clusters())[0]).toMatchObject({ state: 'uninstalled' });

    await request(server).delete(`/o/${slug}/integrations/kubernetes/connections/prod-eu/agent-token`).set(auth(owner)).expect(200, { revoked: true });
    for (const t of [token, next]) {
      const res = await request(server).post('/agents/v1/heartbeat').set(agent(t)).send({ health: { status: 'ok' } });
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
    }
    expect((await clusters())[0]).toMatchObject({ state: 'revoked', token: { live: false } });
  });

  it('the token resolver works on a landfall_app connection, where a direct read of the table sees nothing', async () => {
    const fresh = await request(server).post(`/o/${slug}/integrations/kubernetes/connections/prod-eu/agent-token`).set(auth(owner)).expect(201);
    const live = fresh.body.token as string;
    await provisionRlsAndAppRole(stack.prisma, ['integration_agent_tokens', 'incidents']);
    const appRole = appRoleClient(process.env.DATABASE_URL as string);
    try {
      await assertDefaultDeny(appRole);
      expect(await appRole.integrationAgentToken.findMany({ where: { tokenHash: hashAgentToken(live) } })).toHaveLength(0);
      const resolved = await resolveAgentTokenByHash(appRole, hashAgentToken(live));
      expect(resolved).toMatchObject({ integrationId: 'kubernetes', connectionId: 'prod-eu' });
      expect(resolved?.tenantId).toMatch(/^[0-9a-f-]{36}$/);
      // A revoked token never resolves, through the function either.
      expect(await resolveAgentTokenByHash(appRole, hashAgentToken(token))).toBeUndefined();
    } finally {
      await appRole.$disconnect();
    }
    // And the app, now going through the SECURITY DEFINER function, still authenticates it.
    await request(server).post('/agents/v1/register').set(agent(live)).send(registerBody()).expect(200);
  });

  // Found on production 2026-10-04: removing a MySQL connection left its agent token live, because
  // removal revoked only for the kubernetes integration. Removing any agent connection revokes it.
  it.each([
    ['kubernetes', { clusterName: 'gone-eu' }],
    ['mysql', { name: 'gone-eu' }],
  ])('removing a %s connection refuses its agent token at the next call', async (integration, config) => {
    await request(server)
      .post(`/o/${slug}/integrations/${integration}/connections`)
      .set(auth(owner))
      .send({ connectionId: 'gone-eu', label: 'gone-eu', config })
      .expect(201);
    const minted = await request(server).post(`/o/${slug}/integrations/${integration}/connections/gone-eu/agent-token`).set(auth(owner)).expect(201);
    const live = minted.body.token as string;
    await request(server).delete(`/o/${slug}/integrations/${integration}/connections/gone-eu`).set(auth(owner)).expect(200);
    const res = await request(server).post('/agents/v1/heartbeat').set(agent(live, 'gone-eu')).send({ health: { status: 'ok' } });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'unauthorized' });
  });
});
