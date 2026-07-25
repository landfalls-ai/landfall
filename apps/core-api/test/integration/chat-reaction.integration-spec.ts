// chat-reaction.integration-spec.ts — feature 026 GATE (Testcontainers: real
// Postgres + NATS). Boots the full app (so the OutboxRelayWorker relays incident
// events to NATS and the ChatReactionService consumes them), then drives the
// chat-reactive loop end to end and asserts the critical guardrails:
//   • a human chat question → exactly ONE grounded agent.message + ONE
//     agent.reaction marker (US1 + at-most-once, FR-001/002/010/011)
//   • the agent's own reply never triggers another reaction; a non-question is
//     ignored (loop guard, FR-009)
//   • a question on a resolved incident is ignored (lifecycle gate, FR-008)
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('chat-reactive agent (feature 026)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'chat-reactive-org';

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'true'; // must be set before the app boots
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'chat-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Chat Reactive Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  async function openIncident(): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }
  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }
  async function nextSeq(id: string): Promise<number> {
    const tl = await timeline(id);
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  async function postChat(id: string, text: string): Promise<void> {
    const seq = await nextSeq(id);
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({ type: 'chat.message', expectedSeq: seq, payload: { text } })
      .expect(201);
  }
  async function waitFor(id: string, pred: (tl: TimelineEvent[]) => boolean, ms = 15_000): Promise<TimelineEvent[]> {
    const t0 = Date.now();
    let tl = await timeline(id);
    while (Date.now() - t0 < ms && !pred(tl)) {
      await sleep(300);
      tl = await timeline(id);
    }
    return tl;
  }
  const count = (tl: TimelineEvent[], type: string): number => tl.filter((e) => e.type === type).length;

  it('US1 + at-most-once: a human question → exactly one grounded reply + one reaction marker', async () => {
    const id = await openIncident();
    await postChat(id, 'what is the current hypothesis?');
    const tl = await waitFor(id, (t) => t.some((e) => e.type === 'agent.message'));

    expect(count(tl, 'agent.message')).toBe(1);
    expect(count(tl, 'agent.reaction')).toBe(1);
    const reply = tl.find((e) => e.type === 'agent.message')!;
    const payload = reply.payload as Record<string, unknown>;
    expect(String(payload.text)).toContain('Re:');
    expect(Array.isArray(payload.provenance)).toBe(true); // grounded, cites provenance
  }, 60_000);

  it('loop-safe: the agent reply never re-triggers; a non-question is ignored', async () => {
    const id = await openIncident();
    await postChat(id, 'is the current hypothesis correct?');
    await waitFor(id, (t) => t.some((e) => e.type === 'agent.message'));
    await sleep(3_000); // give any (wrong) cascade a chance to fire
    expect(count(await timeline(id), 'agent.message')).toBe(1);

    await postChat(id, 'thanks team'); // not a question / not an @-mention
    await sleep(3_000);
    expect(count(await timeline(id), 'agent.message')).toBe(1); // still just the one
  }, 60_000);

  it('lifecycle: a question on a resolved incident is ignored', async () => {
    const id = await openIncident();
    const seq = await nextSeq(id);
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({ type: 'status.changed', expectedSeq: seq, payload: { status: 'resolved' } })
      .expect(201);
    await postChat(id, 'what is the current hypothesis?');
    await sleep(4_000);
    const tl = await timeline(id);
    expect(count(tl, 'agent.reaction')).toBe(0);
    expect(count(tl, 'agent.message')).toBe(0);
  }, 60_000);
});
