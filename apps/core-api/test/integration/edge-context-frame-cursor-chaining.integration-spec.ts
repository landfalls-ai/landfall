// edge-context-frame-cursor-chaining.integration-spec.ts — Fable review of
// features 116/117 (2026-08-17). Proves the frame→delta cursor chain the
// contract now documents correctly: passing a frame's `asOfSeq` (NOT its
// `version`, which is asOfSeq + 1) into `context/delta?sinceVersion=` does
// not skip the next genuinely-new event. The shipped CLI already does this
// right (context-render.mjs's frameCursor() returns asOfSeq); this is the
// server-side proof the contract doc's own correction now matches the code.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('context/frame → context/delta cursor chaining (Fable review finding 3)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'context-frame-cursor-chaining-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'context-frame-cursor-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Cursor Chaining Org', slug }).expect(201);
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

  it('a finding posted right after a frame fetch is NOT skipped when the frame\'s asOfSeq is chained into sinceVersion', async () => {
    const trig = await request(server).post(`/o/${slug}/triggers`).set(auth())
      .send({ title: '[core-api] cursor chaining fixture', entityHint: 'service:core-api', severity: 'sev3' }).expect(201);
    const id = trig.body.incidentId as string;

    const base = `/o/${slug}/incidents/${id}/edge`;

    async function joinAgent(label: string): Promise<{ edgeToken: string; agentInstanceId: string }> {
      const link = await request(server).post(`${base}/share-link`).set(auth()).send({}).expect(201);
      // ⚠️ THE CODE, NOT A `?ticket=` QUERY PARAM (repaired 2026-09-01, T216).
      // `893d76c9` (on `dev`) moved `shareUrl` from
      // `.../agent?ticket=<jwt>` to a short opaque `<base>/j/<code>`, and
      // redemption moved with it to `POST /j/<code>/redeem`. This helper kept
      // parsing `?ticket=`, got `null`, and every case in this file died on
      // `400 ticket required` at the FIRST line of setup — nothing here was
      // ever reached. It went unnoticed because integration is
      // workflow_dispatch-only and never on the PR gate.
      //
      // Read through the SHIPPED short-link route rather than reaching into
      // `EdgeShortLinkStore`: the code→ticket hop is part of what an edge
      // client actually does, and a test that synthesized a ticket would stop
      // covering it.
      const code = (link.body.shareUrl as string).split('/j/')[1];
      const redeemed = await request(server).post(`/j/${code}/redeem`).send({}).expect(201);
      const edgeToken = redeemed.body.token as string;
      const joined = await request(server).post(`${base}/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: label }).expect(201);
      return { edgeToken, agentInstanceId: joined.body.agentInstanceId as string };
    }

    // Two participants — the finding must come from someone OTHER than the
    // viewer: the ranked-delivery policy correctly counts (never spells out
    // verbatim) an agent's OWN events, so a same-agent finding would be
    // classified "routine" regardless of the cursor bug this test targets.
    const viewer = await joinAgent('Claude Code');
    const other = await joinAgent('Codex');

    // Fetch the frame as the viewer — this is the cursor a real caller (the
    // CLI) would chain into its next get_updates call.
    const frame = (await request(server).get(`${base}/context/frame`).set(bearer(viewer.edgeToken)).expect(200)).body as { asOfSeq: number; version: number };
    expect(frame.version).toBe(frame.asOfSeq + 1); // the mapping research.md R10 documents

    // The OTHER agent posts a finding immediately after — this MUST be seq
    // (asOfSeq + 1) for the bug this test guards against to be meaningful.
    await request(server).post(`${base}/contributions`).set(bearer(other.edgeToken))
      .send({ agentInstanceId: other.agentInstanceId, kind: 'finding', text: 'origin pool unhealthy' }).expect(202);

    // Chain the frame's OWN asOfSeq (not version) into the delta call — the
    // corrected contract. Using `version` here would reproduce the bug: the
    // finding landing exactly at seq = asOfSeq + 1 would be silently skipped.
    const delta = (await request(server).get(`${base}/context/delta?sinceVersion=${frame.asOfSeq}&agentInstanceId=${viewer.agentInstanceId}`).set(bearer(viewer.edgeToken)).expect(200)).body as { items: Array<{ type: string }> };
    expect(delta.items.some((it) => it.type === 'edge.finding')).toBe(true);
  }, 60_000);
});
