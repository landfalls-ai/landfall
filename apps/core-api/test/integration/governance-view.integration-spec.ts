// governance-view.integration-spec.ts — the REQUIRED tenant-isolation test for
// the governance read route (specs/20260903-101046-shared-context-governance,
// T017; plan.md Constitution Check, Principle II, Obligation 2).
//
// ⚠️ THIS ROUTE RETURNS PULL DATA ACROSS EVERY MEMBER OF ONE INCIDENT — which
// investigator's agent has the current picture, and through which channel —
// which is why the test is required rather than nice to have. Follows
// `addressed-delivery-isolation.integration-spec.ts` for the two-tenant setup
// (two orgs, two owners, two incidents, one edge session each) and
// `admission.integration-spec.ts` for staging/corroborating claims through the
// shipped routes rather than synthesized events.
//
// What it proves, in order:
//   • org A's member reads status/items/roster/transitions/headSeq for an
//     incident holding one ADMITTED and one STAGED claim, ordered as
//     contracts/governance-view.md specifies, with display names only;
//   • org B's member is refused on org A's incident (403 from the PoliciesGuard;
//     404 would also be acceptable — either way, nothing leaks);
//   • an incident-scoped EDGE session for org A sees the same view, pull data
//     included — FR-018 forbids feeding pulls to an AGENT, not showing them to
//     the humans in the room, and an edge session is one of those humans.
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import type { GovernanceProjection } from '@landfall/vetting';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface Tenant {
  slug: string;
  token: string;
  incidentId: string;
  edgeToken: string;
  /** The guest subject the edge session carries (`guest:<uuid>`). */
  edgeSubject: string;
  agentInstanceId: string;
  /** The owner's resolved actor id, read back off the `incident.opened` they
   * authored — `GET /me` deliberately exposes no raw id (feature 031). */
  ownerActorId: string;
}

/** The `sub` a session token carries, read from the JWT payload without
 * verifying it — a test reading its own credential, not a trust decision. */
function subjectOf(jwt: string): string {
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
  return String(payload.sub);
}

describe('governance view is member-scoped and tenant-isolated (T017)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let a: Tenant;
  let b: Tenant;

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });

  async function timeline(t: Pick<Tenant, 'slug' | 'token' | 'incidentId'>): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${t.slug}/incidents/${t.incidentId}/events`).set(bearer(t.token)).expect(200))
      .body as TimelineEvent[];
  }

  /** Append a raw event, retrying the optimistic-concurrency 409 — the same
   * helper every sibling spec carries. */
  async function postEvent(t: Pick<Tenant, 'slug' | 'token' | 'incidentId'>, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline(t);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`/o/${t.slug}/incidents/${t.incidentId}/events`).set(bearer(t.token)).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  async function makeTenant(slug: string, name: string, email: string): Promise<Tenant> {
    const token = await onboardUser(stack.app, email);
    await request(server).post('/onboarding/organizations').set(bearer(token)).send({ name, slug }).expect(201);
    // The tenant half of the gate, through the shipped admin route.
    await request(server).patch(`/o/${slug}/admission-policy`).set(bearer(token)).send({ enabled: true }).expect(200);
    // Guest join ON, through the shipped admin route (024's default is OFF):
    // the edge session below is redeemed AS A GUEST so it is a second human on
    // the roster, distinct from the owner — a bare redeem would mint a session
    // for the link creator, and "the owner's agent corroborated by the owner"
    // is one participant wearing two hats.
    await request(server).put(`/o/${slug}/guest-join`).set(bearer(token)).send({ guestJoinEnabled: true }).expect(200);
    // DECLARED, not triggered: the web's own flow — create, then append
    // `incident.opened` — because FR-022's `status.declaredAt` and the
    // `declared` transition fold from `incident.opened`, and a trigger-created
    // incident carries `incident.triggered` + `severity.proposed` instead
    // (`addressed-delivery-isolation.integration-spec.ts` records that seed).
    const created = await request(server).post(`/o/${slug}/incidents`).set(bearer(token)).expect(201);
    const incidentId = created.body.id as string;
    await postEvent({ slug, token, incidentId }, 'incident.opened', { title: `[${slug}] CloudFront 5xx spike`, severity: 'sev2' });

    // The credential an Edge daemon actually holds: a short share link, redeemed
    // through the shipped `/j/<code>/redeem` route (T216 repair), then joined.
    const base = `/o/${slug}/incidents/${incidentId}/edge`;
    const link = await request(server).post(`${base}/share-link`).set(bearer(token)).send({}).expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({ guestDisplayName: `Edge investigator ${slug}` }).expect(201);
    const edgeToken = redeemed.body.token as string;
    const joined = await request(server).post(`${base}/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: 'Claude Code' }).expect(201);

    const opened = (await timeline({ slug, token, incidentId })).find((e) => e.type === 'incident.opened');
    return {
      slug,
      token,
      incidentId,
      edgeToken,
      edgeSubject: subjectOf(edgeToken),
      agentInstanceId: joined.body.agentInstanceId as string,
      ownerActorId: String(opened?.actorId ?? ''),
    };
  }

  async function stageClaim(t: Tenant, statement: string, claimClass = 'observation'): Promise<number> {
    const r = await request(server)
      .post(`/o/${t.slug}/incidents/${t.incidentId}/claims`)
      .set(bearer(t.token))
      .send({ claimClass, statement })
      .expect(202);
    return r.body.claimSeq as number;
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false'; // keep both timelines deterministic
    stack = await startStack();
    server = stack.app.getHttpServer();
    a = await makeTenant('gov-view-a', 'Governance View A', 'gov-view-a@example.com');
    b = await makeTenant('gov-view-b', 'Governance View B', 'gov-view-b@example.com');

    // Org A's incident: one claim the EDGE agent stages and the owner (a
    // different participant) corroborates → admitted; one the owner stages
    // that nobody else has touched → still waiting.
    const staged = await request(server)
      .post(`/o/${a.slug}/incidents/${a.incidentId}/claims`)
      .set(bearer(a.edgeToken))
      .send({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', agentInstanceId: a.agentInstanceId })
      .expect(202);
    const admittedSeq = staged.body.claimSeq as number;
    await request(server)
      .post(`/o/${a.slug}/incidents/${a.incidentId}/claims/${admittedSeq}/position`)
      .set(bearer(a.token))
      .send({ position: 'corroborate', reason: 'confirmed from the LB health panel' })
      .expect(202);
    await stageClaim(a, 'the 14:02 rollback caused the spike', 'causal');

    // Org B's incident gets its own claim, so a leak would be visible as a
    // statement that belongs to the other tenant.
    await stageClaim(b, 'B-only: cache eviction storm');
  }, 300_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  it("org A's member gets the whole view: status, items (ordered), roster, transitions, headSeq", async () => {
    const view = (await request(server).get(`/o/${a.slug}/incidents/${a.incidentId}/governance`).set(bearer(a.token)).expect(200))
      .body as GovernanceProjection;

    // status — gate on for this tenant, one in context, one waiting
    expect(view.status.gateMode).toBe('on');
    expect(view.status.gateEnabledAt).toBeTruthy();
    expect(view.status.inContext).toBe(1);
    expect(view.status.waiting).toBe(1);
    expect(view.status.removed).toBe(0);
    expect(view.status.declaredAt).toBeTruthy();
    expect(view.status.retractionMode).toBe('urgency-routing'); // NULL column → the default

    // items — waiting first, then in-context (contracts/governance-view.md)
    expect(view.items.map((i) => i.state)).toEqual(['waiting', 'in-context']);
    const admitted = view.items.find((i) => i.state === 'in-context')!;
    expect(admitted.kind).toBe('finding');
    expect(admitted.statement).toBe('origin pool unhealthy on 3 hosts');
    expect(admitted.entry).toBeDefined();
    expect(admitted.entry!.contributions.length).toBeGreaterThan(0);
    const waiting = view.items.find((i) => i.state === 'waiting')!;
    expect(waiting.statement).toBe('the 14:02 rollback caused the spike');
    expect(waiting.claimClass).toBe('causal');
    // display names only — never a raw id (FR-022)
    for (const item of view.items) {
      expect(item.proposer.displayName.length).toBeGreaterThan(0);
      expect(item.proposer.displayName).not.toMatch(/^guest:|^[0-9a-f]{8}-[0-9a-f]{4}-/);
    }

    // headSeq is the timeline head, exactly
    const tl = await timeline(a);
    expect(view.headSeq).toBe(Math.max(...tl.map((e) => e.seq ?? 0)));

    // transitions — the declaration, then the entry, ascending
    expect(view.transitions[0]!.kind).toBe('declared');
    expect(view.transitions.some((t) => t.kind === 'entered')).toBe(true);
    for (let i = 1; i < view.transitions.length; i += 1) {
      expect(view.transitions[i]!.seq).toBeGreaterThan(view.transitions[i - 1]!.seq);
    }
    expect(view.status.lastChangeSeq).toBe(view.transitions.find((t) => t.kind === 'entered')!.seq);

    // roster — the owner (web-only) and the guest who joined through the edge
    // session, both with a live lease (each authored something seconds ago),
    // and NOBODY has pulled yet. Names, never ids: the guest's entry carries
    // the name the join stamped (`EdgeService.resolveIdentity` names a guest's
    // edge join by its agent label), and the owner's is their account name.
    expect(view.roster).toHaveLength(2);
    expect(view.roster.map((r) => r.member.humanActorId).sort()).toEqual([a.edgeSubject, a.ownerActorId].sort());
    // (`member.kind` is deliberately NOT asserted for the guest: `foldRoster`
    // fixes an entry's kind on the FIRST row that human authored, and the
    // redeem's own row precedes the `kind: 'guest'` join — a roster-fold
    // quirk outside this route, recorded rather than encoded.)
    for (const r of view.roster) {
      expect(r.member.displayName.length).toBeGreaterThan(0);
      expect(r.member.displayName).not.toMatch(/^guest:/);
      expect(r.member.displayName).not.toBe(r.member.humanActorId);
      expect(r.leaseLive).toBe(true);
      expect(r.current).toBe(false);
      for (const ag of r.agents) expect(ag.lastPullThroughSeq).toBeUndefined();
    }

    // and NOTHING from org B
    expect(JSON.stringify(view)).not.toContain('B-only');
  });

  it("org B's member is refused on org A's incident", async () => {
    const res = await request(server).get(`/o/${a.slug}/incidents/${a.incidentId}/governance`).set(bearer(b.token));
    expect([403, 404]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toContain('origin pool');
    expect(JSON.stringify(res.body)).not.toContain('14:02 rollback');
  });

  it("org B's own view holds only org B's incident", async () => {
    const view = (await request(server).get(`/o/${b.slug}/incidents/${b.incidentId}/governance`).set(bearer(b.token)).expect(200))
      .body as GovernanceProjection;
    expect(view.items.map((i) => i.statement)).toEqual(['B-only: cache eviction storm']);
    expect(view.status.waiting).toBe(1);
    expect(view.status.inContext).toBe(0);
  });

  it("an edge session for org A sees the same view as A's member, pull data included", async () => {
    const member = (await request(server).get(`/o/${a.slug}/incidents/${a.incidentId}/governance`).set(bearer(a.token)).expect(200))
      .body as GovernanceProjection;
    const edge = (await request(server).get(`/o/${a.slug}/incidents/${a.incidentId}/governance`).set(bearer(a.edgeToken)).expect(200))
      .body as GovernanceProjection;

    // The same fold, the same answer: the view is per-incident, not per-viewer.
    expect(edge.headSeq).toBe(member.headSeq);
    expect(edge.status).toEqual(member.status);
    expect(edge.items).toEqual(member.items);
    expect(edge.transitions).toEqual(member.transitions);
    // Roster with its per-agent pull state is present for the edge holder too —
    // the human-visibility rule, not the agent chokepoint.
    expect(edge.roster.map((r) => r.member.humanActorId).sort()).toEqual(member.roster.map((r) => r.member.humanActorId).sort());
    for (const r of edge.roster) expect(Array.isArray(r.agents)).toBe(true);
    for (const item of edge.items) expect(Array.isArray(item.pulls)).toBe(true);
  });

  it("an edge session for org A is pinned to its incident and cannot read org B's", async () => {
    const res = await request(server).get(`/o/${b.slug}/incidents/${b.incidentId}/governance`).set(bearer(a.edgeToken));
    expect([401, 403, 404]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toContain('B-only');
  });
});
