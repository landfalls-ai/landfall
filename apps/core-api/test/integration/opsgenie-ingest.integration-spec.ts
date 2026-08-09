// opsgenie-ingest.integration-spec.ts (T010-T012 / issues #386, #387, #388) —
// US1's Independent Test for story #207.
//
// "An Opsgenie alert that pages a human opens a war room in Landfall — once."
// Everything here goes through the REAL endpoint, the REAL guard and a REAL
// Postgres: the secret is issued through the admin route and presented on every
// delivery, so nothing in this file bypasses authentication or reaches around
// the HTTP surface to seed state.
//
// The three cases are one decision seen from three sides, and the middle one is
// the bug epic #189 names outright ("no PD/OG duplicate incident bug"):
//
//   T010  a Create for an alert nobody has seen        → opens a room
//   T011  a Create for an alert whose room is OPEN     → attaches, opens nothing
//   T012  a Create for an alert whose room is CLOSED   → opens a NEW room
//
// T012 is the one that fails a naive "does a link row exist?" implementation:
// such an implementation attaches the re-fired alert to the incident someone
// already resolved, and the responder is paged into a room marked done.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { OPSGENIE_SECRET_HEADER } from '../../src/triggers/opsgenie-webhook.guard';

const SLUG = 'opsgenie-ingest-org';

interface TimelineEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

/** A realistic Opsgenie action-webhook payload; override any field per call. */
function payload(
  action: string,
  alertId: string,
  alert: Record<string, unknown> = {},
) {
  return {
    action,
    alert: {
      alertId,
      message: 'High latency on checkout-service',
      priority: 'P1',
      tags: ['service:checkout-service'],
      source: 'Datadog',
      ...alert,
    },
  };
}

describe('story #207 US1 — an Opsgenie alert opens (or attaches to) one war room', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let secret: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer() as Server;

    ownerToken = await onboardUser(stack.app, 'opsgenie-ingest-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Opsgenie Ingest Org', slug: SLUG })
      .expect(201);

    // The credential comes from the product's own admin route (task #382), not
    // from a fixture written straight into the column — so this suite also
    // proves the issue→present→authenticate loop actually closes.
    const issued = await request(server)
      .post(`/o/${SLUG}/triggers/opsgenie-secret`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    secret = issued.body.secret as string;
    expect(secret).toEqual(expect.any(String));
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  /** One authenticated Opsgenie delivery. */
  function deliver(body: string | object) {
    return request(server)
      .post('/triggers/opsgenie')
      .set(OPSGENIE_SECRET_HEADER, secret)
      .send(body);
  }

  async function timeline(incidentId: string): Promise<TimelineEvent[]> {
    const res = await request(server)
      .get(`/o/${SLUG}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return res.body as TimelineEvent[];
  }

  async function incidentCount(): Promise<number> {
    const res = await request(server)
      .get(`/o/${SLUG}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return (res.body as { items: unknown[] }).items.length;
  }

  /** Resolve an incident through the ordinary human path — a real status event. */
  async function resolve(incidentId: string): Promise<void> {
    const events = await timeline(incidentId);
    await request(server)
      .post(`/o/${SLUG}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        type: 'status.changed',
        expectedSeq: events.length,
        payload: { status: 'resolved' },
      })
      .expect(201);
  }

  // ─── T010 / #386 ──────────────────────────────────────────────────────────
  describe('T010 — a Create for an unseen alert opens a new incident', () => {
    const ALERT = 'og-alert-t010-0001';
    let incidentId: string;

    it('answers 202 {outcome:"opened", incidentId}', async () => {
      const before = await incidentCount();

      const res = await deliver(payload('Create', ALERT));

      expect(res.status).toBe(202);
      expect(res.body.outcome).toBe('opened');
      expect(res.body.incidentId).toEqual(expect.any(String));
      incidentId = res.body.incidentId as string;
      expect(await incidentCount()).toBe(before + 1);
    });

    it('maps title and severity per the normalizer, and records its provenance', async () => {
      const events = await timeline(incidentId);

      // The SAME seed pair every other automated trigger source writes — the
      // point of routing Opsgenie through the shared ingest core rather than
      // giving it a creation path of its own.
      expect(events[0].type).toBe('incident.triggered');
      expect(events[0].payload['title']).toBe(
        'High latency on checkout-service',
      );
      expect(events[0].payload['source']).toBe('opsgenie');
      expect(events[0].payload['ingest']).toBe('opsgenie');
      // `tags: ['service:checkout-service']` resolves to that service.
      expect(events[0].payload['entity']).toMatchObject({
        kind: 'service',
        id: 'checkout-service',
      });

      // Opsgenie `P1` → `SEV-1` (normalizer) → `sev1` (timeline vocabulary),
      // and the basis names Opsgenie rather than inheriting another source's
      // provenance string.
      expect(events[1].type).toBe('severity.proposed');
      expect(events[1].payload['severity']).toBe('sev1');
      expect(String(events[1].payload['basis'])).toContain('opsgenie');
    });

    it('leaves severity a PROPOSAL, not a decision (Principle V)', async () => {
      const res = await request(server)
        .get(`/o/${SLUG}/incidents/${incidentId}/state`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(res.body.state.severity).toBeNull();
      expect(res.body.state.status).toBe('open');
    });

    it('maps a P3 alert to the sev3 floor', async () => {
      const res = await deliver(
        payload('Create', 'og-alert-t010-0002', { priority: 'P3' }),
      );
      expect(res.status).toBe(202);

      const events = await timeline(res.body.incidentId as string);
      expect(events[1].payload['severity']).toBe('sev3');
    });
  });

  // ─── T011 / #387 ──────────────────────────────────────────────────────────
  describe('T011 — a second Create for the same alert attaches, never duplicates', () => {
    const ALERT = 'og-alert-t011-0001';

    it('returns the SAME incidentId and creates no second incident', async () => {
      const first = await deliver(payload('Create', ALERT));
      expect(first.status).toBe(202);
      expect(first.body.outcome).toBe('opened');
      const incidentId = first.body.incidentId as string;

      const before = await incidentCount();
      const second = await deliver(payload('Create', ALERT));

      expect(second.status).toBe(202);
      expect(second.body).toEqual({ outcome: 'attached', incidentId });
      // The assertion this whole story exists for.
      expect(await incidentCount()).toBe(before);
    });

    it('writes NOTHING on the attach — the timeline is untouched', async () => {
      const opened = await deliver(payload('Create', 'og-alert-t011-0002'));
      const incidentId = opened.body.incidentId as string;
      const before = await timeline(incidentId);

      await deliver(payload('Create', 'og-alert-t011-0002'));
      await deliver(payload('Create', 'og-alert-t011-0002'));

      // An attach that appended an event per delivery would turn a flapping
      // alert into an unreadable timeline.
      expect(await timeline(incidentId)).toHaveLength(before.length);
    });

    it('keeps two DIFFERENT alerts in two different rooms', async () => {
      const a = await deliver(payload('Create', 'og-alert-t011-a'));
      const b = await deliver(payload('Create', 'og-alert-t011-b'));

      expect(a.body.outcome).toBe('opened');
      expect(b.body.outcome).toBe('opened');
      expect(a.body.incidentId).not.toBe(b.body.incidentId);
    });
  });

  // ─── T012 / #388 ──────────────────────────────────────────────────────────
  describe('T012 — a Create for an alert whose room is closed opens a fresh one', () => {
    const ALERT = 'og-alert-t012-0001';

    it('opens a genuinely NEW incident, not an attach to the resolved one', async () => {
      const first = await deliver(payload('Create', ALERT));
      const closedIncidentId = first.body.incidentId as string;

      // Out of OPEN through the ordinary human path — the same `status.changed`
      // event a responder writes, not a back door for this test.
      await resolve(closedIncidentId);

      const before = await incidentCount();
      const refire = await deliver(payload('Create', ALERT));

      expect(refire.status).toBe(202);
      expect(refire.body.outcome).toBe('opened');
      expect(refire.body.incidentId).not.toBe(closedIncidentId);
      expect(await incidentCount()).toBe(before + 1);
    });

    it('leaves the resolved incident resolved, and the new one open', async () => {
      const first = await deliver(payload('Create', 'og-alert-t012-0002'));
      const closedIncidentId = first.body.incidentId as string;
      await resolve(closedIncidentId);

      const refire = await deliver(payload('Create', 'og-alert-t012-0002'));
      const reopenedId = refire.body.incidentId as string;

      const closed = await request(server)
        .get(`/o/${SLUG}/incidents/${closedIncidentId}/state`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(closed.body.state.status).toBe('resolved');

      const fresh = await request(server)
        .get(`/o/${SLUG}/incidents/${reopenedId}/state`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(fresh.body.state.status).toBe('open');
    });

    it('now attaches to the NEW room, so the re-fire cannot storm', async () => {
      const first = await deliver(payload('Create', 'og-alert-t012-0003'));
      await resolve(first.body.incidentId as string);

      const reopened = await deliver(payload('Create', 'og-alert-t012-0003'));
      const reopenedId = reopened.body.incidentId as string;

      // The regression this guards: if the link row still pointed at the closed
      // incident, EVERY later delivery would open yet another room.
      const before = await incidentCount();
      const again = await deliver(payload('Create', 'og-alert-t012-0003'));

      expect(again.body).toEqual({
        outcome: 'attached',
        incidentId: reopenedId,
      });
      expect(await incidentCount()).toBe(before);
    });

    it('opens exactly ONE room when two re-fire deliveries race', async () => {
      // The case the sequential tests above cannot reach, and the one a plain
      // `UPDATE ... WHERE (tenant, alert)` gets wrong: both deliveries read the
      // resolved incident, both open a room, and both re-point the link. Under
      // READ COMMITTED the second simply waits for the first's row lock and
      // then overwrites — no error — leaving two open incidents for one alert
      // and an index naming only the last, so the first is orphaned past the
      // reach of every future de-dup check.
      //
      // With the compare-and-swap, the loser matches zero rows, rolls back the
      // incident it created along with everything else in its transaction, and
      // answers the contract's 503 — which Opsgenie retries into an attach.
      const ALERT_RACE = 'og-alert-t012-race';
      const first = await deliver(payload('Create', ALERT_RACE));
      const closedIncidentId = first.body.incidentId as string;
      await resolve(closedIncidentId);

      const before = await incidentCount();
      const [a, b] = await Promise.all([
        deliver(payload('Create', ALERT_RACE)),
        deliver(payload('Create', ALERT_RACE)),
      ]);

      const opened = [a, b].filter((r) => r.body?.outcome === 'opened');
      const refused = [a, b].filter((r) => r.status === 503);
      // Either the two serialized cleanly (open, then attach to that new room)
      // or they genuinely collided (open, and a 503 the sender retries). What
      // must NOT happen is two rooms — that is the whole assertion.
      expect(opened).toHaveLength(1);
      expect(refused.length).toBeLessThanOrEqual(1);
      expect(await incidentCount()).toBe(before + 1);

      // And the index points at the room that actually opened, so the retry —
      // and every later delivery — attaches instead of opening a third.
      const openedId = opened[0].body.incidentId as string;
      const retry = await deliver(payload('Create', ALERT_RACE));
      expect(retry.body).toEqual({
        outcome: 'attached',
        incidentId: openedId,
      });
      expect(await incidentCount()).toBe(before + 1);
    });
  });

  // ─── T016 / #392 ──────────────────────────────────────────────────────────
  describe('T016 — a successful Create is audited through the SHARED action', () => {
    // The claim under test is REUSE, not the existence of an audit row. Routing
    // Opsgenie through `TriggersService.ingest` was supposed to buy its audit
    // entry for free; this asserts it actually did, and — the half that would
    // otherwise rot silently — that nothing added a second, Opsgenie-shaped
    // action name alongside it. A parallel `opsgenie.*` audit action would not
    // fail any other test in this file, and would quietly split one question
    // ("what opened this room?") across two vocabularies for every consumer.
    const ALERT = 'og-alert-t016-0001';
    let incidentId: string;

    beforeAll(async () => {
      const res = await deliver(payload('Create', ALERT));
      expect(res.status).toBe(202);
      expect(res.body.outcome).toBe('opened');
      incidentId = res.body.incidentId as string;
    });

    /** Every audit row written against the incident this Create opened. */
    async function entriesForIncident() {
      return stack.prisma.auditLogEntry.findMany({
        where: { targetType: 'incident', targetId: incidentId },
        orderBy: { occurredAt: 'asc' },
      });
    }

    it('writes exactly one `trigger.ingested` entry for the opened incident', async () => {
      const ingested = (await entriesForIncident()).filter(
        (e) => e.action === 'trigger.ingested',
      );
      expect(ingested).toHaveLength(1);
      expect(ingested[0].actorType).toBe('system');
      expect(ingested[0].actorId).toBe('opsgenie');
      expect(ingested[0].outcome).toBe('allowed');
    });

    it('carries the Opsgenie ingest path and the resolved trigger facts', async () => {
      const [entry] = (await entriesForIncident()).filter(
        (e) => e.action === 'trigger.ingested',
      );

      // `source` and `ingest` are both `opsgenie` and both meaningful: `source`
      // is what the alert came from, `ingest` is which door it arrived through.
      // They coincide here and deliberately do not on other paths (a manual
      // trigger is `ingest: 'session'`), so asserting only one would not prove
      // the metadata is the ingest core's rather than a coincidence.
      expect(entry.metadata).toMatchObject({
        source: 'opsgenie',
        ingest: 'opsgenie',
        entity: { kind: 'service', id: 'checkout-service' },
        proposedSeverity: 'sev1',
      });
    });

    it('introduces NO Opsgenie-specific audit action for the ingest', async () => {
      // Scoped to this incident: `trigger.ingested` is the only action the
      // Create is allowed to have produced.
      const actions = new Set((await entriesForIncident()).map((e) => e.action));
      expect([...actions]).toEqual(['trigger.ingested']);

      // And across every incident this suite opened, in case a duplicate were
      // written against a different room than the one just checked. The filter
      // is `targetType: 'incident'` and not the whole log on purpose:
      // `trigger.opsgenie_webhook_secret.issued` (the admin route that issued
      // this suite's credential) legitimately names Opsgenie and is NOT what
      // this criterion is about — it audits a human issuing a credential, not
      // an alert opening a room. What would be duplication is a SECOND action
      // describing the ingest itself.
      const incidentScoped = await stack.prisma.auditLogEntry.findMany({
        where: { targetType: 'incident' },
        select: { action: true },
      });
      expect(incidentScoped.length).toBeGreaterThan(0);
      expect(
        incidentScoped.filter((e) => /opsgenie/i.test(e.action)),
      ).toEqual([]);
    });
  });

  // ─── T021 / #397 ──────────────────────────────────────────────────────────
  describe('T021 — an action value outside {Create, Acknowledge, Close} no-ops', () => {
    // Opsgenie sends more action types than this story handles (Escalate,
    // AddNote, AddTags, …) and a single webhook integration CANNOT subscribe to
    // a subset — so the unhandled ones are not an edge case, they are ordinary
    // traffic arriving on every integration. The requirement is that they cost
    // nothing: accepted, no write, no error.
    //
    // WHY THIS IS SEPARATE from the `it.each` below rather than folded into it.
    // That case bundles Acknowledge/Close together with the genuinely
    // unrecognized values, and Acknowledge/Close STOP being ignored when US2
    // (#396/T020) lands. These assertions are about the values that no-op
    // permanently, so they must not be written in a form that #396 has to
    // rewrite — otherwise the permanent contract and the temporary one get
    // edited together and the permanent one is where the mistake lands.
    //
    // It also asserts more than a response body: "no incident, no timeline
    // event". A dispatch bug that answered `ignored` while still writing
    // something would pass a status-only check.
    const ALERT = 'og-alert-t021-0001';
    const UNHANDLED = ['AddNote', 'Escalate', 'AddTags', 'AssignOwnership', ''];

    let incidentId: string;
    let seedTimeline: TimelineEvent[];

    beforeAll(async () => {
      // A LINKED alert, deliberately: an unhandled action for an alert with no
      // link could no-op simply by finding nothing. Pointing it at a room that
      // really exists is what proves the action value itself is what stopped
      // it, and gives a concrete timeline to assert went untouched.
      const res = await deliver(payload('Create', ALERT));
      expect(res.status).toBe(202);
      expect(res.body.outcome).toBe('opened');
      incidentId = res.body.incidentId as string;
      seedTimeline = await timeline(incidentId);
    });

    it.each(UNHANDLED)(
      'answers 202 {outcome:"ignored"} for %p and opens no incident',
      async (action) => {
        const before = await incidentCount();

        const res = await deliver(payload(action, ALERT));

        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'ignored' });
        expect(await incidentCount()).toBe(before);
      },
    );

    it("leaves the linked incident's timeline byte-for-byte unchanged", async () => {
      // Runs after the deliveries above; the room they were aimed at must carry
      // exactly the two seed events the Create wrote, and nothing they added.
      const after = await timeline(incidentId);

      expect(after).toEqual(seedTimeline);
      expect(after.map((e) => e.type)).toEqual([
        'incident.triggered',
        'severity.proposed',
      ]);
    });
  });

  // ─── The contract's non-Create answers, on the real route ─────────────────
  describe('authenticated deliveries this story does not act on', () => {
    it.each(['Acknowledge', 'Close', 'AddNote', ''])(
      'accepts and ignores %s (US2 makes Ack/Close `recorded`)',
      async (action) => {
        const res = await deliver(payload(action, 'og-alert-noop-0001'));
        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'ignored' });
      },
    );

    it('accepts a malformed body as `ignored` — never a 4xx retry storm', async () => {
      // A non-2xx here makes Opsgenie retry and eventually disable the
      // integration outright, so "odd body" must not look like "try again".
      for (const body of [{}, { action: 'Create' }, [], 'not-json-shaped']) {
        const res = await deliver(body);
        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'ignored' });
      }
    });

    it('refuses a missing or wrong secret identically, and opens nothing', async () => {
      const before = await incidentCount();

      const missing = await request(server)
        .post('/triggers/opsgenie')
        .send(payload('Create', 'og-alert-unauth-0001'));
      const wrong = await request(server)
        .post('/triggers/opsgenie')
        .set(OPSGENIE_SECRET_HEADER, 'not-the-secret')
        .send(payload('Create', 'og-alert-unauth-0002'));

      expect(missing.status).toBe(401);
      expect(wrong.status).toBe(401);
      // Byte-identical (FR-003): a differing body is an oracle telling a prober
      // which half of the credential it got right.
      expect(missing.body).toEqual({ error: 'unauthorized' });
      expect(wrong.body).toEqual(missing.body);
      expect(await incidentCount()).toBe(before);
    });
  });

  // ─── T022 / #400 ────────────────────────────────────────────────────────────
  describe('T022 (US3) — every rejection cause is byte-identical (FR-003/SC-003)', () => {
    // The requirement is NOT "all three are 401". It is that a prober who can
    // send arbitrary requests learns nothing from the difference between them:
    // no rejection may act as an oracle for which check failed, and therefore
    // for which organizations exist or which have configured Opsgenie at all.
    // So every assertion below is a comparison BETWEEN responses, not three
    // independent "is it a 401?" checks — the latter passes happily on the day
    // someone helpfully adds `{"error":"unauthorized","reason":"unknown_org"}`.
    //
    // ── RECORDED DIVERGENCE from this task's acceptance criteria ──────────────
    // Issue #400 enumerates the third cause as "a secret valid for a DIFFERENT
    // organization". On this route that is not a rejection at all, and asserting
    // a 401 for it would be asserting a bug.
    //
    // `POST /triggers/opsgenie` carries no slug — unlike its PagerDuty sibling
    // `POST /triggers/pagerduty/:slug`, which the criteria appear to generalize
    // from. The guard resolves the tenant FROM the presented secret (one indexed
    // lookup on `opsgenieWebhookSecretHash`), which is precisely what binds a
    // secret to exactly one tenant and makes cross-tenant action impossible —
    // `opsgenie-webhook.guard.ts`'s own header says so. Another organization's
    // secret therefore authenticates AS that organization, correctly, and its
    // alert opens a room over there.
    //
    // Both halves of the intent are still covered, and neither is weaker than
    // what was asked for:
    //
    //   * The THREE genuine rejection causes are exercised together and compared
    //     deep-equal. They are the guard's three rejection reasons and the
    //     contract's own row ("missing/wrong/unmatched secret"): a missing
    //     header (`missing_secret`), an over-long header (`malformed_secret`),
    //     and a well-formed secret matching no organization (`secret_invalid`) —
    //     which IS spec.md's "unknown org" case in SC-003, and the one the
    //     original third cause was reaching for.
    //   * The cross-tenant worry behind the original wording is tested directly
    //     in the last case: org B's secret is proved to reach only org B.
    const OTHER_SLUG = 'opsgenie-ingest-other-org';
    let otherToken: string;
    let otherSecret: string;

    beforeAll(async () => {
      // A second, fully real organization — its own owner, its own issued
      // secret, through the same admin route. Nothing here writes a hash into
      // the column directly, so this also proves two organizations can hold two
      // Opsgenie secrets at once without either resolving to the other.
      otherToken = await onboardUser(
        stack.app,
        'opsgenie-ingest-other-owner@example.com',
      );
      await request(server)
        .post('/onboarding/organizations')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Opsgenie Ingest Other Org', slug: OTHER_SLUG })
        .expect(201);

      const issued = await request(server)
        .post(`/o/${OTHER_SLUG}/triggers/opsgenie-secret`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200);
      otherSecret = issued.body.secret as string;
      expect(otherSecret).toEqual(expect.any(String));
      expect(otherSecret).not.toBe(secret);
    }, 60_000);

    /** One delivery per rejection cause, all aimed at the same route. */
    function rejections() {
      const body = payload('Create', 'og-alert-t022-0001');
      return Promise.all([
        // (a) no secret header at all — the guard's `missing_secret`.
        request(server).post('/triggers/opsgenie').send(body),
        // (b) a well-formed secret belonging to no organization — the guard's
        // `secret_invalid`, i.e. spec.md SC-003's "unknown org". A 64-char hex
        // string so it is shaped exactly like a real issued secret and is
        // distinguishable from (c) only by what the lookup finds.
        request(server)
          .post('/triggers/opsgenie')
          .set(OPSGENIE_SECRET_HEADER, 'f'.repeat(64))
          .send(body),
        // (c) a header past MAX_SECRET_HEADER_LENGTH — the guard's
        // `malformed_secret`, refused before it is ever hashed. This is the
        // cause most likely to leak: it is the one rejection that happens on a
        // different code path, two steps earlier, and never touches Postgres.
        request(server)
          .post('/triggers/opsgenie')
          .set(OPSGENIE_SECRET_HEADER, 'a'.repeat(5000))
          .send(body),
      ]);
    }

    it('returns the SAME status and the SAME body for all three causes', async () => {
      const [missing, unmatched, malformed] = await rejections();

      // Deep equality across the set, not three separate 401 assertions.
      const statuses = new Set([
        missing.status,
        unmatched.status,
        malformed.status,
      ]);
      expect(statuses).toEqual(new Set([401]));

      expect(unmatched.body).toEqual(missing.body);
      expect(malformed.body).toEqual(missing.body);
      // …and the shared value is the contract's, so "all three identical" can
      // never be satisfied by all three drifting together.
      expect(missing.body).toEqual({ error: 'unauthorized' });
    });

    it('returns the same header shape and the same byte count for all three', async () => {
      const [missing, unmatched, malformed] = await rejections();

      // Header NAMES, sorted: a reason-revealing header (`x-rejection-reason`,
      // `www-authenticate` varying by cause, …) shows up here even when the
      // body is identical. Volatile per-response values are dropped by name —
      // they carry no information about which check failed.
      const VOLATILE = new Set(['date', 'etag', 'x-request-id', 'traceparent']);
      const shape = (res: request.Response) =>
        Object.keys(res.headers)
          .map((h) => h.toLowerCase())
          .filter((h) => !VOLATILE.has(h))
          .sort();

      expect(shape(unmatched)).toEqual(shape(missing));
      expect(shape(malformed)).toEqual(shape(missing));

      // `content-length` is the byte-identity claim itself: two bodies that
      // deep-equal as JSON but serialize to different lengths are not
      // byte-identical, and the difference is measurable from outside.
      expect(unmatched.headers['content-length']).toBe(
        missing.headers['content-length'],
      );
      expect(malformed.headers['content-length']).toBe(
        missing.headers['content-length'],
      );
      expect(unmatched.headers['content-type']).toBe(
        missing.headers['content-type'],
      );
      expect(malformed.headers['content-type']).toBe(
        missing.headers['content-type'],
      );
    });

    it('opens nothing in any organization', async () => {
      const before = await incidentCount();
      const otherBefore = await incidentCountFor(OTHER_SLUG, otherToken);

      await rejections();

      expect(await incidentCount()).toBe(before);
      expect(await incidentCountFor(OTHER_SLUG, otherToken)).toBe(otherBefore);
    });

    it("binds a valid secret to ITS OWN organization — org B's alert never lands in org A", async () => {
      // The divergence recorded in this block's header, tested rather than
      // asserted in prose. Org B's secret is valid, so it authenticates — the
      // question that matters is WHERE its incident goes.
      const before = await incidentCount();
      const otherBefore = await incidentCountFor(OTHER_SLUG, otherToken);

      const res = await request(server)
        .post('/triggers/opsgenie')
        .set(OPSGENIE_SECRET_HEADER, otherSecret)
        .send(payload('Create', 'og-alert-t022-cross-tenant'));

      expect(res.status).toBe(202);
      expect(res.body.outcome).toBe('opened');

      // The room exists in org B and org A's own count is unchanged — the
      // tenant came from the secret, never from the payload.
      expect(await incidentCountFor(OTHER_SLUG, otherToken)).toBe(
        otherBefore + 1,
      );
      expect(await incidentCount()).toBe(before);

      // Named, not just counted: the new room is org B's and appears in no
      // listing of org A's.
      const incidentId = res.body.incidentId as string;
      expect(await incidentIdsFor(OTHER_SLUG, otherToken)).toContain(incidentId);
      expect(await incidentIdsFor(SLUG, ownerToken)).not.toContain(incidentId);

      // DELIBERATELY NOT ASSERTED: that org A's owner gets a 404 fetching this
      // incident by id through org A's slug. That refusal is RLS's, and this
      // suite's Postgres connection is the SUPERUSER one — superusers are
      // exempt from RLS, so the assertion would be testing the harness, not the
      // product, and would pass or fail for reasons unrelated to this route.
      // `libs/persistence/test/rls.integration-spec.ts` is where that boundary
      // is proved, on a connection that deliberately drops to `landfall_app`.
      // What IS provable here — and is what this task is about — is that the
      // tenant was resolved from the secret and the write landed in exactly one
      // organization.
    });
  });

  /** Incident ids for an arbitrary org, as that org's own member sees them. */
  async function incidentIdsFor(slug: string, token: string): Promise<string[]> {
    const res = await request(server)
      .get(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (res.body as { items: { id: string }[] }).items.map((i) => i.id);
  }

  /** Incident count for an arbitrary org, as that org's own member sees it. */
  async function incidentCountFor(slug: string, token: string): Promise<number> {
    return (await incidentIdsFor(slug, token)).length;
  }
});
