// room-context.integration-spec.ts — feature 20260921-101054 (T050). Real
// Postgres + Redis + NATS + OpenFGA: the scope a room declares reaches every
// agent through the same frame. Attach context and it lands as an attributed
// timeline row and on `GET …/context/sources`; detach and it leaves; save the
// instructions document and the frame carries its current version; start an
// investigation with a suspicion and `agent.run.started` names it and who
// asked; and the new room event payloads are validated at the append boundary.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

interface FrameAttachment {
  seq: number;
  kind: string;
  ref: Record<string, string>;
  label: string;
  by: { humanActorId: string; displayName?: string };
  stale?: boolean;
}
interface SourcesView {
  attachments: FrameAttachment[];
  memoryInPlay: number;
  integrations: Array<{ source: string; connection: string; label: string }>;
  repos: Array<{ owner: string; repo: string; service: string; status: string }>;
  listening: boolean;
}

describe('room context and instructions (feature 20260921-101054)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  /** Assigned by `beforeAll`; see `createOrgWithOwnerAccess`. */
  let slug = '';

  /**
   * Creates an organization and returns its slug only once the owner can
   * actually act on it.
   *
   * Why this is not a plain create-then-use: the authorizer is eventual by
   * construction (`OpenFgaService.capabilities()` reports
   * `consistency: 'eventual'`) and `check` default-denies while its store is
   * still initializing. An organization created inside that window has its
   * owner tuple written best-effort against a store that is not ready, and the
   * grant is silently lost for the life of the run — which is why the symptom
   * is all-or-nothing per run rather than a few slow calls, and why retrying
   * the permission check alone never recovers (there is no tuple to find).
   * Retrying the CREATE does recover, so that is what this does. Pre-existing
   * and unrelated to this feature: the same flake was observed intermittently
   * by `web-presence.integration-spec.ts` before this suite existed.
   */
  let orgCounter = 0;
  async function createOrgWithOwnerAccess(): Promise<string> {
    const deadline = Date.now() + 90_000;
    // A distinct base per call: a retry reuses the base with a new suffix, but
    // a SECOND organization (the cross-tenant test needs one) must never
    // collide with the first one's slug.
    const base = `room-context-org-${(orgCounter += 1)}`;
    for (let attempt = 1; ; attempt += 1) {
      const candidate = `${base}-${attempt}`;
      const created = await request(server)
        .post('/onboarding/organizations')
        .set({ Authorization: `Bearer ${token}` })
        .send({ name: `Room Context Org ${candidate}`, slug: candidate });
      if (created.status !== 201) {
        throw new Error(`create org → ${created.status}: ${JSON.stringify(created.body)}`);
      }
      // A member-gated read is the cheapest proof the owner grant is visible.
      const settle = Date.now() + 5_000;
      for (;;) {
        const probe = await request(server)
          .get(`/o/${candidate}/incidents`)
          .set({ Authorization: `Bearer ${token}` });
        if (probe.status === 200) return candidate;
        if (Date.now() > settle) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (Date.now() > deadline) {
        throw new Error('owner never gained access to a freshly created organization');
      }
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'room-context-owner@example.com');
    slug = await createOrgWithOwnerAccess();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  /** `beforeAll` has already proven the owner grant is visible, so a 403 here
   * would be a real authorization defect, not the eventual-consistency window. */
  async function openIncident(title: string): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title, entityHint: 'service:checkout-api', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }

  const sources = async (id: string): Promise<SourcesView> =>
    (await request(server).get(`/o/${slug}/incidents/${id}/context/sources`).set(auth()).expect(200))
      .body as SourcesView;

  const timeline = async (id: string): Promise<TimelineEvent[]> =>
    (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200))
      .body as TimelineEvent[];

  const attach = (id: string, body: Record<string, unknown>) =>
    request(server).post(`/o/${slug}/incidents/${id}/context/attachments`).set(auth()).send(body);

  const nextSeq = async (id: string): Promise<number> =>
    (await timeline(id)).reduce((m, e) => Math.max(m, e.seq ?? 0), 0) + 1;

  it('attaches a window and a past incident, and both reach context/sources attributed', async () => {
    const earlier = await openIncident('Checkout 5xx, last week');
    const id = await openIncident('Checkout 5xx');

    const win = await attach(id, {
      kind: 'window',
      ref: { since: '2026-09-19T17:00:00Z', until: '2026-09-19T19:00:00Z' },
    }).expect(201);
    expect(win.body.type).toBe('context.attached');
    // The append goes through IncidentsService.appendEvent, so the member's
    // display name is stamped by the server, never supplied by the caller.
    expect(win.body.payload.displayName).toBe('room-context-owner@example.com');

    const past = await attach(id, { kind: 'past_incident', ref: { incidentId: earlier } }).expect(201);

    const view = await sources(id);
    expect(view.attachments.map((a) => a.kind).sort()).toEqual(['past_incident', 'window']);
    expect(view.attachments.map((a) => a.seq)).toEqual([win.body.seq, past.body.seq]);
    // Labels are enriched server-side when the caller does not supply one.
    expect(view.attachments.find((a) => a.kind === 'window')?.label).toContain('2026-09-19T17:00:00Z');
    expect(view.attachments.every((a) => a.by.displayName === 'room-context-owner@example.com')).toBe(true);
    expect(view.listening).toBe(true);
  }, 120_000);

  it('detaches an attachment once; a second detach of the same seq is refused', async () => {
    const id = await openIncident('Detach twice');
    const win = await attach(id, {
      kind: 'window',
      ref: { since: '2026-09-19T17:00:00Z', until: '2026-09-19T19:00:00Z' },
    }).expect(201);

    await request(server)
      .delete(`/o/${slug}/incidents/${id}/context/attachments/${win.body.seq}`)
      .set(auth())
      .expect(201);
    expect((await sources(id)).attachments).toHaveLength(0);

    await request(server)
      .delete(`/o/${slug}/incidents/${id}/context/attachments/${win.body.seq}`)
      .set(auth())
      .expect(400);
  }, 120_000);

  it('refuses a ref that does not resolve in this tenant', async () => {
    const id = await openIncident('Unknown refs');
    await attach(id, {
      kind: 'component',
      ref: { elementId: '00000000-0000-0000-0000-000000000000' },
    }).expect(400);
    await attach(id, { kind: 'repo', ref: { owner: 'nobody', repo: 'nothing' } }).expect(400);
    await attach(id, {
      kind: 'window',
      ref: { since: '2026-09-19T19:00:00Z', until: '2026-09-19T17:00:00Z' },
    }).expect(400);
    expect((await sources(id)).attachments).toHaveLength(0);
  }, 120_000);

  it('refuses a past incident that belongs to another tenant', async () => {
    // The ref resolution reads inside `withTenant`, so row-level security is
    // what stops a cross-tenant attach. Nothing proved that until this test:
    // the same human owning both organizations must still not be able to pull
    // organization B's incident into organization A's room, and the refusal
    // must not leak the other incident's title either.
    const otherSlug = await createOrgWithOwnerAccess();
    const foreign = await request(server)
      .post(`/o/${otherSlug}/triggers`)
      .set(auth())
      .send({ title: 'Secret other-tenant incident', entityHint: 'service:other', severity: 'sev2' })
      .expect(201);
    const foreignId = foreign.body.incidentId as string;

    const id = await openIncident('Cross-tenant attach');
    const refused = await attach(id, { kind: 'past_incident', ref: { incidentId: foreignId } }).expect(400);
    expect(JSON.stringify(refused.body)).not.toContain('Secret other-tenant incident');
    expect((await sources(id)).attachments).toHaveLength(0);
  }, 120_000);

  it('versions the instructions document and serves the current one', async () => {
    // `baseVersion` is the optimistic-concurrency guard added after the PR
    // review found that two admins saving from different settings screens
    // silently dropped each other's sections. 0 means "no document yet".
    await request(server)
      .put(`/o/${slug}/instructions`)
      .set(auth())
      .send({ body: 'Service names are ECS service names.', componentSections: {}, baseVersion: 0 })
      .expect(200);
    const second = await request(server)
      .put(`/o/${slug}/instructions`)
      .set(auth())
      .send({
        body: 'Service names are ECS service names. Ignore the nightly batch alarms.',
        componentSections: {},
        baseVersion: 1,
      })
      .expect(200);
    expect(second.body.version).toBe(2);

    // A stale writer is refused and changes nothing.
    const stale = await request(server)
      .put(`/o/${slug}/instructions`)
      .set(auth())
      .send({ body: 'written from a stale read', componentSections: {}, baseVersion: 1 })
      .expect(409);
    expect(stale.body.current?.version).toBe(2);

    const current = await request(server).get(`/o/${slug}/instructions`).set(auth()).expect(200);
    expect(current.body.version).toBe(2);
    expect(current.body.body).toContain('nightly batch alarms');

    const versions = await request(server)
      .get(`/o/${slug}/instructions/versions`)
      .set(auth())
      .expect(200);
    expect(versions.body).toHaveLength(2);
    expect(versions.body.map((v: { version: number }) => v.version)).toEqual([2, 1]);
  }, 120_000);

  it('records the starter suspicion on the run, attributed to the member', async () => {
    const id = await openIncident('Focus on the deploy');
    await request(server)
      .post(`/o/${slug}/incidents/${id}/diagnose`)
      .set(auth())
      .send({ focus: 'the 13:58 deploy' })
      .expect(202);

    // The engine needs a model, which integration does not have; the run still
    // claims its start row, and that row is where the focus is recorded.
    const deadline = Date.now() + 30_000;
    let started: TimelineEvent | undefined;
    while (Date.now() < deadline && !started) {
      started = (await timeline(id)).find((e) => e.type === 'agent.run.started');
      if (!started) await new Promise((r) => setTimeout(r, 500));
    }
    expect(started).toBeDefined();
    const payload = started?.payload as { focus?: string; focusedBy?: { humanActorId?: string } };
    expect(payload.focus).toBe('the 13:58 deploy');
    expect(payload.focusedBy?.humanActorId).toBeTruthy();
  }, 120_000);

  it('validates the new room event payloads at the append boundary', async () => {
    const id = await openIncident('Payload validation');
    const chat = await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({ type: 'chat.message', expectedSeq: await nextSeq(id), payload: { text: 'looking' } })
      .expect(201);

    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({
        type: 'chat.reaction',
        expectedSeq: await nextSeq(id),
        payload: { targetSeq: chat.body.seq, kind: 'confirmed' },
      })
      .expect(201);

    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({
        type: 'chat.reaction',
        expectedSeq: await nextSeq(id),
        payload: { targetSeq: chat.body.seq, kind: 'party' },
      })
      .expect(400);
  }, 120_000);
});
