// org-memory.integration-spec.ts — feature 054 GATE (Testcontainers: real
// Postgres + NATS). Boots the whole app so the OutboxRelayWorker relays
// incident events to NATS and OrgMemoryExtractionService/OrgMemoryDowngradeService
// consume them, then drives the extraction/downgrade/admin/read loop end to end.
//
// What it covers, in order (tasks.md T018/T022/T024/T031/T036/T040):
//   US1 — an established claim produces an attributed, created entry; a
//     working-theory claim never becomes established; a quarantined claim
//     never appears under any label; a second incident updating the same
//     subject revises in place; an incident with nothing corroborated writes
//     nothing; redelivery is idempotent; cross-tenant isolation holds.
//   US2 — OrgMemoryReadService.findRelevant (the diagnosis port's backing
//     call) returns a cited result for a relevant topic and an honest empty
//     result for an unrelated one. Exercised directly via the DI container
//     (the same `stack.app.get(...)` pattern already used throughout this
//     suite, e.g. edge-provisional's `ProvisionalSweepService`) rather than
//     through the full ESM Strands diagnosis engine — a deliberate scoping
//     choice: this is the real, DB-backed method the port calls, without the
//     unrelated cost/flakiness of running an actual model-driven agent turn.
//   US5 — a conflicting established claim on the same subject flags the entry
//     `conflicted`, never auto-resolved.
//   US6 — admin view/correct/delete; a non-admin is refused; correcting a
//     conflicted entry resolves it; a deleted entry disappears from reads; a
//     post-close quarantine vote downgrades (never deletes) the entry.
//   US7 — the Edge-Bridge-reachable, member-gated incident-history and
//     org-wide-summary routes.
//
// specs/20261002-second-brain-learning-cycle. Memory is written again at
// close, with no accept step, by the learning pass. This suite cannot load the
// ESM engine under Jest, so the pass always takes its deterministic path here:
// one lesson per admitted finding, word for word. Three expectations changed
// with the merge rules: a later incident that says the same thing about the
// same subject CORROBORATES the lesson (its text is not rewritten); a later
// incident that says something else leaves both lessons active (nothing is
// ever moved to `conflicted` by learning); and the legacy `conflicted` status
// the admin correction resolves is produced through the store directly.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';
import type { TimelineEvent } from '@landfall/contracts';
import { OrgMemoryReadService } from '../../src/org-memory/org-memory-read.service';
import { OrgMemoryRepository } from '../../src/org-memory/org-memory.repository';
import { OrgMemoryBackfillService } from '../../src/org-memory/org-memory-backfill.service';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('Org Memory (feature 054)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let ownerToken: string;
  let viewerToken: string;
  let tenantId: string;
  const slug = 'org-memory-org';

  let otherOwnerToken: string;
  const otherSlug = 'org-memory-other-org';

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'org-memory-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Org Memory Org', slug })
      .expect(201);

    const viewerEmail = 'org-memory-viewer@example.com';
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'viewer' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, viewerEmail);
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    viewerToken = accept.body.accessToken as string;

    const org = await stack.prisma.organization.findUnique({ where: { slug } });
    tenantId = org!.id;

    otherOwnerToken = await onboardUser(stack.app, 'org-memory-other-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ name: 'Org Memory Other Org', slug: otherSlug })
      .expect(201);

    // The PRODUCT-level switch (ADMISSION_GATE_ENABLED, set above) is only half
    // the gate — the other half is each tenant's own admission-policy mode.
    // Since Main-Context Governance FR-027 a new org is seeded ENFORCING, so
    // these PATCHes are idempotent; they are kept so the suite states the gate
    // it needs rather than inheriting it (admission.integration-spec.ts does
    // the same). Without an enforcing gate every staged claim classifies as
    // working-theory regardless of any override, and nothing in this suite
    // could ever become established.
    await request(server).patch(`/o/${slug}/admission-policy`).set('Authorization', `Bearer ${ownerToken}`).send({ enabled: true }).expect(200);
    await request(server)
      .patch(`/o/${otherSlug}/admission-policy`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ enabled: true })
      .expect(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  // ---- helpers --------------------------------------------------------------

  const auth = (token = ownerToken): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  async function openIncident(org = slug, token = ownerToken): Promise<string> {
    const t = await request(server)
      .post(`/o/${org}/triggers`)
      .set(auth(token))
      .send({ title: 'Org memory test incident', entityHint: 'service:test', severity: 'sev3' })
      .expect(201);
    return t.body.incidentId as string;
  }
  async function timeline(id: string, org = slug, token = ownerToken): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${org}/incidents/${id}/events`).set(auth(token)).expect(200)).body as TimelineEvent[];
  }
  async function nextSeq(id: string, org = slug, token = ownerToken): Promise<number> {
    const tl = await timeline(id, org, token);
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  async function postEvent(id: string, type: string, payload: Record<string, unknown>, org = slug, token = ownerToken): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const seq = await nextSeq(id, org, token);
      const res = await request(server)
        .post(`/o/${org}/incidents/${id}/events`)
        .set(auth(token))
        .send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      if (res.status !== 409) throw new Error(`postEvent(${type}): got ${res.status} — ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting`);
  }
  async function stageClaim(id: string, statement: string, org = slug, token = ownerToken): Promise<number> {
    const r = await request(server)
      .post(`/o/${org}/incidents/${id}/claims`)
      .set(auth(token))
      .send({ claimClass: 'causal', statement })
      .expect(202);
    return r.body.claimSeq as number;
  }
  /** Feature 20260904-095747 (D6, FR-018): a memory entry's subject is read
   * from the claim's provenance, never from its wording — so two incidents
   * about the same SERVICE share a subject only when their claims cite a
   * finding naming that service. Posts the finding, then a claim citing it. */
  async function stageClaimAbout(id: string, service: string, statement: string): Promise<number> {
    const finding = await postEvent(id, 'agent.finding', { text: statement, resource: service });
    const r = await request(server)
      .post(`/o/${slug}/incidents/${id}/claims`)
      .set(auth())
      .send({ claimClass: 'causal', statement, provenance: [{ sourceType: 'finding', sourceSeq: finding, quote: statement.slice(0, 40) }] })
      .expect(202);
    return r.body.claimSeq as number;
  }
  async function admitClaim(id: string, seq: number, org = slug, token = ownerToken): Promise<void> {
    await request(server)
      .post(`/o/${org}/incidents/${id}/claims/${seq}/override`)
      .set(auth(token))
      .send({ decision: 'admit', reason: 'test override' })
      .expect(202);
  }
  async function quarantineClaim(id: string, seq: number, org = slug, token = ownerToken): Promise<void> {
    await request(server)
      .post(`/o/${org}/incidents/${id}/vetting/override`)
      .set(auth(token))
      .send({ targetSeq: seq, decision: 'quarantine', reason: 'test quarantine' })
      .expect(202);
  }
  async function closeIncident(id: string, org = slug, token = ownerToken): Promise<void> {
    await postEvent(id, 'status.changed', { status: 'resolved' }, org, token);
  }
  async function adminList(org = slug, token = ownerToken): Promise<Array<Record<string, unknown>>> {
    const r = await request(server).get(`/o/${org}/memory`).set(auth(token)).expect(200);
    return r.body.entries as Array<Record<string, unknown>>;
  }
  async function postChat(id: string, text: string, org = slug, token = ownerToken): Promise<void> {
    await postEvent(id, 'chat.message', { text }, org, token);
  }
  async function waitForTimeline(
    id: string,
    pred: (tl: TimelineEvent[]) => boolean,
    org = slug,
    token = ownerToken,
    ms = 20_000,
  ): Promise<TimelineEvent[]> {
    const t0 = Date.now();
    let tl = await timeline(id, org, token);
    while (Date.now() - t0 < ms && !pred(tl)) {
      await sleep(300);
      tl = await timeline(id, org, token);
    }
    return tl;
  }
  async function waitForEntries(
    pred: (entries: Array<Record<string, unknown>>) => boolean,
    org = slug,
    token = ownerToken,
    ms = 20_000,
  ): Promise<Array<Record<string, unknown>>> {
    const t0 = Date.now();
    let entries = await adminList(org, token);
    while (Date.now() - t0 < ms && !pred(entries)) {
      await sleep(300);
      entries = await adminList(org, token);
    }
    return entries;
  }

  // ---------------------------------------------------------------------------
  // US1 — extraction write path
  // ---------------------------------------------------------------------------

  describe('US1 — memory is written from closed incidents', () => {
    it('an established claim produces an entry attributed to its incident (FR-002/FR-004)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'checkout-api returns 5xx errors under heavy concurrent load');
      await admitClaim(id, seq);
      await closeIncident(id);

      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));
      const entry = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id))!;
      expect(entry).toBeTruthy();
      // One incident makes an assumption, not a belief (review round
      // 2026-10-02, R8): a lesson starts unconfirmed on either path and is
      // established by a second incident.
      expect(entry.confidence).toBe('unconfirmed');
      expect(entry.status).toBe('active');
      expect(String(entry.summary)).toContain('checkout-api');
    }, 60_000);

    it('a working-theory claim (staged, never admitted) is never established (FR-002)', async () => {
      const id = await openIncident();
      await stageClaim(id, 'search-service latency spike is possibly caused by index rebuild');
      await closeIncident(id);

      // Give extraction a moment to run (it has nothing established to write,
      // so there is no positive event to poll for — this is the "give it a
      // chance, then assert the negative" shape).
      await sleep(3_000);
      const entries = await adminList();
      const forThisIncident = entries.filter((x) => (x.sourceIncidentIds as string[]).includes(id));
      for (const e of forThisIncident) expect(e.confidence).not.toBe('established');
    }, 60_000);

    it('quarantined content never appears in memory under any label (FR-003, SC-003)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'payments-gateway outage was caused by a rogue deploy script');
      await admitClaim(id, seq);
      await quarantineClaim(id, seq);
      await closeIncident(id);

      await sleep(3_000);
      const entries = await adminList();
      const serialized = JSON.stringify(entries);
      expect(serialized).not.toContain('rogue deploy script');
    }, 60_000);

    it('an incident with nothing corroborated writes zero entries, with no error (edge case)', async () => {
      const id = await openIncident();
      await closeIncident(id);
      await sleep(3_000);
      const entries = await adminList();
      expect(entries.some((x) => (x.sourceIncidentIds as string[]).includes(id))).toBe(false);
    }, 60_000);

    it('a second incident saying the same about the same subject corroborates the lesson in place: one entry, both incidents, text untouched (20261002 FR-010)', async () => {
      const id1 = await openIncident();
      const seq1 = await stageClaimAbout(id1, 'payments-service', 'payments-service checkout failure caused by connection exhaustion');
      await admitClaim(id1, seq1);
      await closeIncident(id1);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id1)));

      const id2 = await openIncident();
      const seq2 = await stageClaimAbout(
        id2,
        'payments-service',
        'payments-service checkout failure caused by connection exhaustion. Root cause: pool size misconfigured after the last deploy.',
      );
      await admitClaim(id2, seq2);
      await closeIncident(id2);

      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id2)));
      const corroborated = entries.filter((x) => (x.sourceIncidentIds as string[]).includes(id2));
      // No twin beside the first lesson.
      expect(corroborated).toHaveLength(1);
      expect(corroborated[0].sourceIncidentIds).toEqual(expect.arrayContaining([id1, id2]));
      // The belief's own words are the first incident's; the second incident's
      // finding is its evidence, quoted.
      expect(String(corroborated[0].summary)).not.toContain('pool size misconfigured');
      expect(JSON.stringify(corroborated[0].evidence)).toContain('pool size misconfigured');
      expect((corroborated[0].evidence as unknown[]).length).toBe(2);
      expect((corroborated[0].revision as number)).toBeGreaterThan(1);
    }, 60_000);

    it('is idempotent — redelivering a second "resolved" transition never duplicates the entry', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'cdn-edge intermittent 502s traced to a stale certificate');
      await admitClaim(id, seq);
      await closeIncident(id);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));
      const revisionAfterFirstClose = (await adminList()).find((x) => (x.sourceIncidentIds as string[]).includes(id))!
        .revision as number;

      // A second resolved-status append on the same incident is a new close,
      // so the pass runs again; it finds the same finding, lens and subject
      // already held and writes nothing.
      await postEvent(id, 'status.changed', { status: 'resolved' });
      await sleep(3_000);

      const after = (await adminList()).filter((x) => (x.sourceIncidentIds as string[]).includes(id));
      expect(after).toHaveLength(1);
      expect(after[0].revision).toBe(revisionAfterFirstClose);
    }, 60_000);

    it('never leaks across organizations (FR-005, SC-002) — adversarial', async () => {
      const id = await openIncident(otherSlug, otherOwnerToken);
      const seq = await stageClaim(id, 'unique-marker-otherorg-checkout-anomaly', otherSlug, otherOwnerToken);
      await admitClaim(id, seq, otherSlug, otherOwnerToken);
      await closeIncident(id, otherSlug, otherOwnerToken);
      await waitForEntries((e) => e.length > 0, otherSlug, otherOwnerToken);

      const mine = await adminList(slug, ownerToken);
      expect(JSON.stringify(mine)).not.toContain('unique-marker-otherorg-checkout-anomaly');
    }, 60_000);
  });

  // ---------------------------------------------------------------------------
  // US2 — on-demand read, exercised directly against the real DB-backed service
  // ---------------------------------------------------------------------------

  describe('US2 — investigating agent can fetch history (via OrgMemoryReadService, the port’s backing call)', () => {
    it('returns a cited, tenant-scoped result for a relevant topic (FR-007, SC-001)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'auth-service token refresh storm overwhelmed the identity provider');
      await admitClaim(id, seq);
      await closeIncident(id);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));

      const read = stack.app.get(OrgMemoryReadService);
      const relevant = await read.findRelevant(tenantId, 'auth-service token refresh storm identity provider');
      expect(relevant.length).toBeGreaterThan(0);
      // Not `relevant[0]`: since the brain learns architecture from incidents, a
      // resource the same incident revealed can be in this list too, and when the
      // learning pass finishes before this read it may rank first. What FR-007 asks
      // is that a result cites the incident, not that it is the top one.
      expect(relevant.flatMap((r) => r.sourceIncidentIds)).toContain(id);
    }, 60_000);

    it('returns an honest empty result for an organization with no relevant memory (FR-008, SC-005)', async () => {
      const read = stack.app.get(OrgMemoryReadService);
      const relevant = await read.findRelevant(tenantId, 'a topic sharing no keywords with anything on record whatsoever');
      expect(relevant).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  // US3 — a human can ask the room directly
  // ---------------------------------------------------------------------------

  describe('US3 — chat can be asked "has this happened before?" (FR-009)', () => {
    it('answers with a citation to the source incident when relevant memory exists (SC-004)', async () => {
      const id1 = await openIncident();
      const seq = await stageClaim(id1, 'video-transcode-worker crashed due to a corrupt input file format');
      await admitClaim(id1, seq);
      await closeIncident(id1);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id1)));

      const id2 = await openIncident();
      await postChat(id2, 'has this happened before with video-transcode-worker?');
      const tl = await waitForTimeline(id2, (t) => t.some((e) => e.type === 'agent.message'));
      const reply = tl.find((e) => e.type === 'agent.message')!;
      const text = String((reply.payload as Record<string, unknown>).text);
      expect(text).toContain('seen this before');
      // Cited by its human-readable display id ("Org Memory Org N"), never
      // the raw UUID — feature 031/024's guardrail (PR #464 review finding).
      expect(text).toContain('Org Memory Org');
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    }, 60_000);

    it('says plainly that nothing is on record, rather than inventing an answer (SC-004)', async () => {
      const id = await openIncident();
      await postChat(id, 'has this exact scenario ever occurred before in our history?');
      const tl = await waitForTimeline(id, (t) => t.some((e) => e.type === 'agent.message'));
      const reply = tl.find((e) => e.type === 'agent.message')!;
      expect(String((reply.payload as Record<string, unknown>).text)).toContain('Nothing like this is on record');
    }, 60_000);
  });

  // ---------------------------------------------------------------------------
  // US5 — conflict detection
  // ---------------------------------------------------------------------------

  describe('US5: a later incident that disagrees never hides or rewrites the earlier lesson', () => {
    it('both lessons stay active and readable; learning never moves an entry to conflicted (20261002 FR-012)', async () => {
      const id1 = await openIncident();
      const seq1 = await stageClaimAbout(id1, 'inventory-service', 'inventory-service sync lag traced to database replication delay');
      await admitClaim(id1, seq1);
      await closeIncident(id1);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id1)));

      const id2 = await openIncident();
      const seq2 = await stageClaimAbout(
        id2,
        'inventory-service',
        'inventory-service sync lag traced to a completely unrelated bug in the batch scheduler, nothing to do with replication',
      );
      await admitClaim(id2, seq2);
      await closeIncident(id2);

      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id2)));
      const first = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id1))!;
      const second = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id2))!;
      expect(first.id).not.toBe(second.id);
      // Never silently resolved: the original is still there, untouched and in force.
      expect(first.status).toBe('active');
      expect(String(first.summary)).toContain('replication delay');
      expect(second.status).toBe('active');
      expect(entries.some((x) => x.status === 'conflicted' && (x.subjectKey as string) === 'inventory-service')).toBe(false);
    }, 60_000);
  });

  // ---------------------------------------------------------------------------
  // US6 — admin view/correct/delete + downgrade
  // ---------------------------------------------------------------------------

  describe('US6 — admin surface + downgrade', () => {
    it('a non-admin member is refused view/correct/delete (FR-013)', async () => {
      await request(server).get(`/o/${slug}/memory`).set(auth(viewerToken)).expect(403);
      await request(server).patch(`/o/${slug}/memory/00000000-0000-0000-0000-000000000000`).set(auth(viewerToken)).send({}).expect(403);
      await request(server).delete(`/o/${slug}/memory/00000000-0000-0000-0000-000000000000`).set(auth(viewerToken)).expect(403);
    });

    it('an admin corrects an entry, which is reflected immediately and attributed (FR-012/FR-014, SC-006)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'billing-service double-charged customers after a retry-logic bug');
      await admitClaim(id, seq);
      await closeIncident(id);
      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));
      const entry = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id))!;

      const res = await request(server)
        .patch(`/o/${slug}/memory/${entry.id as string}`)
        .set(auth(ownerToken))
        .send({ title: 'billing-service double-charge (corrected)', summary: 'Corrected: root cause confirmed as idempotency-key bug.' })
        .expect(200);
      expect(res.body.title).toBe('billing-service double-charge (corrected)');

      const after = await adminList();
      expect(after.find((x) => x.id === entry.id)!.summary).toContain('idempotency-key bug');
    }, 60_000);

    it('an admin deletes an entry, which is excluded from every retrieval path from then on (FR-014)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'notification-service dropped webhooks during a queue backlog');
      await admitClaim(id, seq);
      await closeIncident(id);
      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));
      const entry = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id))!;

      await request(server).delete(`/o/${slug}/memory/${entry.id as string}`).set(auth(ownerToken)).expect(204);

      const read = stack.app.get(OrgMemoryReadService);
      const relevant = await read.findRelevant(tenantId, 'notification-service dropped webhooks queue backlog');
      expect(relevant.find((r) => r.id === entry.id)).toBeUndefined();
    }, 60_000);

    it('a conflicting entry is resolved back to active by an admin correction (FR-011)', async () => {
      const id1 = await openIncident();
      const seq1 = await stageClaimAbout(id1, 'reporting-service', 'reporting-service export job fails due to a memory leak in the aggregator');
      await admitClaim(id1, seq1);
      await closeIncident(id1);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id1)));

      const written = (await adminList()).find((x) => (x.sourceIncidentIds as string[]).includes(id1))!;

      // Learning never flags a conflict (20261002). The `conflicted` status
      // still exists for entries the older fold flagged, so one is produced
      // the way that fold did it, through the store.
      const id2 = await openIncident();
      await stack.app.get(OrgMemoryRepository).applyWrite(
        tenantId,
        {
          kind: 'conflict',
          entryId: written.id as string,
          proposedTitle: 'reporting-service export job fails because of a scheduling race',
          proposedSummary: 'reporting-service export job fails because of a totally different scheduling race condition, unrelated to memory',
          sourceIncidentId: id2,
          sourceClaimRef: { incidentId: id2, seq: 1 },
        },
        'system:extraction',
      );
      const entries = await adminList();
      const conflicted = entries.find((x) => x.id === written.id)!;
      expect(conflicted.status).toBe('conflicted');

      await request(server)
        .patch(`/o/${slug}/memory/${conflicted.id as string}`)
        .set(auth(ownerToken))
        .send({ summary: 'Resolved by admin: both a memory leak and a scheduling race contributed.' })
        .expect(200);

      const after = await adminList();
      expect(after.find((x) => x.id === conflicted.id)!.status).toBe('active');
    }, 60_000);

    it('a claim quarantined after its incident closed downgrades the entry — retained, never deleted (FR-015)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'edge-cache stampede caused a self-inflicted outage during a flash sale');
      await admitClaim(id, seq);
      await closeIncident(id);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));

      // The claim is quarantined only AFTER the incident closed and memory
      // already recorded it (R5's scenario exactly).
      await quarantineClaim(id, seq);

      const entries = await waitForEntries(
        (e) => e.some((x) => x.status === 'downgraded' && (x.sourceIncidentIds as string[]).includes(id)),
      );
      const downgraded = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id))!;
      expect(downgraded.status).toBe('downgraded');
      // Retained, not deleted: full prior content still visible.
      expect(String(downgraded.summary)).toContain('edge-cache stampede');
    }, 60_000);
  });

  // ---------------------------------------------------------------------------
  // US7 — Edge Bridge server-side endpoints
  // ---------------------------------------------------------------------------

  describe('US7 — Edge-Bridge-reachable history + org-wide summary', () => {
    it('incident-scoped history and the org-wide summary are member-gated (no admin distinction, FR-018)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'streaming-service buffer underrun traced to a codec regression');
      await admitClaim(id, seq);
      await closeIncident(id);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));

      const history = await request(server)
        .get(`/o/${slug}/incidents/${id}/memory`)
        .set(auth(viewerToken)) // a REGULAR member, not the owner/admin
        .expect(200);
      expect(Array.isArray(history.body.entries)).toBe(true);

      const summary = await request(server).get(`/o/${slug}/memory/summary`).set(auth(viewerToken)).expect(200);
      expect(summary.body.totalEntries).toBeGreaterThan(0);
    }, 60_000);

    it('the summary reflects only this organization, never another (FR-005, SC-008)', async () => {
      const mine = await request(server).get(`/o/${slug}/memory/summary`).set(auth(ownerToken)).expect(200);
      const theirs = await request(server).get(`/o/${otherSlug}/memory/summary`).set(auth(otherOwnerToken)).expect(200);
      expect(mine.body.totalEntries).not.toBe(undefined);
      expect(theirs.body.totalEntries).not.toBe(undefined);
      // Cross-check: the other org's owner cannot read my org's summary.
      await request(server).get(`/o/${slug}/memory/summary`).set(auth(otherOwnerToken)).expect(403);
    });

    it('neither route accepts a write verb (FR-018 — read-only by omission)', async () => {
      const id = await openIncident();
      await request(server).post(`/o/${slug}/incidents/${id}/memory`).set(auth(ownerToken)).send({}).expect(404);
      await request(server).post(`/o/${slug}/memory/summary`).set(auth(ownerToken)).send({}).expect(404);
    });

    it('refuses an unauthenticated caller', async () => {
      const id = await openIncident();
      await request(server).get(`/o/${slug}/incidents/${id}/memory`).expect(401);
      await request(server).get(`/o/${slug}/memory/summary`).expect(401);
    });
  });

  // ---------------------------------------------------------------------------
  // Grandbo Context Lake Explorer epic (monday.com 3170321724) — extends the
  // above with a member-gated entries read (senior-review finding M1), manual
  // contribution (Story 3), and citation backlinks (Story 4).
  // ---------------------------------------------------------------------------

  describe('Grandbo — member-gated entries read (research.md R14, senior review M1)', () => {
    it('a non-admin member CAN read the entries list (previously 403ed — the exact bug the fix closes) and sees canAdminister:false', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'gateway-service circuit breaker tripped after a dependency latency spike');
      await admitClaim(id, seq);
      await closeIncident(id);
      await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));

      const res = await request(server).get(`/o/${slug}/memory/entries`).set(auth(viewerToken)).expect(200);
      expect(Array.isArray(res.body.entries)).toBe(true);
      expect(res.body.entries.some((e: Record<string, unknown>) => (e.sourceIncidents as Array<{ incidentId: string }>).some((s) => s.incidentId === id))).toBe(true);
      expect(res.body.canAdminister).toBe(false);
    }, 60_000);

    it('an admin sees canAdminister:true on the same route', async () => {
      const res = await request(server).get(`/o/${slug}/memory/entries`).set(auth(ownerToken)).expect(200);
      expect(res.body.canAdminister).toBe(true);
    });

    it('never surfaces a deleted entry (FR-007), even to an admin', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'search-index-service rebuild loop caused by a bad cache invalidation');
      await admitClaim(id, seq);
      await closeIncident(id);
      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));
      const entry = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id))!;
      await request(server).delete(`/o/${slug}/memory/${entry.id as string}`).set(auth(ownerToken)).expect(204);

      const res = await request(server).get(`/o/${slug}/memory/entries`).set(auth(ownerToken)).expect(200);
      expect(res.body.entries.some((e: Record<string, unknown>) => e.id === entry.id)).toBe(false);
    }, 60_000);

    it('sourceIncidents is a paired {incidentId, incidentDisplayId} shape, not a bare raw-id array (research.md R16/S9)', async () => {
      const res = await request(server).get(`/o/${slug}/memory/entries`).set(auth(viewerToken)).expect(200);
      const withSource = res.body.entries.find((e: Record<string, unknown>) => (e.sourceIncidents as unknown[])?.length > 0);
      expect(withSource).toBeTruthy();
      const [pair] = withSource.sourceIncidents as Array<Record<string, unknown>>;
      expect(typeof pair.incidentId).toBe('string');
      expect(typeof pair.incidentDisplayId).toBe('string');
      expect(withSource.sourceIncidentIds).toBeUndefined();
    });

    it('never leaks org A entries to org B (cross-tenant adversarial)', async () => {
      const res = await request(server).get(`/o/${otherSlug}/memory/entries`).set(auth(otherOwnerToken)).expect(200);
      expect(JSON.stringify(res.body)).not.toContain('gateway-service circuit breaker');
    });
  });

  describe('Grandbo — manual contribution (Story 3)', () => {
    const displayName = 'Org Memory Owner Display Name';

    beforeAll(async () => {
      await request(server).patch('/me').set(auth(ownerToken)).send({ displayName }).expect(200);
    });

    it('an admin creates a manual entry: established/active, tagged, attributed by NAME not raw email (senior review M4)', async () => {
      const res = await request(server)
        .post(`/o/${slug}/memory`)
        .set(auth(ownerToken))
        .send({ subjectType: 'runbook', subjectKey: 'manual-checkout-runbook', title: 'Checkout known issue', summary: 'A known checkout edge case nobody filed an incident for.' })
        .expect(201);

      expect(res.body.confidence).toBe('established');
      expect(res.body.status).toBe('active');
      expect(res.body.sourceIncidentIds).toEqual([]);
      expect(res.body.createdByName).toBe(displayName);
      expect(res.body.createdByName).not.toContain('@'); // never the raw email fallback when a real name is set
      expect(res.body.createdByUserId).toBeUndefined(); // R13 — never on the wire
      expect((res.body.tags as string[]).length).toBeGreaterThan(0); // R11/M2 — never empty
    }, 30_000);

    it('a manually-created entry is retrievable by findRelevant (regression test for M2 — tags make it citable)', async () => {
      await request(server)
        .post(`/o/${slug}/memory`)
        .set(auth(ownerToken))
        .send({ subjectType: 'service', subjectKey: 'manual-widget-service', title: 'widget-service known flakiness', summary: 'widget-service occasionally times out under bursty load, tracked manually.' })
        .expect(201);

      const read = stack.app.get(OrgMemoryReadService);
      const relevant = await read.findRelevant(tenantId, 'widget-service flakiness bursty load timeout');
      expect(relevant.some((e) => e.title === 'widget-service known flakiness')).toBe(true);
    });

    it('a non-admin member cannot see/use the add action — server refuses regardless of client intent (FR-012)', async () => {
      await request(server)
        .post(`/o/${slug}/memory`)
        .set(auth(viewerToken))
        .send({ subjectType: 'other', subjectKey: 'x', title: 'x', summary: 'x' })
        .expect(403);
    });

    it('a manually-created entry can subsequently be edited and deleted exactly like an extracted one (FR-013 — /speckit-analyze finding E1)', async () => {
      const created = await request(server)
        .post(`/o/${slug}/memory`)
        .set(auth(ownerToken))
        .send({ subjectType: 'vendor', subjectKey: 'manual-vendor-x', title: 'Vendor X outage history', summary: 'Vendor X had a known outage window.' })
        .expect(201);

      const corrected = await request(server)
        .patch(`/o/${slug}/memory/${created.body.id as string}`)
        .set(auth(ownerToken))
        .send({ summary: 'Vendor X outage history (updated with resolution details).' })
        .expect(200);
      expect(corrected.body.summary).toContain('resolution details');

      await request(server).delete(`/o/${slug}/memory/${created.body.id as string}`).set(auth(ownerToken)).expect(204);
      const after = await adminList();
      expect(after.find((x) => x.id === created.body.id)!.status).toBe('deleted');
    }, 30_000);
  });

  describe('Grandbo — citation backlinks (Story 4, research.md R4)', () => {
    it('an uncited or unknown entry returns an honestly empty citations list, never a 404 (FR-016)', async () => {
      const res = await request(server)
        .get(`/o/${slug}/memory/00000000-0000-0000-0000-000000000000/citations`)
        .set(auth(viewerToken))
        .expect(200);
      expect(res.body.citations).toEqual([]);
    });

    it('recordCitation is visible via the citations route, paired with a display id, newest first, idempotent per (entry, incident)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'cache-layer eviction storm degraded p99 latency across every service');
      await admitClaim(id, seq);
      await closeIncident(id);
      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));
      const entry = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id))!;

      const citingIncident = await openIncident();
      const repo = stack.app.get(OrgMemoryRepository);
      // Simulate what diagnosis.service.ts's ports.orgMemory.query does on a
      // match — exercised directly via DI, same precedent as this file's own
      // US2 block (real DB-backed method, without running a live agent turn).
      await repo.recordCitation(tenantId, entry.id as string, citingIncident);
      await repo.recordCitation(tenantId, entry.id as string, citingIncident); // idempotency check

      const res = await request(server).get(`/o/${slug}/memory/${entry.id as string}/citations`).set(auth(viewerToken)).expect(200);
      expect(res.body.citations).toHaveLength(1);
      expect(res.body.citations[0].citingIncidentId).toBe(citingIncident);
      expect(typeof res.body.citations[0].citingIncidentDisplayId).toBe('string');
      expect(res.body.citations[0].citingIncidentDisplayId).not.toBe(citingIncident);
    }, 60_000);

    it('never leaks org A citations to org B (cross-tenant adversarial, SC-006)', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'queue-worker backlog caused delayed email delivery');
      await admitClaim(id, seq);
      await closeIncident(id);
      const entries = await waitForEntries((e) => e.some((x) => (x.sourceIncidentIds as string[]).includes(id)));
      const entry = entries.find((x) => (x.sourceIncidentIds as string[]).includes(id))!;
      const citingIncident = await openIncident();
      const repo = stack.app.get(OrgMemoryRepository);
      await repo.recordCitation(tenantId, entry.id as string, citingIncident);

      // Org B has no such entry id at all under its own tenant scope — the
      // route must not find org A's row.
      const res = await request(server).get(`/o/${otherSlug}/memory/${entry.id as string}/citations`).set(auth(otherOwnerToken)).expect(200);
      expect(res.body.citations).toEqual([]);
    }, 60_000);
  });

  describe('Grandbo — no raw createdByUserId leak through the broader-scoped Edge-Bridge route (/speckit-analyze finding E2, FR-022)', () => {
    it('the Edge-Bridge incident-history route includes createdByName but never createdByUserId for a manually-created entry', async () => {
      await request(server).patch('/me').set(auth(ownerToken)).send({ displayName: 'Edge Bridge Leak Check Name' }).expect(200);
      await request(server)
        .post(`/o/${slug}/memory`)
        .set(auth(ownerToken))
        .send({ subjectType: 'alert_pattern', subjectKey: 'edge-bridge-leak-check', title: 'edge-bridge-leak-check topic', summary: 'edge-bridge-leak-check topic content for relevance matching.' })
        .expect(201);

      const id = await openIncident();
      const history = await request(server)
        .get(`/o/${slug}/incidents/${id}/memory`)
        .set(auth(viewerToken))
        .expect(200);
      const serialized = JSON.stringify(history.body);
      expect(serialized).not.toContain('createdByUserId');
    }, 30_000);
  });

  // 20260823-grandbo-memory-architecture (research.md R3/R6, tasks.md T010,
  // review S7): a real Testcontainers pgvector suite, not a mocked-Prisma
  // unit test — this method is raw SQL with a `<=>` operator and a `::vector`
  // cast that a mock proves nothing about. Entries get their embedding set
  // directly via raw SQL rather than through the write path (T016/T017's own
  // fire-and-forget wiring is exercised separately) — this describe block is
  // scoped to `findRelevantByEmbedding` itself, not the write side.
  describe('Grandbo — findRelevantByEmbedding (research.md R3/R6, tasks.md T010)', () => {
    const DIMS = 1024;
    // A deterministic pseudo-embedding: `seed` shifts every component by a
    // fixed offset, so two vectors built from nearby seeds are genuinely
    // close in cosine distance and two built from far-apart seeds are not —
    // real geometric behavior, not a fixture that merely LOOKS like a vector.
    function vec(seed: number): number[] {
      return Array.from({ length: DIMS }, (_, i) => Math.sin(i * 0.017 + seed) * 0.01);
    }
    async function setEmbedding(entryId: string, embedding: number[] | null): Promise<void> {
      if (embedding === null) return; // column is already NULL on insert
      await stack.prisma.$executeRaw`UPDATE org_memory_entries SET embedding = ${JSON.stringify(embedding)}::vector WHERE id = ${entryId}::uuid`;
    }
    async function createEntry(subjectKey: string): Promise<string> {
      const repo = stack.app.get(OrgMemoryRepository);
      // createdByUserId is a real @db.Uuid column — a non-UUID actor id fails
      // the insert outright, unlike sourceIncidentId elsewhere in this repo.
      const created = await repo.createManual(
        tenantId,
        { subjectType: 'service', subjectKey, title: subjectKey, summary: `${subjectKey} summary`, tags: [subjectKey] },
        randomUUID(),
        'Test Actor',
      );
      return created.id;
    }

    it('the explicit tenant_id predicate genuinely isolates tenants — an org-B entry with a close embedding never leaks into org A\'s results', async () => {
      const repo = stack.app.get(OrgMemoryRepository);
      const otherOrg = await stack.prisma.organization.findUnique({ where: { slug: otherSlug } });
      const otherEntryId = await createEntry('cross-tenant-vector-check');
      // createManual above ran under `tenantId` (org A) — re-point this one
      // row's tenant_id to org B directly, the simplest way to get a
      // genuinely-org-B row with a known-close embedding without duplicating
      // createManual's whole call shape for a second tenant.
      await stack.prisma.$executeRaw`UPDATE org_memory_entries SET tenant_id = ${otherOrg!.id}::uuid WHERE id = ${otherEntryId}::uuid`;
      await setEmbedding(otherEntryId, vec(1));

      const results = await repo.findRelevantByEmbedding(tenantId, vec(1), 25);
      expect(results).not.toContain(otherEntryId);
    }, 30_000);

    it('the explicit distance cutoff genuinely excludes unrelated entries (SC-003\'s own real test) and orders by cosine distance correctly', async () => {
      const repo = stack.app.get(OrgMemoryRepository);
      const near = await createEntry('vector-near-match');
      const nearer = await createEntry('vector-nearer-match');
      const far = await createEntry('vector-far-nonmatch');
      await setEmbedding(near, vec(0.05));
      await setEmbedding(nearer, vec(0.01));
      await setEmbedding(far, vec(500)); // far outside any real relatedness

      const results = await repo.findRelevantByEmbedding(tenantId, vec(0), 25);
      expect(results).not.toContain(far); // cutoff genuinely excludes it
      expect(results).toContain(near);
      expect(results).toContain(nearer);
      // nearer's seed (0.01) is closer to the query's (0) than near's (0.05) —
      // ordering must reflect that, not insertion order.
      expect(results.indexOf(nearer)).toBeLessThan(results.indexOf(near));
    }, 30_000);

    it('an entry with a NULL embedding (not yet embedded) is never returned, even if it would otherwise be relevant', async () => {
      const repo = stack.app.get(OrgMemoryRepository);
      const unembedded = await createEntry('vector-null-embedding-check');
      // Deliberately no setEmbedding() call — column stays NULL, as it does
      // for every real entry before this feature's write-side wiring embeds it.

      const results = await repo.findRelevantByEmbedding(tenantId, vec(0), 25);
      expect(results).not.toContain(unembedded);
    }, 30_000);

    it('respects candidatePool as a real LIMIT', async () => {
      const repo = stack.app.get(OrgMemoryRepository);
      const ids = await Promise.all(
        Array.from({ length: 5 }, (_, i) => createEntry(`vector-pool-limit-${i}`)),
      );
      await Promise.all(ids.map((id, i) => setEmbedding(id, vec(i * 0.01))));

      const results = await repo.findRelevantByEmbedding(tenantId, vec(0), 3);
      expect(results.length).toBeLessThanOrEqual(3);
    }, 30_000);
  });

  // ---------------------------------------------------------------------------
  // Feature 20260904-095747 (D6, T037; spec US3 AS4–AS6, FR-017–FR-019):
  // admitted-only extraction under real subjects, re-extraction on a later
  // close, and the backfill of pre-existing entries from unadmitted claims.
  // ---------------------------------------------------------------------------

  describe('20260904-095747 — admitted only, real subjects, backfill', () => {
    async function stageClaimCiting(id: string, statement: string, sourceSeq: number, sourceType: 'finding' | 'telemetry' = 'finding'): Promise<number> {
      const r = await request(server)
        .post(`/o/${slug}/incidents/${id}/claims`)
        .set(auth())
        .send({ claimClass: 'causal', statement, provenance: [{ sourceType, sourceSeq, quote: statement.slice(0, 40) }] })
        .expect(202);
      return r.body.claimSeq as number;
    }
    const forIncident = (entries: Array<Record<string, unknown>>, id: string) => entries.filter((x) => (x.sourceIncidentIds as string[]).includes(id));

    it('AS4: two admitted claims about a service and one waiting → exactly two entries under service:<name>, nothing for the waiting claim', async () => {
      const id = await openIncident();
      const finding = await postEvent(id, 'agent.finding', { text: 'connection pool exhausted on checkout-api', resource: 'checkout-api' });
      const c1 = await stageClaimCiting(id, 'checkout-api pool exhaustion caused the 5xx storm', finding);
      await admitClaim(id, c1);
      const c2 = await stageClaimCiting(id, 'checkout-api retries amplified the database load during the storm', finding);
      await admitClaim(id, c2);
      await stageClaimCiting(id, 'WAITING-CLAIM-MARKER the cache layer was the real cause', finding); // never admitted
      await closeIncident(id);

      const entries = await waitForEntries((e) => forIncident(e, id).length >= 2);
      const mine = forIncident(entries, id);
      expect(mine).toHaveLength(2);
      for (const e of mine) {
        expect(e.subjectType).toBe('service');
        expect(e.subjectKey).toBe('checkout-api');
        expect(e.confidence).toBe('unconfirmed'); // one incident: an assumption until a second supports it
        expect(e.status).toBe('active');
      }
      expect(JSON.stringify(entries)).not.toContain('WAITING-CLAIM-MARKER');
      // real buckets on the summary (contracts/memory-and-pulls.md)
      const summary = await request(server).get(`/o/${slug}/memory/summary`).set(auth()).expect(200);
      expect((summary.body.bySubjectType as Record<string, number>).service).toBeGreaterThanOrEqual(2);
    }, 60_000);

    it('AS5: an admitted claim with no identifiable origin falls back to the incident, never to statement words', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'unusual-token-alpha unusual-token-beta something we agreed on in chat');
      await admitClaim(id, seq);
      await closeIncident(id);
      const entries = await waitForEntries((e) => forIncident(e, id).length >= 1);
      const [entry] = forIncident(entries, id);
      expect(entry.subjectType).toBe('other');
      expect(entry.subjectKey).toBe(`incident-${id}`);
      expect(String(entry.subjectKey)).not.toMatch(/unusual-token/);
    }, 60_000);

    it('a reopen-and-close re-runs the pass and adds the new finding to the existing lesson instead of duplicating it', async () => {
      const id = await openIncident();
      const finding = await postEvent(id, 'agent.finding', { text: 'ledger-service replication lag', resource: 'ledger-service' });
      const c1 = await stageClaimCiting(id, 'ledger-service sync lag traced to database replication delay', finding);
      await admitClaim(id, c1);
      await closeIncident(id);
      const first = await waitForEntries((e) => forIncident(e, id).length >= 1);
      const before = forIncident(first, id)[0];

      await postEvent(id, 'status.changed', { status: 'investigating' });
      const c2 = await stageClaimCiting(id, 'ledger-service sync lag traced to database replication delay. Root cause: replica disk saturation.', finding);
      await admitClaim(id, c2);
      await closeIncident(id);

      // The second finding says the same thing with more detail, so it lands as
      // evidence on the lesson the first close wrote (20261002 FR-010).
      const after = await waitForEntries((e) => forIncident(e, id).some((x) => JSON.stringify(x.evidence).includes('replica disk saturation')));
      const mine = forIncident(after, id);
      expect(mine).toHaveLength(1);
      expect(mine[0].id).toBe(before.id);
      expect(mine[0].revision as number).toBeGreaterThan(before.revision as number);
      expect(mine[0].subjectKey).toBe('ledger-service');
      expect((mine[0].evidence as unknown[]).length).toBe(2);
    }, 90_000);

    it('AS6 / FR-019: the backfill downgrades a pre-existing tag-keyed entry from an unadmitted claim, with the reason, and it leaves query_org_memory', async () => {
      // A closed incident whose only claim never entered: extraction (now
      // admitted-only) writes nothing for it...
      const id = await openIncident();
      const seq = await stageClaim(id, 'legacy-lead-marker payments-router dropped packets during failover');
      await closeIncident(id);
      await waitForTimeline(id, (tl) => tl.some((e) => e.type === 'memory.extraction.completed'));
      expect(forIncident(await adminList(), id)).toHaveLength(0);

      // ...so the pre-feature row is written the way the old extractor wrote
      // it: `other`, a tag-derived key, resting on that unadmitted claim.
      const repo = stack.app.get(OrgMemoryRepository);
      await repo.applyWrite(
        tenantId,
        {
          kind: 'create',
          subjectType: 'other',
          subjectKey: 'legacy-lead-marker-payments-router-dropped',
          tags: ['legacy-lead-marker', 'payments-router', 'dropped'],
          title: 'legacy-lead-marker payments-router dropped packets during failover',
          summary: 'legacy-lead-marker payments-router dropped packets during failover',
          confidence: 'unconfirmed',
          sourceIncidentId: id,
          sourceClaimRef: { incidentId: id, seq },
        },
        'system:extraction',
      );
      const legacy = forIncident(await adminList(), id)[0];
      expect(legacy.status).toBe('active');

      const backfill = stack.app.get(OrgMemoryBackfillService);
      const result = await backfill.runForTenant(tenantId, slug);
      expect(result.downgraded).toBeGreaterThanOrEqual(1);

      const after = forIncident(await adminList(), id)[0];
      expect(after.id).toBe(legacy.id);
      expect(after.status).toBe('downgraded');
      // retained and visible, with the reason and the actor on the event
      expect(String(after.summary)).toContain('legacy-lead-marker');
      const event = await stack.prisma.orgMemoryEvent.findFirst({ where: { entryId: legacy.id as string, eventType: 'memory.entry.downgraded' } });
      expect(event?.actor).toBe('system:backfill');
      expect((event?.payload as Record<string, unknown>).reason).toBe('never entered the main context');

      // absent from the read every agent tool sits on
      const read = stack.app.get(OrgMemoryReadService);
      const relevant = await read.findRelevant(tenantId, 'legacy-lead-marker payments-router dropped packets failover');
      expect(relevant.find((r) => r.id === legacy.id)).toBeUndefined();
      const visible = await request(server).get(`/o/${slug}/memory/entries`).set(auth(viewerToken)).expect(200);
      expect((visible.body.entries as Array<Record<string, unknown>>).find((e) => e.id === legacy.id)?.status).toBe('downgraded');

      // idempotent: a second pass moves nothing
      const again = await backfill.runForTenant(tenantId, slug);
      expect(again.downgraded).toBe(0);
    }, 90_000);

    it('the backfill leaves an entry from an ADMITTED claim active', async () => {
      const id = await openIncident();
      const seq = await stageClaim(id, 'settlement-service batch delay caused by a lock contention bug');
      await admitClaim(id, seq);
      await closeIncident(id);
      const entries = await waitForEntries((e) => forIncident(e, id).length >= 1);
      const entry = forIncident(entries, id)[0];

      await stack.app.get(OrgMemoryBackfillService).runForTenant(tenantId, slug);
      expect(forIncident(await adminList(), id)[0].status).toBe('active');
      expect(entry.status).toBe('active');
    }, 60_000);
  });
});
