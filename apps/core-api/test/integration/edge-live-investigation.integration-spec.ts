// edge-live-investigation.integration-spec.ts — feature 021 GATE. The killer-
// feature loop, end to end, across two app replicas:
//
//   Two edge agents join ONE war room via two magic links — one per app REPLICA
//   (A and B, sharing Postgres + Redis). Each posts a finding through the edge
//   contribution route; each pulls the other's through the cursor read
//   (`?sinceSeq=`, the `get_updates` path); and a socket.io "main window" client
//   subscribed on replica B receives BOTH findings live (cross-instance fan-out)
//   — the main incident window updates when anyone's edge agent finds something.
//
// NO CLI PROCESS ANY MORE (2026-09-03). This case used to spawn two REAL
// `landfall serve` binaries over stdio MCP (`mcp-bridge.ts`, deleted) and drive
// `get_brief`/`post_finding`/`get_updates` through them. That binary was the
// pre-rewrite NODE CLI pinned at `landfall-cli#v0.1.1`; the CLI has been Go since
// v0.6.0, the Node implementation was deleted upstream, and the pin never learned
// the short `/j/<code>` share link (`893d76c9`), so it refused every join and this
// case sat `it.skip`ped. The tools are thin wrappers over the routes `edge-join.ts`
// now hits directly (join → `POST …/edge/join`, post_finding → `POST
// …/edge/contributions`, get_updates → `GET …/events?sinceSeq=`), so the
// PROPERTY — two replicas, one timeline, a live main window — is asserted on the
// routes themselves. The MCP tool surface (the old `tools/list` assertion) is the
// Go CLI repo's own tests' job now.
//
// Also gates the magic-link security contract: a join ticket is single-use
// (second redeem → 410) and the redeemed edge session token is scoped to its ONE
// incident (any other incident → 401).
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import { contribute, edgeTimeline, headSeq, joinEdgeAgent } from './edge-join';

describe('edge live investigation (feature 021) — two live edge agents, two replicas', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  let urlB: string;
  let token: string;
  const slug = 'live-edge-org';
  let incidentId: string;
  let mainWindow: Socket | undefined;

  const serverA = () => stack.appA.getHttpServer();
  const serverB = () => stack.appB.getHttpServer();
  const shareBase = () => `/o/${slug}/incidents/${incidentId}/edge`;

  beforeAll(async () => {
    stack = await startRealtimeStack();
    urlB = stack.urlB;

    token = await onboardUser(stack.appA, 'edge-live-owner@example.com');
    await request(serverA())
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Live Edge Org', slug })
      .expect(201);
    const trig = await request(serverA())
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'CloudFront 5xx spike', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;
  }, 300_000);

  afterAll(async () => {
    mainWindow?.disconnect();
    await stack?.stop();
  });

  async function mintShareLink(): Promise<{ shareUrl: string; instructions: string }> {
    const res = await request(serverA())
      .post(`${shareBase()}/share-link`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(201);
    return res.body as { shareUrl: string; instructions: string };
  }

  it('runs the full loop: magic-link joins, cross-instance finding sync, live main window', async () => {
    // ---- the "main incident window": a realtime subscriber on replica B ------
    const received: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    mainWindow = io(`${urlB}/realtime`, {
      transports: ['websocket'],
      auth: { token, slug },
    });
    const snapshot = new Promise<void>((resolveSnap, rejectSnap) => {
      const t = setTimeout(() => rejectSnap(new Error('no incident.snapshot within 15s')), 15_000);
      mainWindow!.on('incident.snapshot', () => {
        clearTimeout(t);
        resolveSnap();
      });
      mainWindow!.on('error', (e: unknown) => {
        clearTimeout(t);
        rejectSnap(new Error(`realtime error: ${JSON.stringify(e)}`));
      });
    });
    mainWindow.on('incident.event', (evt: { type: string; payload?: Record<string, unknown> }) => {
      received.push(evt);
    });
    mainWindow.on('connect', () => mainWindow!.emit('incident.subscribe', { incidentId }));
    await snapshot;

    // ---- the share link's shape, asserted once before any join --------------
    // ⚠️ THE SHORT OPAQUE FORM, AND ITS OPACITY IS THE ASSERTION (T216).
    // `893d76c9` replaced `/o/<slug>/incidents/<id>/agent?ticket=<jwt>` with
    // `<base>/j/<code>` precisely so the URL a human pastes into a chat carries
    // no incident data and no credential material in its own text. Asserting
    // only "it contains /j/" would keep passing if the slug and incident id came
    // back; so the ABSENCES are asserted too, which is what the change was for.
    const probe = await mintShareLink();
    const probe2 = await mintShareLink();
    expect(probe.shareUrl).toContain('/j/');
    expect(probe.shareUrl).not.toContain(slug);
    expect(probe.shareUrl).not.toContain(incidentId);
    expect(probe.shareUrl).not.toContain('ticket=');
    // Two mints are two distinct single-use codes, never one reused.
    expect(probe.shareUrl).not.toBe(probe2.shareUrl);
    expect(probe.instructions).toContain('join_war_room');
    // Fixed-template instructions never embed user-controlled text (injection-safe).
    expect(probe.instructions).not.toContain('CloudFront');

    // ---- two magic links, two edge agents — one per replica -----------------
    // Both links are minted on A (a member's web session lives there); the
    // second is redeemed AND joined on B, which is the cross-replica claim: the
    // short-link store and the session secret are shared, not per-process.
    const [agentA, agentB] = await Promise.all([
      joinEdgeAgent(serverA(), { slug, incidentId, memberToken: token, label: 'Claude Code' }),
      joinEdgeAgent(serverA(), { slug, incidentId, memberToken: token, label: 'Codex', joinServer: serverB() }),
    ]);
    expect(agentA.agentInstanceId).not.toBe(agentB.agentInstanceId);

    // A anchors its cursor (`get_brief`), then B publishes a finding through
    // the contribution route on the OTHER replica.
    const cursorA = headSeq(await edgeTimeline(serverA(), slug, incidentId, agentA));
    await contribute(serverB(), slug, incidentId, agentB, 'finding', { text: 'origin pool unhealthy behind CloudFront' });

    // A pulls updates → sees B's finding (posted on the OTHER replica),
    // attributed to B's label.
    const updatesA = await edgeTimeline(serverA(), slug, incidentId, agentA, { sinceSeq: cursorA });
    const findingFromB = updatesA.find((e) => e.type === 'edge.finding');
    expect(findingFromB).toBeDefined();
    expect((findingFromB!.payload as { text?: string }).text).toBe('origin pool unhealthy behind CloudFront');
    expect((findingFromB!.payload as { edgeAgentLabel?: string }).edgeAgentLabel).toBe('Codex');
    expect((findingFromB!.payload as { agentInstanceId?: string }).agentInstanceId).toBe(agentB.agentInstanceId);

    // A answers with its own finding; B pulls → sees A's.
    const cursorB = headSeq(await edgeTimeline(serverB(), slug, incidentId, agentB));
    await contribute(serverA(), slug, incidentId, agentA, 'finding', { text: 'rollback of deploy 4821 fixes staging' });
    const updatesB = await edgeTimeline(serverB(), slug, incidentId, agentB, { sinceSeq: cursorB });
    const findingFromA = updatesB.find((e) => e.type === 'edge.finding');
    expect(findingFromA).toBeDefined();
    expect((findingFromA!.payload as { text?: string }).text).toBe('rollback of deploy 4821 fixes staging');
    expect((findingFromA!.payload as { edgeAgentLabel?: string }).edgeAgentLabel).toBe('Claude Code');
    // The cursor read is a DELTA: B's own earlier finding is behind its cursor.
    expect(findingTexts(updatesB)).not.toContain('origin pool unhealthy behind CloudFront');

    // The main window received BOTH findings live over the websocket.
    await waitFor(
      () =>
        findingTexts(received).includes('origin pool unhealthy behind CloudFront') &&
        findingTexts(received).includes('rollback of deploy 4821 fixes staging'),
      20_000,
      () => `main window saw: ${JSON.stringify(received.map((e) => e.type))}`,
    );

    // Both edge participants are consolidated on the one shared timeline.
    const presence = await request(serverA())
      .get(`${shareBase()}/presence`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const labels = (presence.body.participants as Array<{ edgeAgentLabel?: string }>).map(
      (p) => p.edgeAgentLabel,
    );
    expect(labels).toEqual(expect.arrayContaining(['Claude Code', 'Codex']));
  });

  it('join links are single-use: a second redeem of the same code → 410', async () => {
    // ⚠️ THE CODE, NOT A `?ticket=` QUERY PARAM (repaired 2026-09-01, T216).
    // `893d76c9` (on `dev`) moved `shareUrl` to a short opaque `<base>/j/<code>`
    // and redemption to `POST /j/<code>/redeem`. This file still parsed
    // `?ticket=`, got `null`, and every case died on `400 ticket required` —
    // unnoticed because integration is workflow_dispatch-only.
    //
    // The PROPERTY is unchanged and is still the point: one join, one session.
    // `redeemShortLink` resolves the code and then runs the identical ticket
    // verification, and an already-used code reports the same 410 the long link
    // did (`edge-share.service.ts`'s own "matching the long-link path's error
    // contract").
    const { shareUrl } = await mintShareLink();
    const code = shareUrl.split('/j/')[1];
    const first = await request(serverA()).post(`/j/${code}/redeem`).send({}).expect(201);
    expect(typeof first.body.token).toBe('string');
    expect(first.body.incidentId).toBe(incidentId);
    await request(serverA()).post(`/j/${code}/redeem`).send({}).expect(410);
  });

  it('an edge session token is scoped to its ONE incident (default-deny elsewhere)', async () => {
    const { shareUrl } = await mintShareLink();
    const code = shareUrl.split('/j/')[1];
    const redeemed = await request(serverA()).post(`/j/${code}/redeem`).send({}).expect(201);
    const edgeToken = redeemed.body.token as string;

    // Works on its own incident…
    await request(serverA())
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${edgeToken}`)
      .expect(200);

    // …but not on any other incident in the same org…
    const other = await request(serverA())
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Second incident', entityHint: 'service:other', severity: 'sev3' })
      .expect(201);
    const otherIncident = other.body.incidentId as string;
    await request(serverA())
      .get(`/o/${slug}/incidents/${otherIncident}/events`)
      .set('Authorization', `Bearer ${edgeToken}`)
      .expect(401);

    // …and not on non-incident surfaces at all.
    await request(serverA())
      .get(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${edgeToken}`)
      .expect(401);

    // An UNREDEEMED JOIN LINK is NOT a session credential (fail closed).
    //
    // ⚠️ RESTATED AGAINST THE CODE, AND THE PROPERTY IS THE SAME ONE (T216).
    // This asserted that the raw ticket JWT out of `?ticket=` was refused as a
    // bearer. Since `893d76c9` nothing hands a caller a raw ticket at all — the
    // JWT lives only in the short-link store — so the reachable form of "the
    // thing you were given to JOIN with is not a thing you can AUTHENTICATE
    // with" is the code. Weaker in one way (the JWT is no longer testable from
    // outside) and stronger in another (the code is now the only credential-
    // shaped string a human ever holds, so it is the one somebody would try).
    const { shareUrl: freshUrl } = await mintShareLink();
    const freshCode = freshUrl.split('/j/')[1];
    await request(serverA())
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${freshCode}`)
      .expect(401);
  });
});

function findingTexts(events: Array<{ type?: string; payload?: Record<string, unknown> }>): string[] {
  return events
    .filter((e) => e.type === 'edge.finding')
    .map((e) => String((e.payload as { text?: unknown } | undefined)?.text ?? ''));
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs: number,
  describe: () => string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`condition not met within ${timeoutMs}ms — ${describe()}`);
}
