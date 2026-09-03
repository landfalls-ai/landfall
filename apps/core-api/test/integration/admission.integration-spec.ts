// admission.integration-spec.ts — feature 034 GATE (Testcontainers: real
// Postgres + NATS). This is the SC-001 test: it boots the whole app and proves
// that a claim which has not earned admission reaches NEITHER the room feed NOR
// another participant's agent context, that a claim which HAS earned it reaches
// both, and that all of it composes with feature 029's quarantine unchanged.
//
// What it covers, in order:
//   • stage → the claim is absent from the feed projection, present in the
//     staging area, and carries an actionable shortfall (US1, FR-023)
//   • the per-viewer context assembly for THREE viewer classes (US2, FR-015)
//   • an AGENT-ONLY corroboration chain never admits (invariant 1 / SC-005)
//   • a human corroboration + a platform verification admits, with a recorded
//     evidence level and named contributions reconstructable from the timeline
//     ALONE (US1, SC-008)
//   • an ADMITTED claim can still be quarantined through 029's unchanged path
//     and then stays out regardless of admission state (FR-019)
//   • a floor-violating tenant policy → 422, an unchanged effective decision
//     (US4 / SC-011), and a non-admin is denied
//   • close-out puts every non-admitted claim in the segregated appendix (US5)
import request from 'supertest';
import { admittedOnly, excludeQuarantined, type SeqRow, type ViewerRef } from '../../src/vetting/context-filter';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

describe('context-confidence fabric — the admission gate (feature 034)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  let outsiderToken: string;
  /** The owner's resolved actor id. `GET /me` deliberately does NOT expose a raw
   * id (feature 031's identity guardrail), so it is read back off an event the
   * owner actually authored — which is also the value the ownership rule uses. */
  let ownerActorId = '';
  const slug = 'admission-org';

  beforeAll(async () => {
    // The PRODUCT-level switch. The tenant flag is turned on through the admin
    // endpoint below, so this suite also exercises the conjunction of the two.
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false'; // keep the timeline deterministic
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'admission-owner@example.com');
    outsiderToken = await onboardUser(stack.app, 'admission-outsider@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Admission Org', slug }).expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
  const outsider = (): { Authorization: string } => ({ Authorization: `Bearer ${outsiderToken}` });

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
  async function claims(id: string) {
    return (await request(server).get(`/o/${slug}/incidents/${id}/claims`).set(auth()).expect(200)).body;
  }
  async function explanation(id: string, seq: number) {
    return (await request(server).get(`/o/${slug}/incidents/${id}/claims/${seq}/explanation`).set(auth()).expect(200)).body;
  }
  async function stageClaim(id: string, body: Record<string, unknown>): Promise<number> {
    const r = await request(server).post(`/o/${slug}/incidents/${id}/claims`).set(auth()).send(body).expect(202);
    return r.body.claimSeq as number;
  }
  /** Append a raw event (used to inject an AGENT-authored corroboration, which
   * has no HTTP surface — an agent corroborates through the edge bridge). */
  async function postEvent(id: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const tl = await timeline(id);
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`/o/${slug}/incidents/${id}/events`).set(auth()).send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      if (res.status !== 409) throw new Error(`postEvent(${type}): got ${res.status} — ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting`);
  }
  /** Assemble the context EXACTLY as both agent boundaries do. */
  function assemble(tl: TimelineEvent[], viewer: ViewerRef): SeqRow[] {
    return admittedOnly(excludeQuarantined(tl as unknown as SeqRow[]), viewer, { gateEnabled: true, now: new Date().toISOString() });
  }

  it('enables the gate for this tenant (admin-gated, audited)', async () => {
    const r = await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
    expect(r.body.enabled).toBe(true);
    expect(r.body.enabledAt).toBeTruthy();
    expect(r.body.productEnabled).toBe(true);
  });

  it('SC-001: a staged claim reaches the feed and other agents’ context 0% of the time', async () => {
    const id = await openIncident();
    const seq = await stageClaim(id, { claimClass: 'causal', statement: 'the origin rollback at 14:02 caused the 5xx spike' });

    // (1) it exists, and it is STAGED with an actionable shortfall.
    const view = await claims(id);
    const claim = view.claims.find((c: { seq: number }) => c.seq === seq);
    ownerActorId = String(claim.author.humanActorId ?? '');
    expect(ownerActorId).toBeTruthy();
    expect(claim.state).toBe('staged');
    expect(view.admittedSeqs).not.toContain(seq);
    expect(view.pendingStagedCount).toBe(1);
    expect(claim.outcome.shortfall.text.length).toBeGreaterThan(10);
    expect(Object.keys(claim.outcome.shortfall.missing).length).toBeGreaterThan(0);

    // (2) THREE viewer classes, the real composition used at both boundaries.
    const tl = await timeline(id);
    const othersAgent: ViewerRef = { humanActorId: 'u-someone-else', agentInstanceId: 'edge-other', kind: 'agent' };
    const sharedInvestigator: ViewerRef = { agentInstanceId: 'diagnosis-agent', kind: 'agent' };
    const ownAgent: ViewerRef = { humanActorId: ownerActorId, agentInstanceId: 'edge-own', kind: 'agent' };

    expect(assemble(tl, othersAgent).some((e) => e.seq === seq)).toBe(false); // absent
    expect(assemble(tl, sharedInvestigator).some((e) => e.seq === seq)).toBe(false); // absent
    const own = assemble(tl, ownAgent).find((e) => e.seq === seq) as (SeqRow & { staged?: true }) | undefined;
    expect(own).toBeDefined(); // present…
    expect(own!.staged).toBe(true); // …and tagged
  });

  it('FR-004 (Main-Context Governance): a stated confidence rides the staged claim, is served with it, and changes no admission decision', async () => {
    const id = await openIncident();
    const seq = await stageClaim(id, { claimClass: 'causal', statement: 'connection-pool exhaustion on the origin caused the 5xx spike', confidence: 0.7 });
    // The same class of claim, same author, no stated confidence — the control.
    const bare = await stageClaim(id, { claimClass: 'causal', statement: 'a second causal claim with no stated confidence' });
    // Out of range is CLAMPED, never rejected and never stored raw.
    const over = await stageClaim(id, { claimClass: 'causal', statement: 'a third causal claim stated at 170%', confidence: 1.7 });

    // (1) the event carries it — the claim's identity IS its `claim.staged` seq.
    const tl = await timeline(id);
    const stagedPayload = (s: number) => (tl.find((e) => e.seq === s)?.payload ?? {}) as Record<string, unknown>;
    expect(stagedPayload(seq).confidence).toBe(0.7);
    expect(stagedPayload(bare)).not.toHaveProperty('confidence');
    expect(stagedPayload(over).confidence).toBe(1);

    // (2) the served claim shows it as `statedConfidence` — a value NEXT TO the
    // derived evidence level, never merged with it.
    const view = await claims(id);
    const byseq = (s: number) => view.claims.find((c: { seq: number }) => c.seq === s);
    expect(byseq(seq).statedConfidence).toBe(0.7);
    expect(byseq(bare)).not.toHaveProperty('statedConfidence');
    expect(byseq(over).statedConfidence).toBe(1);

    // (3) admission is UNCHANGED by it: identical state, identical outcome, identical bar.
    expect(byseq(seq).state).toBe('staged');
    expect(view.admittedSeqs).not.toContain(seq);
    expect(byseq(seq).outcome.admit).toBe(byseq(bare).outcome.admit);
    expect(byseq(seq).outcome.level).toBe(byseq(bare).outcome.level);
    expect(byseq(seq).outcome.requiredBar).toEqual(byseq(bare).outcome.requiredBar);
    expect(Object.keys(byseq(seq).outcome.shortfall.missing)).toEqual(Object.keys(byseq(bare).outcome.shortfall.missing));
    // …and a stated 100% earns nothing either.
    expect(byseq(over).state).toBe('staged');
    expect(byseq(over).outcome.level).toBe(byseq(bare).outcome.level);
  });

  it('invariant 1 / SC-005: an agent-only corroboration chain never admits', async () => {
    const id = await openIncident();
    const seq = await stageClaim(id, { claimClass: 'causal', statement: 'the cache eviction caused the outage' });
    // Two DISTINCT agents corroborate. Under any count, this must not admit.
    await postEvent(id, 'claim.corroborated', {
      claimSeq: seq, position: 'corroborate', humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent', at: new Date().toISOString(),
    });
    await postEvent(id, 'claim.corroborated', {
      claimSeq: seq, position: 'corroborate', humanActorId: '', agentInstanceId: 'edge-a2', displayName: 'Codex', kind: 'agent', at: new Date().toISOString(),
    });

    const view = await claims(id);
    expect(view.admittedSeqs).not.toContain(seq);
    const tl = await timeline(id);
    expect(assemble(tl, { agentInstanceId: 'diagnosis-agent', kind: 'agent' }).some((e) => e.seq === seq)).toBe(false);
  });

  it('US1: a human corroboration admits, and the decision is reconstructable from the timeline alone (SC-008)', async () => {
    const id = await openIncident();
    // Authored by an AGENT so the human requirement must be met by corroboration.
    const seq = await postEvent(id, 'claim.staged', {
      claimClass: 'correlation',
      statement: 'the 5xx spike tracks the origin rollback',
      provenance: [],
      contradicts: [],
      humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent',
      at: new Date().toISOString(),
    });
    expect((await claims(id)).admittedSeqs).not.toContain(seq);

    // The owner (a member) corroborates through the real HTTP surface.
    await request(server).post(`/o/${slug}/incidents/${id}/claims/${seq}/position`).set(auth()).send({ position: 'corroborate', reason: 'matches the deploy log' }).expect(202);

    const view = await claims(id);
    expect(view.admittedSeqs).toContain(seq);

    // The admission is itself an EVENT — not a side effect.
    const tl = await timeline(id);
    const admittedEvt = tl.find((e) => e.type === 'claim.admitted' && (e.payload as Record<string, unknown>)?.claimSeq === seq);
    expect(admittedEvt).toBeDefined();

    // …and it is EXPLAINABLE: a named corroborator, an evidence level, a bar.
    const exp = await explanation(id, seq);
    expect(exp.outcome.admit).toBe(true);
    expect(exp.outcome.level).toBe('corroborated');
    expect(exp.outcome.requiredBar.requireHumanInChain).toBe(true);
    const named = exp.outcome.contributions.filter((c: { signal: string; weight: number }) => c.signal === 'corroboration' && c.weight > 0);
    expect(named.length).toBeGreaterThan(0);
    expect(named[0].actor.displayName).toBeTruthy();
    // FR-024 / SC-012 — no raw id in anything RENDERED to a human. (The actor
    // object still carries `humanActorId` on the wire, exactly as feature 029's
    // shipped `ContextItemVetting.poster` does: the web needs it to key its
    // per-participant filter. The invariant is about what is displayed, and every
    // human-readable string here resolves to a name.)
    expect(ownerActorId).toBeTruthy();
    const rendered = JSON.stringify({
      why: exp.outcome.contributions.map((c: { why: string }) => c.why),
      shortfall: exp.outcome.shortfall,
    });
    expect(rendered).not.toContain(ownerActorId);
    expect(rendered).toContain(named[0].actor.displayName);

    // …and it now reaches EVERY viewer class.
    for (const viewer of [{ agentInstanceId: 'diagnosis-agent', kind: 'agent' as const }, { humanActorId: 'u-other', agentInstanceId: 'edge-other', kind: 'agent' as const }]) {
      expect(assemble(tl, viewer).some((e) => e.seq === seq)).toBe(true);
    }
  });

  it('FR-019: 029’s quarantine still works on an ADMITTED claim, and beats admission', async () => {
    const id = await openIncident();
    const seq = await postEvent(id, 'claim.staged', {
      claimClass: 'correlation', statement: 'stale claim from a different incident', provenance: [], contradicts: [],
      humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent', at: new Date().toISOString(),
    });
    await request(server).post(`/o/${slug}/incidents/${id}/claims/${seq}/position`).set(auth()).send({ position: 'corroborate' }).expect(202);
    expect((await claims(id)).admittedSeqs).toContain(seq);

    // Now quarantine it through feature 029's UNCHANGED path.
    await postEvent(id, 'context.flagged', { targetSeq: seq, targetKind: 'finding', reason: 'wrong incident', humanActorId: 'u-a', displayName: 'A', kind: 'member', at: new Date().toISOString() });
    await postEvent(id, 'context.voted', { targetSeq: seq, stance: 'concur', humanActorId: 'u-a', displayName: 'A', kind: 'member', at: new Date().toISOString() });
    await postEvent(id, 'context.voted', { targetSeq: seq, stance: 'concur', humanActorId: 'u-b', displayName: 'B', kind: 'member', at: new Date().toISOString() });

    const tl = await timeline(id);
    // Still ADMITTED as far as 034 is concerned…
    expect((await claims(id)).admittedSeqs).toContain(seq);
    // …but the composed filter excludes it for every viewer, which is the point.
    for (const viewer of [{ agentInstanceId: 'diagnosis-agent', kind: 'agent' as const }, { humanActorId: ownerActorId, agentInstanceId: 'edge-own', kind: 'agent' as const }]) {
      expect(assemble(tl, viewer).some((e) => e.seq === seq)).toBe(false);
    }
  });

  it('US4 / SC-011: a floor-violating tenant policy is rejected with 422 and changes no decision', async () => {
    const id = await openIncident();
    const seq = await stageClaim(id, { claimClass: 'causal', statement: 'a causal claim needing two corroborators' });
    const before = (await claims(id)).admittedSeqs;

    const res = await request(server)
      .patch(`/o/${slug}/admission-policy`)
      .set(auth())
      .send({ kinds: { incident: { bars: { causal: { corroborators: 0, requireHumanInChain: false, requireMemberCorroborator: false } } } } })
      .expect(422);
    expect(String(JSON.stringify(res.body))).toContain('requireHumanInChain');

    // The effective decision is UNCHANGED — nothing was persisted.
    expect((await claims(id)).admittedSeqs).toEqual(before);
    expect((await claims(id)).claims.find((c: { seq: number }) => c.seq === seq).state).toBe('staged');
  });

  it('US4: a VALID (tightening) override changes subsequent decisions', async () => {
    // Raise `correlation` to 2 corroborators for this tenant…
    await request(server)
      .patch(`/o/${slug}/admission-policy`)
      .set(auth())
      .send({ kinds: { incident: { bars: { correlation: { corroborators: 2 } } } } })
      .expect(200);

    const id = await openIncident();
    const seq = await postEvent(id, 'claim.staged', {
      claimClass: 'correlation', statement: 'a correlation that used to need only one corroborator', provenance: [], contradicts: [],
      humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent', at: new Date().toISOString(),
    });
    await request(server).post(`/o/${slug}/incidents/${id}/claims/${seq}/position`).set(auth()).send({ position: 'corroborate' }).expect(202);
    // One member corroboration would have admitted it under the shipped default.
    expect((await claims(id)).admittedSeqs).not.toContain(seq);

    // …then put it back so later assertions use the shipped defaults.
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ kinds: {} }).expect(200);
  });

  it('US4: a NON-ADMIN caller is denied the policy surface (default-deny)', async () => {
    const res = await request(server).patch(`/o/${slug}/admission-policy`).set(outsider()).send({ enabled: false });
    expect([401, 403, 404]).toContain(res.status);
    // and it stays enabled
    expect((await request(server).get(`/o/${slug}/admission-policy`).set(auth()).expect(200)).body.enabled).toBe(true);
  });

  it('FR-021: only the AUTHOR may withdraw a claim', async () => {
    const id = await openIncident();
    const seq = await postEvent(id, 'claim.staged', {
      claimClass: 'causal', statement: 'someone else’s claim', provenance: [], contradicts: [],
      humanActorId: 'u-not-the-owner', displayName: 'Someone Else', kind: 'member', at: new Date().toISOString(),
    });
    await request(server).post(`/o/${slug}/incidents/${id}/claims/${seq}/withdraw`).set(auth()).expect(403);
  });

  it('US5 / SC-009: close-out puts every non-admitted claim in the SEGREGATED appendix', async () => {
    const id = await openIncident();
    const admitted = await postEvent(id, 'claim.staged', {
      claimClass: 'correlation', statement: 'admitted claim', provenance: [], contradicts: [],
      humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent', at: new Date().toISOString(),
    });
    await request(server).post(`/o/${slug}/incidents/${id}/claims/${admitted}/position`).set(auth()).send({ position: 'corroborate' }).expect(202);
    const staged = await stageClaim(id, { claimClass: 'causal', statement: 'a claim that never made it' });
    const withdrawn = await stageClaim(id, { claimClass: 'directive', statement: 'SENSITIVE retracted directive' });
    await request(server).post(`/o/${slug}/incidents/${id}/claims/${withdrawn}/withdraw`).set(auth()).expect(202);

    await postEvent(id, 'status.changed', { status: 'resolved' });

    const post = (await request(server).get(`/o/${slug}/incidents/${id}/postmortem`).set(auth()).expect(200)).body;
    expect(post.consideredNotAdmitted).toBeDefined();
    expect(post.consideredNotAdmitted.entries.map((e: { claimSeq: number }) => e.claimSeq)).toContain(staged);
    expect(post.consideredNotAdmitted.entries.map((e: { claimSeq: number }) => e.claimSeq)).not.toContain(admitted);
    // withdrawn → a COUNT only, never content (FR-034)
    expect(post.consideredNotAdmitted.withdrawnCount).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(post)).not.toContain('SENSITIVE');
  });
});
