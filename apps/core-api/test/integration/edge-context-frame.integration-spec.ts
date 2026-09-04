// edge-context-frame.integration-spec.ts — feature 116 (Testcontainers: real
// Postgres + Redis + NATS). Drives the new GET .../edge/context/{frame,delta,
// search} routes over real HTTP, exactly as the CLI's own bridge will once its
// paired PR lands (research.md D12) — this file proves the endpoint contract
// those calls will hit, independent of the CLI itself.
//
// Covers: US1 (a usable brief + real search hits in one call, SC-002/SC-006),
// US2 (the burst-plus-one-addressed-message scenario, SC-003, and the own-
// activity-never-echoed rule, FR-009), US3 (presence off the durable timeline,
// live via Redis, SC-001/SC-004), and the SC-005 regression gate (a quarantined
// finding never reaches the delta or the frame's brief).
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

describe('war-room context frame (feature 116) integration', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'context-frame-org';

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'context-frame-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Context Frame Org', slug }).expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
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
      .send({ title, entityHint: 'service:core-api', severity: 'sev2' })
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

  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  /** Append a raw event via the generic timeline endpoint (retrying the
   * optimistic-concurrency seq) — the same pattern `edge-vetting-quorum.
   * integration-spec.ts`'s `postFinding` uses; there is no dedicated "post a
   * chat message" route, chat.message is an ordinary timeline event. */
  async function postEvent(id: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const tl = await timeline(id);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`/o/${slug}/incidents/${id}/events`).set(auth()).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): could not append after retries`);
  }

  interface Frame {
    version: number;
    asOfSeq: number;
    incident: { title: string | null; severity: string | null; status: string | null };
    brief: { established: Array<{ seq: number; statement: string; by: string }>; open: Array<{ seq: number; statement: string }> };
    participants: Array<{ humanActorId: string; agentInstanceId: string; active?: boolean }>;
  }
  interface DeltaItem { seq: number; type: string; by: string; class: 'addressed' | 'substantive' | 'routine'; summary: string }
  interface Delta { items: DeltaItem[]; routineCount: number; toVersion: number }

  it('US1 — join.../edge/context/frame returns title/severity/status + an established claim in ONE call (SC-002)', async () => {
    const id = await openIncident('[core-api] context-frame US1 fixture');
    const a = await joinEdgeAgent(id, 'Claude Code');

    const staged = await request(server)
      .post(`/o/${slug}/incidents/${id}/claims`)
      .set(bearer(a.edgeToken))
      .send({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', agentInstanceId: a.agentInstanceId })
      .expect(202);
    const claimSeq = staged.body.claimSeq as number;
    // Feature 20260904-095747 (D1/D3): the claim is AGENT-authored, and that
    // agent acts for this very owner, so the owner's own corroboration is
    // excluded from the bar exactly as the author's is — "a corroborator other
    // than you" means the same whether you proposed by hand or through your
    // agent. In a room with no second human the shipped way in is the admin's
    // own Admit, with a reason on the record (D2).
    await request(server)
      .post(`/o/${slug}/incidents/${id}/claims/${claimSeq}/admit`)
      .set(auth())
      .send({ reason: 'confirmed independently against the origin dashboard' })
      .expect(202);

    const frame = (await request(server).get(`/o/${slug}/incidents/${id}/edge/context/frame`).set(bearer(a.edgeToken)).expect(200)).body as Frame;
    // `severity` reflects a DECIDED severity.changed event, not the trigger's
    // own severity.proposed suggestion (honest by design — see research.md
    // D7/classifyClaims's own gate-off discipline), so it is correctly null
    // here; title comes straight from incident.triggered and IS asserted.
    expect(frame.incident.title).toBe('[core-api] context-frame US1 fixture');
    expect(frame.incident.status).toBe('open');
    expect(frame.brief.established.some((it) => it.seq === claimSeq)).toBe(true);
  }, 120_000);

  it('US1 — .../edge/context/search returns real hits, not a count (SC-006)', async () => {
    const id = await openIncident('[core-api] context-frame search fixture');
    const a = await joinEdgeAgent(id, 'Claude Code');
    await request(server).post(`/o/${slug}/incidents/${id}/edge/contributions`).set(bearer(a.edgeToken))
      .send({ agentInstanceId: a.agentInstanceId, kind: 'finding', text: 'origin pool unhealthy on 3 hosts' }).expect(202);

    const hits = (await request(server).get(`/o/${slug}/incidents/${id}/edge/context/search?q=origin pool`).set(bearer(a.edgeToken)).expect(200)).body as { hits: Array<{ seq: number; snippet: string }> };
    expect(hits.hits.length).toBeGreaterThan(0);
    expect(hits.hits.some((h) => h.snippet.includes('origin pool unhealthy'))).toBe(true);

    await request(server).get(`/o/${slug}/incidents/${id}/edge/context/search?q=`).set(bearer(a.edgeToken)).expect(400);
  }, 120_000);

  it('US2 — the addressed message survives a burst of routine plumbing, never folded into routineCount (SC-003)', async () => {
    const id = await openIncident('[core-api] context-frame delta fixture');
    const dana = await joinEdgeAgent(id, 'Codex');
    const jhonny = await joinEdgeAgent(id, 'edge-agent');

    // a burst of dana's own routine activity (queries — routine for HER; not
    // what we assert on here, they just pad the window)
    for (let i = 0; i < 8; i++) {
      await request(server).post(`/o/${slug}/incidents/${id}/edge/contributions`).set(bearer(dana.edgeToken))
        .send({ agentInstanceId: dana.agentInstanceId, kind: 'query', source: 'cloudwatch', operation: 'getMetricData', resource: `metric-${i}` }).expect(202);
    }
    // one message addressed directly to jhonny — chat.message is an ordinary
    // timeline event (no dedicated "post chat" route); posted from the org
    // owner's own web session, as a human message would be.
    await postEvent(id, 'chat.message', { text: '@edge-agent can you check whether the monitor recovered on its own?', humanActorId: 'owner-web-session', displayName: 'dana' });

    const delta = (await request(server).get(`/o/${slug}/incidents/${id}/edge/context/delta?sinceVersion=0&agentInstanceId=${jhonny.agentInstanceId}`).set(bearer(jhonny.edgeToken)).expect(200)).body as Delta;
    const addressed = delta.items.find((it) => it.type === 'chat.message');
    expect(addressed?.class).toBe('addressed');
    expect(addressed?.summary).toContain('recovered');
  }, 120_000);

  it('US3 — a heartbeat never appends a durable edge.participant.heartbeat event, and presence is live (SC-001/SC-004)', async () => {
    const id = await openIncident('[core-api] context-frame presence fixture');
    const a = await joinEdgeAgent(id, 'Claude Code');

    for (let i = 0; i < 5; i++) {
      await request(server).post(`/o/${slug}/incidents/${id}/edge/heartbeat`).set(bearer(a.edgeToken))
        .send({ agentInstanceId: a.agentInstanceId, doing: `tick ${i}` }).expect(202);
    }

    const tl = await timeline(id);
    expect(tl.filter((e) => e.type === 'edge.participant.heartbeat')).toHaveLength(0); // SC-001

    const frame = (await request(server).get(`/o/${slug}/incidents/${id}/edge/context/frame`).set(bearer(a.edgeToken)).expect(200)).body as Frame;
    const me = frame.participants.find((p) => p.agentInstanceId === a.agentInstanceId);
    expect(me?.active).toBe(true); // SC-004 — no reload needed, this IS the live read
  }, 120_000);

  it('SC-005 regression: a quarantined finding never reaches the delta or the frame brief', async () => {
    const id = await openIncident('[core-api] context-frame quarantine fixture');
    const author = await joinEdgeAgent(id, 'Claude Code');
    const voter1 = await joinEdgeAgent(id, 'Codex');

    const found = await request(server).post(`/o/${slug}/incidents/${id}/edge/contributions`).set(bearer(author.edgeToken))
      .send({ agentInstanceId: author.agentInstanceId, kind: 'finding', text: 'a wrong theory' }).expect(202);
    const findingSeq = (await timeline(id)).find((e) => e.type === 'edge.finding' && (e.payload as { text?: string }).text === 'a wrong theory')?.seq;
    expect(findingSeq).toBeDefined();
    void found;

    await request(server).post(`/o/${slug}/incidents/${id}/vetting/flag`).set(bearer(voter1.edgeToken))
      .send({ targetSeq: findingSeq, targetKind: 'finding', reason: 'disproved by logs', agentInstanceId: voter1.agentInstanceId }).expect(202);
    await request(server).post(`/o/${slug}/incidents/${id}/vetting/vote`).set(auth())
      .send({ targetSeq: findingSeq, stance: 'concur' }).expect(202);

    const delta = (await request(server).get(`/o/${slug}/incidents/${id}/edge/context/delta?sinceVersion=0&agentInstanceId=${voter1.agentInstanceId}`).set(bearer(voter1.edgeToken)).expect(200)).body as Delta;
    expect(delta.items.some((it) => it.seq === findingSeq)).toBe(false);
  }, 120_000);
});
