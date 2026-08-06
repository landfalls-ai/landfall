// Story #192, task #235 — join-before-create + the provisional incident,
// end-to-end over real HTTP against a real Postgres.
//
// The ticket's Done-when, asserted directly and in order:
//   * a matched intent never duplicates an incident
//   * an unmatched one opens provisional and self-cleans
//   * both paths are integration-tested
//
// The unit specs already prove the matcher refuses weak similarity and the
// sweep refuses to close a corroborated room. What only this suite can prove is
// that the whole chain agrees once the resolver is really bound at
// `DECLARED_INTENT_RESOLVER`, the trigger gateway really seeds the incident, the
// marker really lands at seq 2, and the sweep really reads it back out of
// Postgres through RLS.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';
import { ProvisionalSweepService } from '../../src/edge/provisional-sweep.service';
import {
  EDGE_PROVISIONAL_EVENT,
  PROVISIONAL_EXPIRED_REASON,
  PROVISIONAL_GRACE_MS,
} from '../../src/edge/provisional';

/** A moment safely past any grace window opened during this run. */
const afterGrace = () => new Date(Date.now() + PROVISIONAL_GRACE_MS + 60_000);

describe('provisional incidents + join-before-create (story #192, task #235) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  /**
   * A SECOND real member of the same organization.
   *
   * Not a convenience: every "second signal" assertion below is meaningless
   * without one. The first version of this suite reused `token` throughout, so
   * what it actually exercised was the declarer re-joining their own room —
   * and it passed while asserting that this corroborates, which is the defect
   * the #304 review caught. Corroboration is about a DIFFERENT person turning
   * up, so proving it needs a different person.
   */
  let otherToken: string;
  let sweep: ProvisionalSweepService;
  const slug = 'provisional-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    sweep = stack.app.get(ProvisionalSweepService);

    token = await onboardUser(stack.app, 'provisional-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Provisional Org', slug })
      .expect(201);

    // The feature is OFF by default (#231, migration 0028). Everything below
    // needs it on.
    await request(server)
      .put(`/o/${slug}/edge/auto-attach`)
      .set('Authorization', `Bearer ${token}`)
      .send({ edgeAutoAttachEnabled: true })
      .expect(200);

    // Invite + accept a second member, so "somebody else turned up" is real.
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'provisional-second@example.com', role: 'responder' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(
      stack.mailhogApiUrl,
      'provisional-second@example.com',
    );
    const accept = await request(server)
      .post('/invitations/accept')
      .send({ token: inviteToken })
      .expect(200);
    otherToken = accept.body.accessToken as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const declareAs = (asToken: string, body: object) =>
    request(server)
      .post(`/o/${slug}/edge/declared-intent`)
      .set('Authorization', `Bearer ${asToken}`)
      .send(body);

  const declare = (body: object) => declareAs(token, body);

  const timeline = async (incidentId: string) => {
    const res = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return res.body as Array<{
      seq: number;
      type: string;
      payload: Record<string, unknown>;
    }>;
  };

  const state = async (incidentId: string) => {
    const res = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/state`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (res.body.state ?? res.body) as Record<string, unknown>;
  };

  const countIncidents = async () => {
    const res = await request(server)
      .get(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (res.body.items as unknown[]).length;
  };

  describe('an unmatched intent opens a provisional incident', () => {
    let incidentId: string;

    it('returns `open` with a workspace URL', async () => {
      const res = await declare({
        category: 'database',
        entityHints: ['orders-db'],
        startedAt: new Date().toISOString(),
      }).expect(200);

      expect(res.body.decision).toBe('open');
      expect(res.body.incidentId).toEqual(expect.any(String));
      expect(res.body.workspaceUrl).toContain(`/o/${slug}/incidents/`);
      incidentId = res.body.incidentId as string;
    });

    it('seeds it through the ordinary trigger path with the new `edge-investigation` source', async () => {
      const events = await timeline(incidentId);
      expect(events[0]).toMatchObject({
        seq: 0,
        type: 'incident.triggered',
        payload: { source: 'edge-investigation' },
      });
      expect(events[1]).toMatchObject({ seq: 1, type: 'severity.proposed' });
    });

    it('marks it provisional at seq 2, with an event-sourced deadline', async () => {
      const events = await timeline(incidentId);
      const marker = events.find((e) => e.type === EDGE_PROVISIONAL_EVENT);
      expect(marker).toMatchObject({ seq: 2, payload: { provisional: true, category: 'database' } });
      expect(Date.parse(marker!.payload['provisionalUntil'] as string)).not.toBeNaN();
    });

    it('projects `provisional: true` into the incident state (zero schema change — it is a fold)', async () => {
      expect(await state(incidentId)).toMatchObject({ provisional: true, status: 'open' });
    });

    it('proposes only sev4 — a person looking at production is not a declared outage', async () => {
      const events = await timeline(incidentId);
      const proposed = events.find((e) => e.type === 'severity.proposed');
      expect(proposed!.payload).toMatchObject({ severity: 'sev4' });
      expect(proposed!.payload['basis']).toContain('edge-investigation');
    });

    it('carries no raw command line anywhere on the timeline', async () => {
      const dumped = JSON.stringify(await timeline(incidentId));
      for (const forbidden of ['kubectl', 'psql', 'exec', 'aws ', '--']) {
        expect(dumped).not.toContain(forbidden);
      }
    });

    it('is left alone by a sweep that runs before its grace window elapses', async () => {
      await sweep.sweep(new Date());
      expect(await state(incidentId)).toMatchObject({ status: 'open' });
    });

    it('SELF-CLEANS: the sweep archives it once the window passes with no second signal', async () => {
      await sweep.sweep(afterGrace());

      const events = await timeline(incidentId);
      const archived = events.find(
        (e) => e.type === 'status.changed' && e.payload['status'] === 'archived',
      );
      expect(archived).toBeDefined();
      // The generic feature-036 event, with a reason that says WHY — an
      // uncorroborated room must not read as a resolved one.
      expect(archived!.payload['reason']).toBe(PROVISIONAL_EXPIRED_REASON);
      expect(await state(incidentId)).toMatchObject({ status: 'archived' });
    });

    it('the sweep is idempotent — running it again appends nothing', async () => {
      const before = (await timeline(incidentId)).length;
      await sweep.sweep(afterGrace());
      await sweep.sweep(afterGrace());
      expect((await timeline(incidentId)).length).toBe(before);
    });
  });

  describe('a matched intent never duplicates an incident', () => {
    let firstId: string;

    it('opens one room the first time an entity is named', async () => {
      const res = await declare({
        category: 'kubernetes',
        entityHints: ['payments-api'],
        startedAt: new Date().toISOString(),
      }).expect(200);
      expect(res.body.decision).toBe('open');
      firstId = res.body.incidentId as string;
    });

    it('ATTACHES to that same room when the same entity is declared again — no second incident', async () => {
      const before = await countIncidents();

      const res = await declare({
        category: 'kubernetes',
        entityHints: ['payments-api'],
        startedAt: new Date().toISOString(),
      }).expect(200);

      expect(res.body).toMatchObject({ decision: 'attach', incidentId: firstId });
      expect(await countIncidents()).toBe(before);
    });

    it('the attach appended a real edge join, so the room can see who turned up', async () => {
      const events = await timeline(firstId);
      expect(events.some((e) => e.type === 'edge.participant.joined')).toBe(true);
    });

    it('but the declarer’s OWN re-join is not corroboration — the sweep still archives', async () => {
      // The corrected half of this feature's most important interaction
      // (operator decision 2026-08-06, #304 review round 2). Everything on this
      // room's timeline so far — the declaration, the attach, the join — is one
      // person. A room nobody else ever looked at must still self-clean, or an
      // engineer who re-runs a command every few minutes pins a junk room open
      // forever, which is the #192 failure this feature exists to prevent.
      await sweep.sweep(afterGrace());
      expect(await state(firstId)).toMatchObject({
        status: 'archived',
        provisional: true,
      });
    });

    it('a DIFFERENT engineer on the same entity attaches AND corroborates — that room stays open', async () => {
      // The other side of the same rule: two people is a second signal, and it
      // is the most interesting thing this feature can observe. Also the
      // cross-declarer path itself — `findOwnOpenProvisional` is declarer-scoped
      // and cannot fire here, so this can only resolve through the entity match.
      const mine = await declare({
        category: 'storage',
        entityHints: ['shared-volume'],
        startedAt: new Date().toISOString(),
      }).expect(200);
      expect(mine.body.decision).toBe('open');
      const roomId = mine.body.incidentId as string;

      const before = await countIncidents();
      const theirs = await declareAs(otherToken, {
        category: 'storage',
        entityHints: ['shared-volume'],
        startedAt: new Date().toISOString(),
      }).expect(200);

      // Joined the existing room rather than opening a second one for the same
      // investigation — the whole point of join-before-create.
      expect(theirs.body).toMatchObject({
        decision: 'attach',
        incidentId: roomId,
        reason: 'matched-open-incident',
      });
      expect(await countIncidents()).toBe(before);

      await sweep.sweep(afterGrace());
      expect(await state(roomId)).toMatchObject({ status: 'open' });
    });

    it('a repeat declaration naming NOTHING still converges on the declarer’s own room', async () => {
      const first = await declare({
        category: 'network',
        entityHints: [],
        startedAt: new Date().toISOString(),
      }).expect(200);
      expect(first.body.decision).toBe('open');

      const before = await countIncidents();
      const again = await declare({
        category: 'network',
        entityHints: [],
        startedAt: new Date().toISOString(),
      }).expect(200);

      expect(again.body).toMatchObject({
        decision: 'attach',
        incidentId: first.body.incidentId,
        reason: 'own-open-provisional',
      });
      expect(await countIncidents()).toBe(before);
    });

    it('a different category from the same person is a different investigation, not the same one', async () => {
      const res = await declare({
        category: 'deployment',
        entityHints: [],
        startedAt: new Date().toISOString(),
      }).expect(200);
      expect(res.body.decision).toBe('open');
    });
  });

  describe('two declarations arriving at once', () => {
    it('open ONE room between them, not one each', async () => {
      // The read-then-write race, against real Postgres. `loadCandidates` is a
      // read and `openProvisional` an unconditional write in another
      // transaction; without the advisory lock spanning both, a client retry or
      // two edge hooks firing together each read "nothing matched" and each open
      // a provisional incident for one investigation — the junk-incident
      // duplication this whole feature exists to prevent.
      const before = await countIncidents();
      const body = {
        category: 'cache',
        entityHints: ['session-cache'],
        startedAt: new Date().toISOString(),
      };

      const [a, b] = await Promise.all([declare(body), declare(body)]);

      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(await countIncidents()).toBe(before + 1);
      // Same room, whichever of the two won the lock.
      expect(a.body.incidentId).toBe(b.body.incidentId);
      const decisions = [a.body.decision, b.body.decision].sort();
      expect(decisions).toEqual(['attach', 'open']);
    });
  });

  describe('the org-level gate still governs everything', () => {
    it('turning the feature back off refuses declarations again — and creates nothing', async () => {
      const before = await countIncidents();

      await request(server)
        .put(`/o/${slug}/edge/auto-attach`)
        .set('Authorization', `Bearer ${token}`)
        .send({ edgeAutoAttachEnabled: false })
        .expect(200);

      await declare({
        category: 'cloud',
        entityHints: ['some-bucket'],
        startedAt: new Date().toISOString(),
      }).expect(404);

      expect(await countIncidents()).toBe(before);
    });

    it('still archives a room opened BEFORE the flag was turned off', async () => {
      // The stranding bug, end to end. Discovery used to filter on
      // `edgeAutoAttachEnabled: true`, so an admin turning the feature off
      // during a live grace window removed the organization from every future
      // sweep — and nothing else ever clears the marker, so the room stayed
      // `provisional, open` forever. Cleanup of what the feature already
      // created cannot depend on the feature still being enabled.
      await request(server)
        .put(`/o/${slug}/edge/auto-attach`)
        .set('Authorization', `Bearer ${token}`)
        .send({ edgeAutoAttachEnabled: true })
        .expect(200);

      const opened = await declare({
        category: 'network',
        entityHints: ['edge-router-7'],
        startedAt: new Date().toISOString(),
      }).expect(200);
      const stranded = opened.body.incidentId as string;
      expect(opened.body.decision).toBe('open');

      // The admin changes their mind mid-window.
      await request(server)
        .put(`/o/${slug}/edge/auto-attach`)
        .set('Authorization', `Bearer ${token}`)
        .send({ edgeAutoAttachEnabled: false })
        .expect(200);

      await sweep.sweep(afterGrace());

      expect(await state(stranded)).toMatchObject({ status: 'archived' });
      const archived = (await timeline(stranded)).find(
        (e) => e.type === 'status.changed',
      );
      expect(archived!.payload).toMatchObject({
        reason: PROVISIONAL_EXPIRED_REASON,
      });
    });
  });
});
