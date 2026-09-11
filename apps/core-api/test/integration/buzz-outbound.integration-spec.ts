// buzz-outbound.integration-spec.ts — Story 3 end to end against the REAL stack
// (feature 20260905-104436-buzz-acp-integration, T057 + T065): an admin connects
// Buzz through the admin routes (no secret ever comes back), posts stay
// SIMULATED until the org verifies membership, approves the templates and turns
// real egress on, then go through the comms gate to a fake relay threaded under
// one root; a staged claim is never posted while an admitted one is; a
// Buzz-triggered incident's root replies in the originating thread; rotation
// starts a new root. The relay is a fake injected at the two ports the design
// names — nothing in this file bypasses the gate.
import request from 'supertest';
import type { Server } from 'node:http';
import type { NostrEvent as Event, RelayClient } from '@landfall/buzz-bridge';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IntegrationsService } from '../../src/integrations/integrations.service';
import { BuzzConnectionService } from '../../src/buzz/buzz-connection.service';

interface TimelineEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

const SLUG = 'buzz-outbound-org';
const CHANNEL = '11111111-2222-4333-8444-555555555555';

/** A fake relay that remembers what was published and answers thread lookups. */
function fakeRelay() {
  const published: Event[] = [];
  const known = new Map<string, Event>();
  const client: RelayClient = {
    publish: async (event) => {
      published.push(event);
      known.set(event.id, event);
      return { ok: true, id: event.id };
    },
    query: async (filters) => {
      const ids = filters[0]?.ids;
      if (ids?.length) return ids.map((id) => known.get(id)).filter((e): e is Event => Boolean(e));
      return [];
    },
    count: async () => 1,
  };
  return { client, published, known };
}

async function until<T>(fn: () => Promise<T | undefined>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 250));
  }
}

describe('buzz outbound (integration)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  let relay: ReturnType<typeof fakeRelay>;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const events = async (incidentId: string): Promise<TimelineEvent[]> =>
    (await request(server).get(`/o/${SLUG}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  const declare = async (title: string) =>
    ((await request(server).post(`/o/${SLUG}/triggers`).set(auth()).send({ title, entityHint: 'service:web', severity: 'sev2' }).expect(201)).body as { incidentId: string }).incidentId;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'buzz-outbound-admin@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Buzz Outbound', slug: SLUG }).expect(201);
    relay = fakeRelay();
    // The two ports the design names: the comms adapter's relay client and the
    // membership probe. Everything between them is the real code.
    stack.app.get(IntegrationsService).buzzRelayPort = () => relay.client;
    stack.app.get(BuzzConnectionService).relayClientFactory = () => relay.client;
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  it('a member without the admin role cannot see or change the connection', async () => {
    const member = await onboardUser(stack.app, 'buzz-outbound-member@example.com');
    await request(server).get(`/o/${SLUG}/buzz`).set('Authorization', `Bearer ${member}`).expect(403);
    await request(server).post(`/o/${SLUG}/buzz`).set('Authorization', `Bearer ${member}`).send({ relayUrl: 'https://r', channelId: CHANNEL }).expect(403);
  });

  it('connect returns a public identity only, and posts stay simulated until approved + real egress', async () => {
    // specs/106-url-ssrf-boundary (M2): `relayUrl` is now checked at connect-time
    // (`BuzzConnectionService.connect` -> `checkUrlFields`) — `.example` is an
    // IANA-RESERVED, NEVER-resolving TLD (unlike `example.com` itself, a real,
    // resolvable, IANA-operated domain). The relay client is entirely FAKED
    // above (`relayClientFactory`), so this URL is never actually dialed —
    // only its address needs to be real/resolvable.
    const created = (await request(server).post(`/o/${SLUG}/buzz`).set(auth()).send({ relayUrl: 'https://example.com', channelId: CHANNEL }).expect(200)).body as Record<string, unknown>;
    expect(created.state).toBe('needsMembership');
    expect(created.pubkey).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(created)).not.toMatch(/secretKey|nsec/);

    // Unapproved: an incident opens, nothing is drafted, nothing published.
    const inc1 = await declare('Simulated one');
    await new Promise((r) => setTimeout(r, 1500));
    expect((await events(inc1)).some((e) => e.type.startsWith('buzz.post.'))).toBe(false);
    expect(relay.published).toHaveLength(0);

    // Verify membership + approve templates → posts flow, but simulated (egress off).
    const verify = (await request(server).post(`/o/${SLUG}/buzz/verify`).set(auth()).expect(200)).body as { ok: boolean };
    expect(verify.ok).toBe(true);
    const status = (await request(server).get(`/o/${SLUG}/buzz`).set(auth()).expect(200)).body as { approval: { currentTemplateVersion: string } };
    await request(server).post(`/o/${SLUG}/buzz/approve`).set(auth()).send({ templateVersion: status.approval.currentTemplateVersion }).expect(200);

    const inc2 = await declare('Simulated two');
    const recorded = await until(async () => (await events(inc2)).find((e) => e.type === 'buzz.post.recorded'));
    expect(recorded.payload).toMatchObject({ kind: 'root', simulated: true, channelId: CHANNEL });
    const types = (await events(inc2)).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['comms.message.drafted', 'comms.message.approved', 'comms.message.sent']));
    expect(relay.published).toHaveLength(0);
  }, 60_000);

  it('with real egress on, lifecycle posts reach the relay threaded under one root; staged claims never post', async () => {
    await request(server).put(`/o/${SLUG}/oncall/egress`).set(auth()).send({ enabled: true }).expect(200);
    const egress = (await request(server).get(`/o/${SLUG}/oncall/egress`).set(auth()).expect(200)).body as { buzzConfigured: boolean; realEgressEnabled: boolean };
    expect(egress).toMatchObject({ buzzConfigured: true, realEgressEnabled: true });

    const inc = await declare('Real one');
    const root = await until(async () => (await events(inc)).find((e) => e.type === 'buzz.post.recorded' && e.payload.kind === 'root'));
    expect(root.payload.simulated).toBe(false);
    const rootId = root.payload.externalEventId as string;
    expect(rootId).toMatch(/^[0-9a-f]{64}$/);
    expect(relay.published.find((e) => e.id === rootId)?.tags).toEqual([['h', CHANNEL]]);

    // A staged claim: nothing. An admitted one: posted, joined to its statement.
    const stagedSeq = (await events(inc)).length;
    await request(server)
      .post(`/o/${SLUG}/incidents/${inc}/events`)
      .set(auth())
      .send({ type: 'claim.staged', expectedSeq: stagedSeq, payload: { claimClass: 'causal', statement: 'Cache stampede on the product page', provenance: [{ q: 1 }], at: new Date().toISOString() } })
      .expect(201);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await events(inc)).filter((e) => e.type === 'buzz.post.recorded' && e.payload.kind === 'claim')).toHaveLength(0);

    const admitSeq = (await events(inc)).length;
    await request(server)
      .post(`/o/${SLUG}/incidents/${inc}/events`)
      .set(auth())
      .send({ type: 'claim.admitted', expectedSeq: admitSeq, payload: { claimSeq: stagedSeq, trigger: 'human-override', at: new Date().toISOString() } })
      .expect(201);
    const claim = await until(async () => (await events(inc)).find((e) => e.type === 'buzz.post.recorded' && e.payload.kind === 'claim'));
    const claimEvent = relay.published.find((e) => e.id === claim.payload.externalEventId);
    expect(claimEvent?.content).toContain('Admitted (causal): Cache stampede on the product page');
    expect(claimEvent?.tags).toEqual(expect.arrayContaining([['e', rootId, '', 'root']]));

    // Resolution threads under the same root.
    const seq = (await events(inc)).length;
    await request(server).post(`/o/${SLUG}/incidents/${inc}/events`).set(auth()).send({ type: 'status.changed', expectedSeq: seq, payload: { status: 'resolved', summary: 'cache warmed' } }).expect(201);
    const status = await until(async () => (await events(inc)).find((e) => e.type === 'buzz.post.recorded' && e.payload.kind === 'status'));
    const statusEvent = relay.published.find((e) => e.id === status.payload.externalEventId);
    expect(statusEvent?.content).toMatch(/^Resolved .*: cache warmed/);
    expect(statusEvent?.tags).toEqual(expect.arrayContaining([['e', rootId, '', 'root']]));
  }, 90_000);

  it('a Buzz-triggered incident replies in the originating thread (T065)', async () => {
    // The originating Buzz message, as the relay would return it (a reply in a thread).
    const threadRoot = 'c'.repeat(64);
    const message = { id: 'd'.repeat(64), kind: 40002, pubkey: 'e'.repeat(64), created_at: 1, tags: [['h', CHANNEL], ['e', threadRoot, '', 'root']], content: 'help', sig: '' } as unknown as Event;
    relay.known.set(message.id, message);

    // The trigger route is Story 4's; here the seq-0 event it appends is synthesized.
    const inc = await declare('placeholder');
    // A synthesized trigger cannot precede seq 0 on an already-opened incident, so
    // append the Buzz-sourced `incident.triggered` at the next seq: the reactor keys
    // on the event, not on its position.
    const seq = (await events(inc)).length;
    await request(server)
      .post(`/o/${SLUG}/incidents/${inc}/events`)
      .set(auth())
      .send({ type: 'incident.triggered', expectedSeq: seq, payload: { source: 'buzz', title: 'Buzz: help', entity: { kind: 'service', id: 'web' }, rawSummary: 'help', buzz: { messageId: message.id, channelId: CHANNEL } } })
      .expect(201);
    const recorded = await until(async () => (await events(inc)).find((e) => e.type === 'buzz.post.recorded' && e.payload.kind === 'root' && e.payload.replyResolved !== undefined));
    expect(recorded.payload.replyResolved).toBe(true);
    const reply = relay.published.find((e) => e.id === recorded.payload.externalEventId);
    expect(reply?.tags).toEqual(expect.arrayContaining([['e', threadRoot, '', 'root'], ['e', message.id, '', 'reply']]));
  }, 60_000);

  it('rotation clears membership so posts fall back to simulated until re-admitted', async () => {
    const rotated = (await request(server).post(`/o/${SLUG}/buzz/rotate`).set(auth()).expect(200)).body as { state: string; pubkey: string };
    expect(rotated.state).toBe('needsMembership');
    const before = relay.published.length;
    const inc = await declare('After rotation');
    const recorded = await until(async () => (await events(inc)).find((e) => e.type === 'buzz.post.recorded'));
    expect(recorded.payload.simulated).toBe(true);
    expect(relay.published).toHaveLength(before);
    await request(server).post(`/o/${SLUG}/buzz/verify`).set(auth()).expect(200);
    const again = await declare('Re-admitted');
    const root = await until(async () => (await events(again)).find((e) => e.type === 'buzz.post.recorded'));
    expect(root.payload.simulated).toBe(false);
    expect(relay.published[relay.published.length - 1].pubkey).toBe(rotated.pubkey);
  }, 60_000);

  it('disconnect removes the connection and no later incident posts', async () => {
    await request(server).delete(`/o/${SLUG}/buzz`).set(auth()).expect(200);
    const status = (await request(server).get(`/o/${SLUG}/buzz`).set(auth()).expect(200)).body as { state: string };
    expect(status.state).toBe('unconfigured');
    const inc = await declare('After disconnect');
    await new Promise((r) => setTimeout(r, 1500));
    expect((await events(inc)).some((e) => e.type.startsWith('buzz.post.'))).toBe(false);
  }, 30_000);
});
