// scribe.integration-spec.ts — feature 015 (closes the 008 integration gap). Boots
// the real stack, seeds an edge finding (a participant contribution), then asserts
// the postmortem draft projection consolidates it (summary + a participant section),
// and that saving a draft appends a read-only snapshot event.
//
// Shared-context governance T072 (FR-026): the same incident also carries one
// governed finding — staged by the guest's edge agent, corroborated by the owner
// (admitted), pulled by the guest's agent, then flagged and voted out by both
// humans with reasons — and the record's `mainContext` entry is asserted EQUAL,
// field by field, to what `GET …/governance` serves for the same item. Both are
// one fold (`projectGovernance`); this proves neither side grew a second one.
import request from 'supertest';
import type { Server } from 'node:http';
import type { GovernanceProjection } from '@landfall/vetting';
import type { PostIncidentRecord } from '@landfall/scribe';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; actorId?: string | null; payload: Record<string, unknown> }
interface Postmortem { summary: string; participants: Array<{ humanActorId: string; contributions: number }>; remediations: unknown[]; widgets: unknown[] }

/** The `sub` a session token carries, read from the JWT payload without
 * verifying it — a test reading its own credential, not a trust decision. */
function subjectOf(jwt: string): string {
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
  return String(payload.sub);
}

describe('scribe postmortem (feature 008) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'scribe-org';
  let token: string;
  let incidentId: string;
  // T072: the second human (a guest through a redeemed share link) and the
  // edge agent bound to them.
  let edgeToken: string;
  let edgeSubject: string;
  let agentInstanceId: string;
  let ownerActorId: string;
  let governedSeq: number;

  const GOVERNED_STATEMENT = 'origin pool unhealthy on 3 hosts';
  const CORROBORATION_REASON = 'confirmed from the LB health panel';
  const FLAG_REASON = 'that panel was the wrong region';
  const OWNER_VOTE_REASON = 'confirmed wrong region on the LB';
  const GUEST_VOTE_REASON = 'agree, eu-west-1 not us-east-1';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function timeline(): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  /** Append a raw event, retrying the optimistic-concurrency 409 — the same
   * helper every sibling spec carries. */
  async function postEvent(type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline();
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'scribe-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Scribe Org', slug }).expect(201);
    // The tenant half of the gate and guest join, through the shipped admin
    // routes — `governance-view.integration-spec.ts` records why a guest edge
    // session (not the owner wearing two hats) is the second human.
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
    await request(server).put(`/o/${slug}/guest-join`).set(auth()).send({ guestJoinEnabled: true }).expect(200);
    const trig = await request(server).post(`/o/${slug}/triggers`).set(auth()).send({ title: 'Origin regression', entityHint: 'service:origin', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
    // seed a participant contribution so the postmortem has something to narrate
    const a1 = (await request(server).post(`/o/${slug}/incidents/${incidentId}/edge/join`).set(auth()).send({ edgeAgentLabel: 'Claude Code' }).expect(201)).body.agentInstanceId as string;
    await request(server).post(`/o/${slug}/incidents/${incidentId}/edge/contributions`).set(auth()).send({ agentInstanceId: a1, kind: 'finding', text: 'origin pool unhealthy' }).expect(202);
    ownerActorId = String((await timeline()).find((e) => e.type === 'incident.triggered' || e.type === 'edge.participant.joined')?.actorId ?? '');

    // ── T072: the governed finding ──────────────────────────────────────
    const base = `/o/${slug}/incidents/${incidentId}/edge`;
    const link = await request(server).post(`${base}/share-link`).set(auth()).send({}).expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({ guestDisplayName: 'Edge investigator' }).expect(201);
    edgeToken = redeemed.body.token as string;
    edgeSubject = subjectOf(edgeToken);
    const joined = await request(server).post(`${base}/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: 'Claude Code' }).expect(201);
    agentInstanceId = joined.body.agentInstanceId as string;

    // staged by the guest's agent, corroborated by the owner → admitted
    const staged = await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/claims`)
      .set(bearer(edgeToken))
      .send({ claimClass: 'observation', statement: GOVERNED_STATEMENT, agentInstanceId })
      .expect(202);
    governedSeq = staged.body.claimSeq as number;
    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/claims/${governedSeq}/position`)
      .set(auth())
      .send({ position: 'corroborate', reason: CORROBORATION_REASON })
      .expect(202);
    // pulled by the guest's agent, past the admission
    const head = Math.max(...(await timeline()).map((e) => e.seq));
    await postEvent('governance.pulled', {
      humanActorId: edgeSubject,
      agentInstanceId,
      edgeAgentLabel: 'Claude Code',
      displayName: 'Claude Code',
      kind: 'agent',
      channel: 'edge-companion',
      route: 'delta',
      throughSeq: head,
      at: new Date().toISOString(),
    });
    // flagged by the owner, voted out by both humans — with reasons, which the
    // vote route REQUIRES for a main-context item (research R11 S3)
    await request(server).post(`/o/${slug}/incidents/${incidentId}/vetting/flag`).set(auth())
      .send({ targetSeq: governedSeq, targetKind: 'finding', reason: FLAG_REASON }).expect(202);
    await request(server).post(`/o/${slug}/incidents/${incidentId}/vetting/vote`).set(auth())
      .send({ targetSeq: governedSeq, stance: 'concur', reason: OWNER_VOTE_REASON }).expect(202);
    await request(server).post(`/o/${slug}/incidents/${incidentId}/vetting/vote`).set(bearer(edgeToken))
      .send({ targetSeq: governedSeq, stance: 'concur', reason: GUEST_VOTE_REASON }).expect(202);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
  });

  it('projects a postmortem draft that consolidates the participant, and saves a snapshot', async () => {
    const draft = (await request(server).get(`/o/${slug}/incidents/${incidentId}/postmortem`).set(auth()).expect(200)).body as Postmortem;
    expect(draft.summary).toBeTruthy();
    expect(draft.participants.length).toBeGreaterThanOrEqual(1);
    expect(draft.participants[0].contributions).toBeGreaterThanOrEqual(1);

    await request(server).post(`/o/${slug}/incidents/${incidentId}/postmortem`).set(auth()).expect(202);
    const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as TimelineEvent[];
    expect(events.map((e) => e.type)).toContain('scribe.postmortem.drafted');
  }, 120_000);

  it("T072/FR-026: the record's mainContext entry equals the governance view's item — names, entry reason, pull channel, removal reasons", async () => {
    const record = (await request(server).get(`/o/${slug}/incidents/${incidentId}/postmortem`).set(auth()).expect(200)).body as PostIncidentRecord;
    const view = (await request(server).get(`/o/${slug}/incidents/${incidentId}/governance`).set(auth()).expect(200)).body as GovernanceProjection;

    expect(record.mainContext).toBeDefined();
    const entry = record.mainContext!.entries.find((e) => e.statement === GOVERNED_STATEMENT);
    const item = view.items.find((i) => i.kind === 'finding' && i.anchorSeq === governedSeq);
    expect(entry).toBeDefined();
    expect(item).toBeDefined();

    // The route shows it removed after entry; the record says the same.
    expect(item!.state).toBe('removed');
    expect(entry!.finalState).toBe(item!.state);
    expect(entry!.kind).toBe(item!.kind);
    expect(entry!.proposedBy).toBe(item!.proposer.displayName);
    expect(entry!.proposedByKind).toBe(item!.proposer.kind);

    // entry trail — who voted it in, and why
    expect(item!.entry).toBeDefined();
    expect(entry!.entry).toBeDefined();
    expect(entry!.entry!.reason).toBe(item!.entry!.reason);
    expect(entry!.entry!.at).toBe(item!.entry!.at);
    expect(entry!.entry!.votedBy).toEqual(
      item!.positions.map((p) => ({ by: p.by.displayName, kind: p.by.kind, position: p.position, ...(p.reason ? { reason: p.reason } : {}) })),
    );
    expect(entry!.entry!.votedBy.map((v) => v.reason)).toContain(CORROBORATION_REASON);

    // pull list — which member's agent read it, through which channel
    expect(item!.pulls).toHaveLength(1);
    expect(entry!.pulledBy).toEqual(item!.pulls.map((p) => ({ by: p.member.displayName, channel: p.channel, at: p.at })));
    expect(entry!.pulledBy[0].channel).toBe('edge-companion');

    // removal trail — who flagged it, who voted it out, and their reasons
    expect(item!.removals).toHaveLength(1);
    expect(entry!.removals).toHaveLength(1);
    const r = item!.removals[0];
    expect(entry!.removals[0]).toEqual({
      flaggedBy: r.flaggedBy.displayName,
      reason: r.rejectionReason || r.flagReason,
      votedOutBy: r.votes.filter((v) => v.stance === 'concur').map((v) => ({ by: v.by.displayName, kind: v.by.kind, ...(v.reason ? { reason: v.reason } : {}) })),
      at: r.quarantinedAt,
    });
    expect(entry!.removals[0].reason).toBe(FLAG_REASON);
    expect(entry!.removals[0].votedOutBy.map((v) => v.reason).sort()).toEqual([OWNER_VOTE_REASON, GUEST_VOTE_REASON].sort());

    // display names only, on both surfaces (FR-022, research R9)
    const text = JSON.stringify(record.mainContext);
    expect(text).not.toContain(edgeSubject);
    expect(text).not.toContain(agentInstanceId);
    if (ownerActorId) expect(text).not.toContain(ownerActorId);
    expect(text).not.toMatch(/guest:[0-9a-f-]{8,}/);
    for (const name of [entry!.proposedBy, ...entry!.entry!.votedBy.map((v) => v.by), ...entry!.pulledBy.map((p) => p.by), entry!.removals[0].flaggedBy]) {
      expect(name.length).toBeGreaterThan(0);
      expect(name).not.toMatch(/^guest:|^[0-9a-f]{8}-[0-9a-f]{4}-/);
    }
  }, 120_000);
});
