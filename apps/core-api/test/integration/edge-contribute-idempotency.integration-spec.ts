// edge-contribute-idempotency.integration-spec.ts — Landfall Edge T036, the
// gate on T035 (`contracts/control-plane.md` §4.2, quickstart.md §4).
//
// THE DEFECT: the storage side was fully built and completely unused.
// `ContextAppendIdempotency` (`schema.prisma:971`, `@@unique([incidentId,
// idempotencyKey])`) plus the advisory-lock replay-returns-original logic in
// `postgres-context-driver.ts:235-300` have been there all along — but
// `EdgeService.append` minted a `randomUUID()` PER CALL and
// `EdgeController.contribute` accepted no key at all, so the mechanism
// protected only the driver's own internal retries. **A client that timed out
// and retried duplicated the entry, every time.**
//
// ⚠️ quickstart.md §4 is explicit that this must be run against an endpoint that
// RECORDS keys, so a duplicate is DETECTED rather than assumed absent. A test
// that posted twice and counted one entry would pass just as happily against an
// endpoint that silently dropped the second write for an unrelated reason. So
// the assertions are on the returned `seq` — the original one comes back — and
// on the realtime stream, which must see the append exactly ONCE.
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import type { TimelineEvent } from '@landfall/contracts';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';

const settle = (ms = 2_000) => new Promise((r) => setTimeout(r, ms));

async function connect(url: string, token: string, slug: string): Promise<Socket> {
  const socket = io(`${url}/realtime`, {
    auth: { token, slug },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS connect timed out')), 15_000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return socket;
}

describe('edge contribute idempotency (Landfall Edge T035/T036)', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  let server: ReturnType<RealtimeStack['appA']['getHttpServer']>;
  let token: string;
  let edgeToken: string;
  let agentInstanceId: string;
  let incidentId: string;
  const slug = 'edge-idem-org';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const edgeAuth = () => ({ Authorization: `Bearer ${edgeToken}` });
  const edgeBase = () => `/o/${slug}/incidents/${incidentId}/edge`;

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startRealtimeStack();
    server = stack.appA.getHttpServer();

    token = await onboardUser(stack.appA, 'edge-idem-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth())
      .send({ name: 'Edge Idem Org', slug })
      .expect(201);
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'Checkout 5xx', entityHint: 'service:checkout', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;

    const link = await request(server).post(`${edgeBase()}/share-link`).set(auth()).send({}).expect(201);
    // The share link is a SHORT link (`/j/<code>`), not a `?ticket=` URL —
    // the code alone means nothing without the server-side lookup, which is the
    // point of the shortlink store. Redeem through the shortlink route.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({}).expect(201);
    edgeToken = redeemed.body.token as string;

    const joined = await request(server).post(`${edgeBase()}/join`).set(edgeAuth()).send({}).expect(201);
    agentInstanceId = joined.body.agentInstanceId as string;
    expect(agentInstanceId).toBeTruthy();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    delete process.env.CHAT_REACTION_ENABLED;
  }, 60_000);

  async function timeline(): Promise<TimelineEvent[]> {
    return (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)
    ).body as TimelineEvent[];
  }

  function contribute(text: string, idempotencyKey?: string) {
    return request(server)
      .post(`${edgeBase()}/contributions`)
      .set(edgeAuth())
      .send({
        agentInstanceId,
        kind: 'finding',
        text,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
  }

  it('a REPLAYED key returns the ORIGINAL seq and does not duplicate the entry', async () => {
    const key = '0199a0f0-0000-7000-8000-000000000101';
    const text = 'ZZIDEM checkout p99 is flat over the last hour';

    const first = await contribute(text, key).expect(202);
    const originalSeq = first.body.seq as number;
    expect(typeof originalSeq).toBe('number');

    // The retry a client makes after a timeout: same key, same body.
    const replay = await contribute(text, key).expect(202);
    expect(replay.body.seq).toBe(originalSeq);

    // Feature 20260904-095747 (D1): the finding is also PROPOSED to the main
    // context (a `claim.staged` row quoting it), so count the finding rows only.
    const matching = (await timeline()).filter((e) =>
      e.type === 'edge.finding' && JSON.stringify(e.payload ?? {}).includes('ZZIDEM'),
    );
    expect(matching).toHaveLength(1);
    expect(matching[0].seq).toBe(originalSeq);
  }, 120_000);

  it('publishes the append exactly ONCE across the replay', async () => {
    // The half that a timeline count alone cannot see: a driver that wrote once
    // but published twice would leave every subscriber with a duplicate entry,
    // and `postgres-context-driver.ts` guards this explicitly ("a REPLAY —
    // nothing new was written, so nothing new is published").
    const key = '0199a0f0-0000-7000-8000-000000000102';
    const text = 'ZZPUBONCE origin rollback at 14:02';
    const socket = await connect(stack.urlB, token, slug);
    try {
      socket.emit('incident.subscribe', { incidentId });
      await settle(1_500);
      const seen: string[] = [];
      socket.on('incident.event', (e: { type?: string; payload?: Record<string, unknown> }) => {
        // The staged claim quoting the finding is a second, distinct push
        // (feature 20260904-095747, D1); this test is about the finding's own append.
        if (e.type === 'edge.finding') seen.push(JSON.stringify(e.payload ?? {}));
      });

      await contribute(text, key).expect(202);
      await contribute(text, key).expect(202);
      await settle(3_000);

      expect(seen.filter((s) => s.includes('ZZPUBONCE'))).toHaveLength(1);
    } finally {
      socket.disconnect();
    }
  }, 180_000);

  it('a DIFFERENT key is a different entry — a changed mind is not a retry', async () => {
    // FR-028's replace-not-accumulate is about a voter's position, not about
    // suppressing distinct writes. Two genuinely different contributions must
    // both land, or the fix has become a silent deduplicator.
    const textA = 'ZZDIFF first observation';
    const textB = 'ZZDIFF second observation';
    await contribute(textA, '0199a0f0-0000-7000-8000-000000000103').expect(202);
    await contribute(textB, '0199a0f0-0000-7000-8000-000000000104').expect(202);
    const matching = (await timeline()).filter((e) =>
      e.type === 'edge.finding' && JSON.stringify(e.payload ?? {}).includes('ZZDIFF'),
    );
    expect(matching).toHaveLength(2);
  }, 120_000);

  it('still accepts a contribution with NO key — the shipped CLI is unmodified (FR-032)', async () => {
    // The compatibility half of the decision. `external/landfall-cli` posts
    // contributions with no `idempotencyKey`, and making the field mandatory
    // would 400 every CLI contribution on the day this merged.
    const before = (await timeline()).length;
    await contribute('ZZNOKEY the CLI path, unchanged').expect(202);
    // The finding row plus its staged claim (feature 20260904-095747, D1).
    expect((await timeline()).length).toBe(before + 2);
  }, 120_000);

  it('REFUSES a malformed key rather than silently ignoring it', async () => {
    // A caller whose key was dropped believes it has retry protection it does
    // not have, and would discover otherwise as duplicate timeline entries
    // during an incident.
    for (const bad of ['short', 'has space', '$(whoami)', 'a'.repeat(200)]) {
      await contribute('ZZBADKEY should not land', bad).expect(400);
    }
    const matching = (await timeline()).filter((e) =>
      JSON.stringify(e.payload ?? {}).includes('ZZBADKEY'),
    );
    expect(matching).toHaveLength(0);
  }, 120_000);
});
