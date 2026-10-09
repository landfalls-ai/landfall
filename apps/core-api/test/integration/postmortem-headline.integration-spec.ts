// postmortem-headline.integration-spec.ts — feature 20260904-095747 (D4, T032;
// spec US3 AS1–AS3, FR-013–FR-016). Boots the real stack and reads the record
// over HTTP:
//   • an admitted hypothesis headlines over a higher-confidence unadmitted one,
//     which is listed under "Considered, not admitted" with the reason it never
//     entered — the same shortfall the governance view shows for that claim;
//   • with nothing admitted, a closed incident's record says "No root cause
//     was established." and carries no `rootCause` at all;
//   • in a report-only organization the record's main-context entry reasons
//     are `gate-shadow`, equal to what `GET …/governance` serves, and the
//     headline follows the pass-through gate exactly as the Context tab does.
import request from 'supertest';
import type { Server } from 'node:http';
import type { GovernanceProjection } from '@landfall/vetting';
import type { PostIncidentRecord } from '@landfall/scribe';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

describe('postmortem headline requires admission (20260904-095747 D4)', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'headline-org';
  const shadowSlug = 'headline-shadow-org';
  let token: string;
  let shadowToken: string;

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function timeline(org: string, t: string, incidentId: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${org}/incidents/${incidentId}/events`).set(bearer(t)).expect(200)).body as TimelineEvent[];
  }

  /** Append a raw event, retrying the optimistic-concurrency 409 — the same
   * helper every sibling spec carries. Returns the seq it landed at. */
  async function postEvent(org: string, t: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline(org, t, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`/o/${org}/incidents/${incidentId}/events`).set(bearer(t)).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  async function openIncident(org: string, t: string): Promise<string> {
    const trig = await request(server).post(`/o/${org}/triggers`).set(bearer(t)).send({ title: 'Origin regression', entityHint: 'service:origin', severity: 'sev2' }).expect(201);
    return trig.body.incidentId as string;
  }

  /** A hypothesis the way the diagnosis agent records one, then a claim citing
   * it the way `stageClaimForHypothesis` stages it. */
  async function raiseHypothesis(org: string, t: string, incidentId: string, statement: string, confidence: number): Promise<number> {
    return postEvent(org, t, incidentId, 'agent.hypothesis.raised', { statement, confidence });
  }
  async function proposeHypothesis(org: string, t: string, incidentId: string, hypothesisSeq: number, statement: string): Promise<number> {
    const res = await request(server)
      .post(`/o/${org}/incidents/${incidentId}/claims`)
      .set(bearer(t))
      // The hypothesis in its own words; the link to it is the provenance ref
      // (the old `Hypothesis (seq N):` prefix is gone, hypothesis-claim.ts).
      .send({ claimClass: 'causal', statement, provenance: [{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq, quote: statement }] })
      .expect(202);
    return res.body.claimSeq as number;
  }
  async function admit(org: string, t: string, incidentId: string, claimSeq: number): Promise<void> {
    await request(server).post(`/o/${org}/incidents/${incidentId}/claims/${claimSeq}/override`).set(bearer(t)).send({ decision: 'admit', reason: 'confirmed on the LB panel' }).expect(202);
  }
  async function record(org: string, t: string, incidentId: string): Promise<PostIncidentRecord> {
    return (await request(server).get(`/o/${org}/incidents/${incidentId}/postmortem`).set(bearer(t)).expect(200)).body as PostIncidentRecord;
  }
  async function governance(org: string, t: string, incidentId: string): Promise<GovernanceProjection> {
    return (await request(server).get(`/o/${org}/incidents/${incidentId}/governance`).set(bearer(t)).expect(200)).body as GovernanceProjection;
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'headline-owner@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(token)).send({ name: 'Headline Org', slug }).expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(bearer(token)).send({ mode: 'on' }).expect(200);

    shadowToken = await onboardUser(stack.app, 'headline-shadow-owner@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(shadowToken)).send({ name: 'Headline Shadow Org', slug: shadowSlug }).expect(201);
    await request(server).patch(`/o/${shadowSlug}/admission-policy`).set(bearer(shadowToken)).send({ mode: 'shadow' }).expect(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
  });

  it('AS1: the admitted hypothesis headlines; the higher-confidence unadmitted one is considered, with the reason the governance view gives', async () => {
    const incidentId = await openIncident(slug, token);
    const accepted = await raiseHypothesis(slug, token, incidentId, 'the origin deploy regressed the pool size', 0.5);
    const surer = await raiseHypothesis(slug, token, incidentId, 'a CDN cache purge caused the 5xx', 0.9);
    const acceptedClaim = await proposeHypothesis(slug, token, incidentId, accepted, 'the origin deploy regressed the pool size');
    await admit(slug, token, incidentId, acceptedClaim);
    const surerClaim = await proposeHypothesis(slug, token, incidentId, surer, 'a CDN cache purge caused the 5xx'); // waiting

    const rec = await record(slug, token, incidentId);
    expect(rec.rootCauseEstablished).toBe(true);
    expect(rec.rootCause).toMatchObject({ statement: 'the origin deploy regressed the pool size', confidence: 0.5, seq: accepted });
    expect(rec.summary).toContain('Likely root cause: the origin deploy regressed the pool size');
    expect(rec.summary).not.toContain('CDN cache purge');

    const considered = rec.consideredHypotheses.find((h) => h.seq === surer);
    expect(considered).toBeDefined();
    expect(considered!.reason).toBeTruthy();
    // the reason is the staged claim's own shortfall — the one the live view shows
    const view = await governance(slug, token, incidentId);
    const item = view.items.find((i) => i.anchorSeq === surerClaim)!;
    expect(item.state).toBe('waiting');
    expect(considered!.reason).toBe(rec.consideredNotAdmitted?.entries.find((e) => e.claimSeq === surerClaim)?.finalShortfall?.text);
    // and the appendix names exactly that claim as the one left unadmitted
    expect(rec.consideredNotAdmitted?.entries.map((e) => e.claimSeq)).toEqual([surerClaim]);
  }, 120_000);

  it('AS2: nothing admitted → no root cause, said in words, on the closed record', async () => {
    const incidentId = await openIncident(slug, token);
    const h = await raiseHypothesis(slug, token, incidentId, 'never accepted by the room', 0.95);
    await proposeHypothesis(slug, token, incidentId, h, 'never accepted by the room');
    await postEvent(slug, token, incidentId, 'status.changed', { status: 'resolved' });

    const rec = await record(slug, token, incidentId);
    expect(rec.rootCauseEstablished).toBe(false);
    expect('rootCause' in rec).toBe(false);
    expect(rec.summary.startsWith('No root cause was established.')).toBe(true);
    expect(rec.consideredHypotheses).toHaveLength(1);
    expect(rec.consideredHypotheses[0].reason).toBeTruthy();
  }, 120_000);

  it('a hypothesis nobody ever proposed is considered with "never proposed to the main context"', async () => {
    const incidentId = await openIncident(slug, token);
    await raiseHypothesis(slug, token, incidentId, 'raised in passing, never proposed', 0.8);
    const rec = await record(slug, token, incidentId);
    expect(rec.rootCauseEstablished).toBe(false);
    expect(rec.summary.startsWith('No root cause has been established yet.')).toBe(true);
    expect(rec.consideredHypotheses[0].reason).toBe('never proposed to the shared context');
  }, 120_000);

  it("AS3 / FR-016: a report-only organization's record reads `gate-shadow` entries, equal to the governance view, and headlines what the Context tab shows in context", async () => {
    const incidentId = await openIncident(shadowSlug, shadowToken);
    const h = await raiseHypothesis(shadowSlug, shadowToken, incidentId, 'shadow-mode hypothesis, uncorroborated', 0.6);
    const claimSeq = await proposeHypothesis(shadowSlug, shadowToken, incidentId, h, 'shadow-mode hypothesis, uncorroborated');

    const rec = await record(shadowSlug, shadowToken, incidentId);
    const view = await governance(shadowSlug, shadowToken, incidentId);
    expect(view.status.gateMode).toBe('shadow');
    const item = view.items.find((i) => i.anchorSeq === claimSeq)!;
    expect(item.entry?.reason).toBe('gate-shadow');

    const entry = rec.mainContext!.entries.find((e) => e.statement === item.statement)!;
    expect(entry.entry?.reason).toBe(item.entry!.reason);
    expect(entry.finalState).toBe(item.state);
    // in report-only the gate excludes nothing, so the headline follows the
    // Context tab: the hypothesis is in context and headlines
    expect(rec.rootCauseEstablished).toBe(true);
    expect(rec.rootCause?.seq).toBe(h);
    expect(rec.consideredNotAdmitted?.entries).toEqual([]);
  }, 120_000);
});
