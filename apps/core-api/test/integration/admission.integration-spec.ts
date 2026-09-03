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

  /** The `enabledAt` the organization was CREATED with — the grandfathering
   * cutoff every later assertion about "before the gate" is measured against. */
  let seededEnabledAt = '';

  it('FR-027: a freshly created organization starts ENFORCING — mode on, enabled, with an enabledAt stamp', async () => {
    // Nothing has touched the policy yet: this is the row org creation wrote.
    // (`startStack` materialises the schema with `prisma db push`, so migration
    // 0053's backfill never runs here — the seed and the NULL fallback below are
    // the two paths that make a live tenant enforcing, and both are exercised.)
    const r = await request(server).get(`/o/${slug}/admission-policy`).set(auth()).expect(200);
    expect(r.body.mode).toBe('on');
    expect(r.body.enabled).toBe(true);
    expect(typeof r.body.enabledAt).toBe('string');
    expect(Number.isNaN(Date.parse(r.body.enabledAt))).toBe(false);
    expect(r.body.productEnabled).toBe(true);
    seededEnabledAt = r.body.enabledAt as string;
  });

  it('FR-027: a NULL admission_policy row (never configured) resolves to ENFORCING, never to off', async () => {
    // The safety net for a row that arrives NULL by any route the seed and the
    // migration did not cover (`resolveGateMode(null)`), checked through the
    // real HTTP surface on a second org so the main org's `enabledAt` is kept.
    const nullSlug = 'admission-null-org';
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Admission Null Org', slug: nullSlug }).expect(201);
    // Raw SQL: a Prisma `Json?` write of `null` is rejected (it wants `DbNull`),
    // and the point is a genuine SQL NULL, the state a never-configured row has.
    await stack.prisma.$executeRaw`UPDATE organizations SET admission_policy = NULL WHERE slug = ${nullSlug}`;
    const r = await request(server).get(`/o/${nullSlug}/admission-policy`).set(auth()).expect(200);
    expect(r.body.mode).toBe('on');
    expect(r.body.enabled).toBe(true);
    expect(r.body.enabledAt).toBeUndefined(); // nothing to grandfather against — honest, not invented
  });

  it('an explicit PATCH enabled:true on an already-enforcing tenant is idempotent and preserves the seeded enabledAt (admin-gated, audited)', async () => {
    // Before FR-027 this was the test that switched the gate ON. It is kept so
    // the suite still exercises the conjunction of the product switch and the
    // tenant flag through the admin endpoint — and so a re-enable can never
    // move the grandfathering cutoff.
    const r = await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
    expect(r.body.enabled).toBe(true);
    expect(r.body.mode).toBe('on');
    expect(r.body.enabledAt).toBe(seededEnabledAt);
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

  it('FR-028: a claim staged BEFORE the gate was enabled is grandfathered into the main context; one staged after it waits', async () => {
    const enabledAt = (await request(server).get(`/o/${slug}/admission-policy`).set(auth()).expect(200)).body.enabledAt as string;
    expect(enabledAt).toBe(seededEnabledAt);
    const id = await openIncident();

    // The fold reads a claim's staging time from the payload's `at` before the
    // row's `occurredAt` (`libs/vetting/src/claims.ts`), so a pre-gate claim is
    // seeded by appending `claim.staged` with an `at` an hour before `enabledAt`.
    // Both claims are CAUSAL with no corroboration (two corroborators required),
    // a shape that can never clear the bar on its own — so if the old one is
    // admitted, grandfathering is the only thing that could have done it.
    const beforeGate = new Date(Date.parse(enabledAt) - 60 * 60 * 1000).toISOString();
    const old = await postEvent(id, 'claim.staged', {
      claimClass: 'causal', statement: 'a causal claim that predates the gate', provenance: [], contradicts: [],
      humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent', at: beforeGate,
    });
    // The post-gate claim goes through the real staging surface: that is a
    // WRITE, and admission writes are what materialise the projection's derived
    // transitions as events (`AdmissionService.reconcile`) — a read never does.
    const fresh = await stageClaim(id, { claimClass: 'causal', statement: 'a causal claim staged after the gate' });

    // (b) the pre-gate claim is ADMITTED, with `grandfathered` as the trigger…
    const view = await claims(id);
    const byseq = (s: number) => view.claims.find((c: { seq: number }) => c.seq === s);
    expect(view.admittedSeqs).toContain(old);
    expect(byseq(old).state).toBe('admitted');
    expect(byseq(old).outcome.trigger).toBe('grandfathered');
    // …materialised (by the write above) as an EVENT carrying the same trigger,
    // so the decision is reconstructable from the timeline alone…
    const tl = await timeline(id);
    const admittedEvt = tl.find((e) => e.type === 'claim.admitted' && (e.payload as Record<string, unknown>)?.claimSeq === old);
    expect(admittedEvt).toBeDefined();
    expect((admittedEvt!.payload as Record<string, unknown>).trigger).toBe('grandfathered');
    // …and its history SAYS SO in words (FR-028: "entered while the gate was off").
    const exp = await explanation(id, old);
    expect(exp.outcome.admit).toBe(true);
    const gf = exp.outcome.contributions.find((c: { signal: string }) => c.signal === 'grandfathered');
    expect(gf).toBeDefined();
    expect(gf.why).toContain('predates the admission gate');

    // The governance view agrees: in-context, with `entry.reason 'grandfathered'`.
    const gov = (await request(server).get(`/o/${slug}/incidents/${id}/governance`).set(auth()).expect(200)).body;
    type Item = { kind: string; ref: { seq?: number }; state: string; entry?: { reason: string } };
    const item = (gov.items as Item[]).find((i) => i.kind === 'finding' && i.ref.seq === old);
    expect(item).toBeDefined();
    expect(item!.state).toBe('in-context');
    expect(item!.entry?.reason).toBe('grandfathered');

    // (c) the claim staged AFTER `enabledAt` stays STAGED until corroborated.
    expect(view.admittedSeqs).not.toContain(fresh);
    expect(byseq(fresh).state).toBe('staged');
    expect(byseq(fresh).outcome.admit).toBe(false);
    const waiting = (gov.items as Item[]).find((i) => i.kind === 'finding' && i.ref.seq === fresh);
    expect(waiting).toBeDefined();
    expect(waiting!.state).toBe('waiting');
    expect(waiting!.entry).toBeUndefined();
    // …and the agent boundary composes the same way, given the cutoff the real
    // boundaries pass (`gateEnabledAt`): the old claim reaches a shared
    // investigator, the fresh one does not.
    const shared: ViewerRef = { agentInstanceId: 'other-agent', kind: 'agent' };
    const rows = admittedOnly(excludeQuarantined(tl as unknown as SeqRow[]), shared, { gateEnabled: true, gateEnabledAt: enabledAt, now: new Date().toISOString() });
    expect(rows.some((e) => e.seq === old)).toBe(true);
    expect(rows.some((e) => e.seq === fresh)).toBe(false);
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
