// room-context.integration-spec.ts — feature 20260921-101054 (T050,
// `contracts/http.md`). Testcontainers (real Postgres + Redis + NATS +
// OpenFGA): the room-scope routes end to end, as a member session —
//   • `POST/DELETE …/context/attachments` validate the ref, append
//     `context.attached`/`context.detached`, and `GET …/context/sources` and
//     `GET …/edge/context/frame` fold the same live set
//   • `GET/PUT /o/:slug/instructions` + `GET …/versions` version the document
//     and the frame carries the current body
//   • `POST …/diagnose { focus }` records `focus`/`focusedBy` on
//     `agent.run.started` (the ESM engine never loads under jest; the marker
//     row is written BEFORE the engine is asked for, so the run gives up right
//     after it — exactly what diagnosis-autostart.integration-spec.ts relies on)
//   • `POST …/events` validates the new human-only payloads by `type`
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Attachment {
  seq: number;
  kind: string;
  ref: Record<string, string>;
  label: string;
  by: { humanActorId: string; displayName?: string };
}
interface Sources {
  attachments: Attachment[];
  memoryInPlay: number;
  integrations: unknown[];
  repos: unknown[];
  listening: boolean;
}
interface Frame {
  version: number;
  attachments?: Attachment[];
  instructions?: { version: number; body: string; componentSections: Record<string, string> };
  listening?: boolean;
  focus?: { focus: string; by: { humanActorId: string; displayName?: string } };
}

describe('room context routes (feature 20260921-101054, T050)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'room-context-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'room-context-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Room Context Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
  const base = (id: string): string => `/o/${slug}/incidents/${id}`;

  /** Opens an incident as the owner; a 403 while the owner tuple settles in
   * OpenFGA is retried for a bounded window (web-presence's pattern). */
  async function openIncident(title = 'CloudFront 5xx'): Promise<string> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const t = await request(server)
        .post(`/o/${slug}/triggers`)
        .set(auth())
        .send({ title, entityHint: 'service:web-edge', severity: 'sev2' });
      if (t.status === 201) return t.body.incidentId as string;
      if (t.status !== 403 || Date.now() > deadline) throw new Error(`manual trigger → ${t.status}: ${JSON.stringify(t.body)}`);
      await sleep(500);
    }
  }
  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`${base(id)}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }
  async function nextSeq(id: string): Promise<number> {
    const tl = await timeline(id);
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  async function sources(id: string): Promise<Sources> {
    return (await request(server).get(`${base(id)}/context/sources`).set(auth()).expect(200)).body as Sources;
  }
  async function frame(id: string): Promise<Frame> {
    return (await request(server).get(`${base(id)}/edge/context/frame`).set(auth()).expect(200)).body as Frame;
  }
  async function waitFor(id: string, pred: (tl: TimelineEvent[]) => boolean, ms = 20_000): Promise<TimelineEvent[]> {
    const t0 = Date.now();
    let tl = await timeline(id);
    while (Date.now() - t0 < ms && !pred(tl)) {
      await sleep(300);
      tl = await timeline(id);
    }
    return tl;
  }

  it('attach a window and a past incident → 201 each; sources and the frame list both, listening defaults true', async () => {
    const past = await openIncident('Earlier CloudFront 5xx');
    const id = await openIncident();

    const win = await request(server)
      .post(`${base(id)}/context/attachments`)
      .set(auth())
      .send({ kind: 'window', ref: { since: '2026-09-21T13:00:00.000Z', until: '2026-09-21T14:30:00.000Z' } })
      .expect(201);
    expect(win.body.type).toBe('context.attached');
    expect(win.body.payload.kind).toBe('window');
    expect(typeof win.body.payload.label).toBe('string');
    expect(win.body.payload.displayName).toBe('room-context-owner');

    const pastAtt = await request(server)
      .post(`${base(id)}/context/attachments`)
      .set(auth())
      .send({ kind: 'past_incident', ref: { incidentId: past } })
      .expect(201);
    expect(pastAtt.body.payload.kind).toBe('past_incident');
    expect(String(pastAtt.body.payload.label)).toContain('Earlier CloudFront 5xx');

    const src = await sources(id);
    expect(src.attachments.map((a) => a.seq).sort()).toEqual([win.body.seq, pastAtt.body.seq].sort());
    expect(src.listening).toBe(true);
    expect(src.memoryInPlay).toBe(0);

    const f = await frame(id);
    expect((f.attachments ?? []).map((a) => a.seq).sort()).toEqual([win.body.seq, pastAtt.body.seq].sort());
    expect(f.listening).toBe(true);
    const winInFrame = (f.attachments ?? []).find((a) => a.seq === win.body.seq)!;
    expect(winInFrame.kind).toBe('window');
    expect(winInFrame.ref).toEqual({ since: '2026-09-21T13:00:00.000Z', until: '2026-09-21T14:30:00.000Z' });
    expect(winInFrame.by.humanActorId).toBe(win.body.actorId);

    // (2) detach the window → gone from sources; a second detach is a 400.
    const det = await request(server).delete(`${base(id)}/context/attachments/${win.body.seq}`).set(auth()).expect(201);
    expect(det.body.type).toBe('context.detached');
    expect(det.body.payload.attachedSeq).toBe(win.body.seq);
    const after = await sources(id);
    expect(after.attachments.map((a) => a.seq)).toEqual([pastAtt.body.seq]);
    await request(server).delete(`${base(id)}/context/attachments/${win.body.seq}`).set(auth()).expect(400);
    await request(server).delete(`${base(id)}/context/attachments/not-a-seq`).set(auth()).expect(400);
  }, 60_000);

  it('rejects refs that name nothing with 400', async () => {
    const id = await openIncident();
    await request(server)
      .post(`${base(id)}/context/attachments`)
      .set(auth())
      .send({ kind: 'component', ref: { elementId: '00000000-0000-4000-8000-000000000000' } })
      .expect(400);
    await request(server)
      .post(`${base(id)}/context/attachments`)
      .set(auth())
      .send({ kind: 'component', ref: { elementId: 'not-a-uuid' } })
      .expect(400);
    // A window whose ends are reversed, and a self-referencing past incident.
    await request(server)
      .post(`${base(id)}/context/attachments`)
      .set(auth())
      .send({ kind: 'window', ref: { since: '2026-09-21T14:30:00.000Z', until: '2026-09-21T13:00:00.000Z' } })
      .expect(400);
    await request(server)
      .post(`${base(id)}/context/attachments`)
      .set(auth())
      .send({ kind: 'past_incident', ref: { incidentId: id } })
      .expect(400);
    expect((await sources(id)).attachments).toEqual([]);
  }, 60_000);

  it('instructions: PUT → version 1, GET returns it, the frame carries the body, PUT again → version 2, versions lists both', async () => {
    const id = await openIncident();
    expect((await request(server).get(`/o/${slug}/instructions`).set(auth()).expect(200)).body).toEqual({
      version: 0,
      body: '',
      componentSections: {},
    });
    expect((await frame(id)).instructions).toBeUndefined();

    const v1 = await request(server)
      .put(`/o/${slug}/instructions`)
      .set(auth())
      .send({ body: 'Always check the CDN origin first.', componentSections: {} })
      .expect(200);
    expect(v1.body.version).toBe(1);
    expect(v1.body.body).toBe('Always check the CDN origin first.');
    expect(typeof v1.body.updatedAt).toBe('string');
    expect(typeof v1.body.updatedBy).toBe('string');

    const got = await request(server).get(`/o/${slug}/instructions`).set(auth()).expect(200);
    expect(got.body.version).toBe(1);
    expect(got.body.body).toBe('Always check the CDN origin first.');

    const f = await frame(id);
    expect(f.instructions?.version).toBe(1);
    expect(f.instructions?.body).toBe('Always check the CDN origin first.');
    expect(f.instructions?.componentSections).toEqual({});

    const v2 = await request(server)
      .put(`/o/${slug}/instructions`)
      .set(auth())
      .send({ body: 'Always check the CDN origin first, then the deploy log.' })
      .expect(200);
    expect(v2.body.version).toBe(2);

    const versions = await request(server).get(`/o/${slug}/instructions/versions`).set(auth()).expect(200);
    expect(Array.isArray(versions.body)).toBe(true);
    expect(versions.body).toHaveLength(2);
    expect(versions.body.map((v: { version: number }) => v.version).sort()).toEqual([1, 2]);
    for (const row of versions.body as Array<Record<string, unknown>>) {
      expect(typeof row.actorId).toBe('string');
      expect(typeof row.createdAt).toBe('string');
      expect(typeof row.bodyLength).toBe('number');
    }

    // A body over the bound and an unknown key are both 400s.
    await request(server).put(`/o/${slug}/instructions`).set(auth()).send({ body: 'x'.repeat(20_001) }).expect(400);
    await request(server).put(`/o/${slug}/instructions`).set(auth()).send({ body: 'ok', extra: true }).expect(400);
  }, 60_000);

  it('diagnose with a focus → 202; agent.run.started records focus + focusedBy = the member', async () => {
    const id = await openIncident();
    const started = await request(server).post(`${base(id)}/diagnose`).set(auth()).send({ focus: 'the 13:58 deploy' });
    expect(started.status).toBe(202);

    const tl = await waitFor(id, (t) => t.some((e) => e.type === 'agent.run.started'));
    const run = tl.find((e) => e.type === 'agent.run.started');
    expect(run).toBeDefined();
    const payload = run!.payload as Record<string, unknown>;
    expect(payload.focus).toBe('the 13:58 deploy');
    // The member's own sub, as stamped on any row this session appends.
    const seq = await nextSeq(id);
    const mine = await request(server)
      .post(`${base(id)}/events`)
      .set(auth())
      .send({ type: 'chat.message', expectedSeq: seq, payload: { text: 'noted' } })
      .expect(201);
    expect((payload.focusedBy as Record<string, unknown>).humanActorId).toBe(mine.body.actorId);
    expect((payload.focusedBy as Record<string, unknown>).displayName).toBe('room-context-owner');

    // The frame derives the current focus from that run row.
    const f = await frame(id);
    expect(f.focus?.focus).toBe('the 13:58 deploy');
    expect(f.focus?.by.humanActorId).toBe(mine.body.actorId);

    // Over the bound → 400, never a run.
    await request(server).post(`${base(id)}/diagnose`).set(auth()).send({ focus: 'x'.repeat(501) }).expect(400);
  }, 60_000);

  it('events: chat.reaction is validated by type (confirmed → 201, party → 400)', async () => {
    const id = await openIncident();
    let seq = await nextSeq(id);
    const msg = await request(server)
      .post(`${base(id)}/events`)
      .set(auth())
      .send({ type: 'chat.message', expectedSeq: seq, payload: { text: 'origin looks healthy' } })
      .expect(201);

    seq = await nextSeq(id);
    const ok = await request(server)
      .post(`${base(id)}/events`)
      .set(auth())
      .send({ type: 'chat.reaction', expectedSeq: seq, payload: { targetSeq: msg.body.seq, kind: 'confirmed' } })
      .expect(201);
    expect(ok.body.type).toBe('chat.reaction');
    expect(ok.body.payload.kind).toBe('confirmed');
    expect(ok.body.payload.displayName).toBe('room-context-owner');

    seq = await nextSeq(id);
    const bad = await request(server)
      .post(`${base(id)}/events`)
      .set(auth())
      .send({ type: 'chat.reaction', expectedSeq: seq, payload: { targetSeq: msg.body.seq, kind: 'party' } })
      .expect(400);
    expect(String(bad.body.message)).toContain('chat.reaction');
    expect((await timeline(id)).filter((e) => e.type === 'chat.reaction')).toHaveLength(1);

    // The same validation covers the other new human-only types.
    seq = await nextSeq(id);
    await request(server)
      .post(`${base(id)}/events`)
      .set(auth())
      .send({ type: 'beacon.listening.changed', expectedSeq: seq, payload: { listening: 'no' } })
      .expect(400);
    seq = await nextSeq(id);
    await request(server)
      .post(`${base(id)}/events`)
      .set(auth())
      .send({ type: 'beacon.listening.changed', expectedSeq: seq, payload: { listening: false } })
      .expect(201);
    expect((await sources(id)).listening).toBe(false);
    expect((await frame(id)).listening).toBe(false);
  }, 60_000);

  it('events: ?limit and ?beforeSeq page the room backwards', async () => {
    const id = await openIncident();
    for (const text of ['one', 'two', 'three']) {
      const seq = await nextSeq(id);
      await request(server).post(`${base(id)}/events`).set(auth()).send({ type: 'chat.message', expectedSeq: seq, payload: { text } }).expect(201);
    }
    const all = await timeline(id);
    const head = Math.max(...all.map((e) => e.seq ?? 0));
    const newest2 = (await request(server).get(`${base(id)}/events`).query({ limit: 2 }).set(auth()).expect(200)).body as TimelineEvent[];
    expect(newest2.map((e) => e.seq)).toEqual([head - 1, head]);
    const below = (await request(server).get(`${base(id)}/events`).query({ limit: 1, beforeSeq: head }).set(auth()).expect(200)).body as TimelineEvent[];
    expect(below.map((e) => e.seq)).toEqual([head - 1]);
    await request(server).get(`${base(id)}/events`).query({ limit: 0 }).set(auth()).expect(400);
  }, 60_000);
});
