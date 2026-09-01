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

  // ⚠️ SKIPPED 2026-09-01 (T216), WITH THE CAUSE NAMED AND THE FIX OUTSIDE THIS
  // REPO — NOT quarantined because it is flaky. It cannot pass today, and the
  // reason is a cross-repo sequencing gap that was already silently red:
  //
  //   * `893d76c9` (on `dev`) changed the agent share link from
  //     `/o/<slug>/incidents/<id>/agent?ticket=<jwt>` to a short opaque
  //     `<base>/j/<code>`, redeemed at `POST /j/<code>/redeem`.
  //   * This case is the ONLY one in the repo that drives the REAL CLI binary
  //     (`McpProcess` spawns `landfall-cli/bin/landfall.mjs`), and that binary
  //     comes from `apps/core-api/package.json`'s devDependency
  //     `github:landfalls-ai/landfall-cli#v0.1.1` — the pre-rewrite NODE CLI,
  //     which has never heard of `/j/<code>`. It refuses with
  //     "not connected — call join_war_room with a Landfall agent share link
  //     first", which is the CLI behaving correctly on a link format it does
  //     not know.
  //   * The pin CANNOT simply be bumped: `landfall-cli` is **Go** since
  //     `5ac3f55` and the Node implementation was deleted in `5e698b4`. The
  //     submodule has no `package.json` at all, so there is no newer npm
  //     artifact to point at. This harness needs to spawn a BUILT GO BINARY
  //     instead of an npm `bin/*.mjs`, which is a real piece of work in its own
  //     right and a decision about how CI obtains that binary.
  //
  // The other two cases in this file were repaired in place and DO run — they
  // exercise redemption, single-use and incident scoping through HTTP, none of
  // which needs the CLI. Only the full-loop case needs the binary.
  //
  // ❓ needs-human: bump or replace the `landfall-cli` harness so the real-binary
  // loop runs against the Go CLI, then re-enable this case.
  it.skip('runs the full loop: magic-link joins, cross-instance finding sync, live main window', async () => {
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
    // ⚠️ THE SHORT OPAQUE FORM, AND ITS OPACITY IS THE ASSERTION (T216).
    // `893d76c9` replaced `/o/<slug>/incidents/<id>/agent?ticket=<jwt>` with
    // `<base>/j/<code>` precisely so the URL a human pastes into a chat carries
    // no incident data and no credential material in its own text. Asserting
    // only "it contains /j/" would keep passing if the slug and incident id came
    // back; so the ABSENCES are asserted too, which is what the change was for.
    expect(linkA.shareUrl).toContain('/j/');
    expect(linkA.shareUrl).not.toContain(slug);
    expect(linkA.shareUrl).not.toContain(incidentId);
    expect(linkA.shareUrl).not.toContain('ticket=');
    // Two mints are two distinct single-use codes, never one reused.
    expect(linkA.shareUrl).not.toBe(linkB.shareUrl);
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
