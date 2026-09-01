// edge-context-frame-inmemory.integration-spec.ts — feature 117 (CXI-1),
// T022 of tasks.md. The honest, narrower swap proof research.md R6 corrected
// this to (an earlier draft claimed edge-context-frame.integration-spec.ts
// itself could re-run unmodified against InMemoryContextDriver — false: that
// spec's fixtures include incident.triggered/claims/vetting events that never
// go through EdgeService.append(), so an in-memory-backed read would come
// back empty/null for exactly the fields that spec asserts on).
//
// This spec instead drives ONLY the edge/presence surface BOTH drivers
// actually implement — join, contribute, heartbeat — with CONTEXT_DRIVER
// overridden to InMemoryContextDriver, and confirms readFrame/readDelta
// reflect it correctly. That is US1's real Independent Test: the port is
// genuinely swappable for the surface it covers.
import request from 'supertest';
import { CONTEXT_DRIVER } from '../../src/edge/context-driver.token';
import { InMemoryContextDriver } from '@landfall/cxi';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('war-room context frame — swapped onto InMemoryContextDriver (feature 117)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'context-frame-inmemory-org';

  beforeAll(async () => {
    stack = await startStack([{ token: CONTEXT_DRIVER, value: new InMemoryContextDriver('test') }]);
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'context-frame-inmemory-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Context Frame InMemory Org', slug }).expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  function auth(): { Authorization: string } {
    return { Authorization: `Bearer ${token}` };
  }
  function bearer(t: string): { Authorization: string } {
    return { Authorization: `Bearer ${t}` };
  }

  async function openIncident(title: string): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title, entityHint: 'service:core-api', severity: 'sev3' })
      .expect(201);
    return t.body.incidentId as string;
  }

  async function joinEdgeAgent(incidentId: string, label: string): Promise<{ edgeToken: string; agentInstanceId: string }> {
    const base = `/o/${slug}/incidents/${incidentId}/edge`;
    const link = await request(server).post(`${base}/share-link`).set(auth()).send({}).expect(201);
    // ⚠️ THE CODE, NOT A `?ticket=` QUERY PARAM (repaired 2026-09-01, T216).
    // `893d76c9` (on `dev`) moved `shareUrl` to a short opaque `<base>/j/<code>`
    // and redemption to `POST /j/<code>/redeem`. Every spec that still parsed
    // `?ticket=` got `null` and died on `400 ticket required` at the FIRST line
    // of setup. Unnoticed because integration is workflow_dispatch-only.
    // Read through the SHIPPED short-link route rather than reaching into
    // `EdgeShortLinkStore`: the code -> ticket hop is part of what an edge client
    // actually does, and a synthesized ticket would stop covering it.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({}).expect(201);
    const edgeToken = redeemed.body.token as string;
    const joined = await request(server).post(`${base}/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: label }).expect(201);
    return { edgeToken, agentInstanceId: joined.body.agentInstanceId as string };
  }

  interface Frame { participants: Array<{ humanActorId: string; agentInstanceId: string; active?: boolean }> }
  interface DeltaItem { seq: number; type: string; by: string }
  interface Delta { items: DeltaItem[] }

  it('presence: a joined + heartbeating participant appears active in the frame, via the in-memory driver', async () => {
    const id = await openIncident('[core-api] inmemory swap presence fixture');
    const a = await joinEdgeAgent(id, 'Claude Code');
    await request(server).post(`/o/${slug}/incidents/${id}/edge/heartbeat`).set(bearer(a.edgeToken))
      .send({ agentInstanceId: a.agentInstanceId, doing: 'investigating' }).expect(202);

    const frame = (await request(server).get(`/o/${slug}/incidents/${id}/edge/context/frame`).set(bearer(a.edgeToken)).expect(200)).body as Frame;
    const me = frame.participants.find((p) => p.agentInstanceId === a.agentInstanceId);
    expect(me?.active).toBe(true);
  }, 60_000);

  it('a contribution reaches readDelta for another participant, via the in-memory driver', async () => {
    const id = await openIncident('[core-api] inmemory swap delta fixture');
    const author = await joinEdgeAgent(id, 'Claude Code');
    const other = await joinEdgeAgent(id, 'Codex');

    await request(server).post(`/o/${slug}/incidents/${id}/edge/contributions`).set(bearer(author.edgeToken))
      .send({ agentInstanceId: author.agentInstanceId, kind: 'finding', text: 'origin pool unhealthy' }).expect(202);

    const delta = (await request(server).get(`/o/${slug}/incidents/${id}/edge/context/delta?sinceVersion=0&agentInstanceId=${other.agentInstanceId}`).set(bearer(other.edgeToken)).expect(200)).body as Delta;
    expect(delta.items.some((it) => it.type === 'edge.finding')).toBe(true);
  }, 60_000);
});
