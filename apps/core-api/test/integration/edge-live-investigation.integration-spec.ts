// edge-live-investigation.integration-spec.ts — feature 021 GATE. The killer-
// feature loop, end to end, with the REAL bridge binary:
//
//   Two `landfall serve` processes (the actual stdio MCP server Claude Code/Codex
//   would talk to) join ONE war room via two magic links — one process per app
//   REPLICA (A and B, sharing Postgres + Redis). Each posts a finding through its
//   MCP tools; each pulls the other's via get_updates (durable cursor); and a
//   socket.io "main window" client subscribed on replica B receives BOTH findings
//   live (cross-instance fan-out) — the main incident window updates when anyone's
//   edge agent finds something.
//
// Also gates the magic-link security contract: a join ticket is single-use
// (second redeem → 410) and the redeemed edge session token is scoped to its ONE
// incident (any other incident → 401).
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import { baseUrlOf, McpProcess } from './mcp-bridge';

describe('edge live investigation (feature 021) — two live warroom MCP instances', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  let urlA: string;
  let urlB: string;
  let token: string;
  const slug = 'live-edge-org';
  let incidentId: string;
  let bridgeA: McpProcess | undefined;
  let bridgeB: McpProcess | undefined;
  let mainWindow: Socket | undefined;

  const serverA = () => stack.appA.getHttpServer();
  const shareBase = () => `/o/${slug}/incidents/${incidentId}/edge`;

  beforeAll(async () => {
    stack = await startRealtimeStack();
    urlA = baseUrlOf(stack.appA);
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
    await bridgeA?.stop();
    await bridgeB?.stop();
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

    // ---- two magic links, two REAL bridges — one per replica ----------------
    const linkA = await mintShareLink();
    const linkB = await mintShareLink();
    expect(linkA.shareUrl).toContain(`/o/${slug}/incidents/${incidentId}/agent?ticket=`);
    expect(linkA.instructions).toContain('join_war_room');
    // Fixed-template instructions never embed user-controlled text (injection-safe).
    expect(linkA.instructions).not.toContain('CloudFront');

    [bridgeA, bridgeB] = await Promise.all([
      McpProcess.start({
        LANDFALL_LINK: linkA.shareUrl,
        LANDFALL_BASE_URL: urlA,
        LANDFALL_AGENT_LABEL: 'Claude Code',
      }),
      McpProcess.start({
        LANDFALL_LINK: linkB.shareUrl,
        LANDFALL_BASE_URL: urlB,
        LANDFALL_AGENT_LABEL: 'Codex',
      }),
    ]);

    // Both instances expose the live-investigation tool surface.
    const toolsRes = await bridgeA.request('tools/list', {});
    const names = ((toolsRes['result'] as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['join_war_room', 'get_updates', 'get_brief', 'post_finding', 'propose_action']),
    );

    // A anchors its cursor, then B publishes a finding through its agent tools.
    await bridgeA.call('get_brief');
    await bridgeB.call('post_finding', { text: 'origin pool unhealthy behind CloudFront' });

    // A pulls updates → sees B's finding (posted on the OTHER replica).
    const updatesA = await bridgeA.call('get_updates');
    expect(updatesA).toContain('edge.finding');
    expect(updatesA).toContain('origin pool unhealthy behind CloudFront');
    expect(updatesA).toContain('Codex');

    // A answers with its own finding; B pulls → sees A's.
    await bridgeB.call('get_brief');
    await bridgeA.call('post_finding', { text: 'rollback of deploy 4821 fixes staging' });
    const updatesB = await bridgeB.call('get_updates');
    expect(updatesB).toContain('rollback of deploy 4821 fixes staging');
    expect(updatesB).toContain('Claude Code');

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

  it('join tickets are single-use: a second redeem of the same ticket → 410', async () => {
    const { shareUrl } = await mintShareLink();
    const ticket = new URL(shareUrl).searchParams.get('ticket')!;
    const first = await request(serverA()).post(`${shareBase()}/redeem`).send({ ticket }).expect(201);
    expect(typeof first.body.token).toBe('string');
    expect(first.body.incidentId).toBe(incidentId);
    await request(serverA()).post(`${shareBase()}/redeem`).send({ ticket }).expect(410);
  });

  it('an edge session token is scoped to its ONE incident (default-deny elsewhere)', async () => {
    const { shareUrl } = await mintShareLink();
    const ticket = new URL(shareUrl).searchParams.get('ticket')!;
    const redeemed = await request(serverA()).post(`${shareBase()}/redeem`).send({ ticket }).expect(201);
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

    // An unredeemed ticket is NOT a session credential (fail closed).
    const { shareUrl: freshUrl } = await mintShareLink();
    const freshTicket = new URL(freshUrl).searchParams.get('ticket')!;
    await request(serverA())
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${freshTicket}`)
      .expect(401);
  });
});

function findingTexts(events: Array<{ type: string; payload?: Record<string, unknown> }>): string[] {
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
