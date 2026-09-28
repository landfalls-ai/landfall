// dual-track.integration-spec.ts — feature 027 GATE (Testcontainers: real Postgres
// + NATS). Boots the full app (OutboxRelayWorker → NATS → ChatReactionService) and
// drives the dual-track loop end to end, asserting the critical guardrails:
//   • the diagnosis run emits BOTH tracks (fast-stabilization + production-mitigation)
//     and upserts the single w-remediation widget (US1/US2/US3, FR-001/002/009)
//   • a finding + question with no suggestion from Beacon leaves the tracks
//     alone (2026-09-29: a lane changes only for a fix Beacon itself suggested
//     on evidence; a keyword in a finding used to post a canned rollback)
//   • recording the fast fix as applied does NOT touch the mitigation (independent, FR-007)
//   • closing the incident freezes the tracks — no further proposals (FR-011)
//   • every execution stays propose-only behind the reused 007 approval gate.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';
import { buildFastStabilization, trackProposedEvent } from '@landfall/dual-track';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('dual-track remediation (feature 027)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'dual-track-org';

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'true'; // must be set before the app boots
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'dual-track-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Dual Track Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
  const base = (id: string): string => `/o/${slug}/incidents/${id}`;

  async function openIncident(): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }
  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`${base(id)}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }
  async function nextSeq(id: string): Promise<number> {
    const tl = await timeline(id);
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  async function post(id: string, type: string, payload: Record<string, unknown>): Promise<void> {
    // retry on optimistic-concurrency conflict — the diagnosis run + chat reactor
    // append to the same timeline concurrently (same OCC pattern as appendOcc).
    for (let attempt = 0; attempt < 12; attempt++) {
      const res = await request(server)
        .post(`${base(id)}/events`)
        .set(auth())
        .send({ type, expectedSeq: await nextSeq(id), payload });
      if (res.status === 201) return;
      if (res.status !== 409) throw new Error(`POST ${type} → ${res.status}`);
      await sleep(150);
    }
    throw new Error(`POST ${type} kept conflicting`);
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
  const remWidgetExecuted = (tl: TimelineEvent[]): TimelineEvent[] =>
    tl.filter((e) => e.type === 'agent.widget.executed' && (e.payload as Record<string, unknown>)?.widgetId === 'w-remediation');
  const trackProposals = (tl: TimelineEvent[], track?: string): TimelineEvent[] =>
    tl.filter((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      return e.type === 'remediation.proposed' && (p.track === 'fast-stabilization' || p.track === 'production-mitigation') && (!track || p.track === track);
    });
  async function tracks(id: string): Promise<Record<string, any>> {
    return (await request(server).get(`${base(id)}/remediation/tracks`).set(auth()).expect(200)).body;
  }

  it('US1+US2+US3: the diagnosis run emits BOTH tracks and upserts w-remediation', async () => {
    const id = await openIncident();
    await request(server).post(`${base(id)}/diagnose`).set(auth()).expect(202);

    const tl = await waitFor(id, (t) => remWidgetExecuted(t).length > 0 && trackProposals(t).length >= 2);
    expect(remWidgetExecuted(tl).length).toBeGreaterThan(0);
    expect(trackProposals(tl, 'fast-stabilization').length).toBeGreaterThanOrEqual(1);
    expect(trackProposals(tl, 'production-mitigation').length).toBeGreaterThanOrEqual(1);

    // widget shows both distinct sections + the temporary badge marker.
    const lines = ((remWidgetExecuted(tl).at(-1)!.payload as any).data.lines as Array<{ message: string }>).map((l) => l.message).join('\n');
    expect(lines).toContain('## FAST FIX');
    expect(lines).toContain('[temporary]');
    expect(lines).toContain('## ROOT-CAUSE MITIGATION');

    const proj = await tracks(id);
    expect(proj.fast.track).toBe('fast-stabilization');
    expect(proj.mitigation.track).toBe('production-mitigation');
    expect(proj.fast.remediationId).not.toBe(proj.mitigation.remediationId); // distinct ids (FR-007)
  }, 90_000);

  const runEnded = (t: TimelineEvent[]): boolean => t.some((e) => e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup');

  it('a finding + question with no suggestion from Beacon posts no fix and leaves both tracks as they were', async () => {
    const id = await openIncident();
    await request(server).post(`${base(id)}/diagnose`).set(auth()).expect(202);
    await waitFor(id, (t) => trackProposals(t).length >= 2 && runEnded(t));
    const before = await tracks(id);
    const countBefore = trackProposals(await timeline(id)).length;

    // The exact shape that used to post "Roll the origin back to the last
    // known-good release": a finding with "5xx" and "deploy" in it, then a
    // question that pokes the reactor.
    await post(id, 'agent.finding', { text: '5xx spiked after deploy d-991', resource: 'cloudfront/5xxErrorRate' });
    await post(id, 'chat.message', { text: '@agent what is the fast fix now?' });
    const tl = await waitFor(id, (t) => t.some((e) => e.type === 'agent.message'));

    expect(tl.some((e) => e.type === 'agent.message')).toBe(true); // the turn did run
    expect(trackProposals(tl).length).toBe(countBefore);
    const after = await tracks(id);
    expect(after.fast.kind).toBe(before.fast.kind);
    expect(after.fast.version).toBe(before.fast.version);
    expect(after.fast.actionType).not.toBe('rollback-origin');
    expect(JSON.stringify(trackProposals(tl))).not.toContain('Roll the origin back');
  }, 90_000);

  it('FR-007: recording the fast fix as applied externally does NOT touch the mitigation (suggest-only)', async () => {
    const id = await openIncident();
    await request(server).post(`${base(id)}/diagnose`).set(auth()).expect(202);
    await waitFor(id, (t) => trackProposals(t).length >= 2 && runEnded(t));
    // A fast-lane suggestion, the shape Beacon's own evidence-backed temporary
    // suggestion takes. Posted directly: this suite runs no model, so the
    // engine never suggests anything itself (the lane derivation is covered by
    // remediation-widget.spec.ts and chat-reaction.service.spec.ts).
    const mitigationId = (await tracks(id)).mitigation.remediationId as string;
    const fast = buildFastStabilization({
      remediationId: `rem-fast-${id}`,
      actionType: 'fast-stabilization',
      description: 'Go back to web-edge v2.3.0.',
      blastRadius: 'Checkout traffic for about a minute.',
      undo: 'Deploy v2.3.1 again.',
      mitigationExists: true,
      followUpMitigationId: mitigationId,
      provenance: [{ sourceType: 'hypothesis', quote: 'the origin pool was exhausted' }],
      agentInstanceId: 'diagnosis-agent',
    });
    const built = trackProposedEvent(fast.remediationId, fast, new Date().toISOString());
    await post(id, built.type, built.payload);
    await waitFor(id, (t) => trackProposals(t, 'fast-stabilization').some((e) => (e.payload as any).kind === 'action'));

    const before = await tracks(id);
    // The retired approve route answers 410 and writes nothing.
    await request(server)
      .post(`${base(id)}/remediation/proposals/${before.fast.remediationId}/approve`)
      .set(auth())
      .send({ version: before.fast.version })
      .expect(410);
    expect((await tracks(id)).fast.status).toBe('proposed');

    await post(id, 'remediation.applied-externally', { sourceSeq: before.fast.seq ?? 0, remediationId: before.fast.remediationId });

    const after = await tracks(id);
    expect(after.fast.status).toBe('applied-externally');
    expect(after.mitigation.status).toBe('proposed'); // independent (FR-007)
  }, 90_000);

  it('FR-011: closing the incident freezes the tracks (no further proposals)', async () => {
    const id = await openIncident();
    await request(server).post(`${base(id)}/diagnose`).set(auth()).expect(202);
    await waitFor(id, (t) => trackProposals(t).length >= 2);

    await post(id, 'status.changed', { status: 'resolved' });
    const frozenCount = trackProposals(await timeline(id)).length;

    // a finding + question on a resolved incident must not refresh the tracks.
    await post(id, 'agent.finding', { text: 'another 5xx after deploy d-992', resource: 'cloudfront/5xxErrorRate' });
    await post(id, 'chat.message', { text: '@agent fast fix now?' });
    await sleep(4_000);

    expect(trackProposals(await timeline(id)).length).toBe(frozenCount);
    expect((await tracks(id)).incidentOpen).toBe(false);
  }, 90_000);
});
