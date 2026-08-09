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
import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Prisma, type PrismaService } from '@landfall/persistence';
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

// ─── T023 / #401 support: measuring what a refused delivery costs ────────────
//
// Everything below exists so the block near the bottom of this file can make a
// COUNTING claim about the real client rather than a stubbed one. It is defined
// at module scope, away from the suite's own helpers, because it is machinery
// rather than vocabulary — nothing else in this file should reach for it.

/**
 * Property names Jest, Nest and the promise machinery probe on any object they
 * are handed. Resolving them to a recording wrapper would make the container's
 * own bookkeeping look like database traffic and quietly inflate every count.
 */
const NOT_A_QUERY: ReadonlySet<string> = new Set([
  'then',
  'catch',
  'finally',
  'constructor',
  'toJSON',
  'toString',
]);

/** Client escapes that reach Postgres without passing through a model delegate. */
const RAW_CLIENT_CALLS = [
  '$queryRaw',
  '$queryRawUnsafe',
  '$executeRaw',
  '$executeRawUnsafe',
  '$transaction',
] as const;

/** A recording installed over a live client; `restore()` puts it back. */
interface PrismaRecorder {
  readonly calls: string[];
  restore(): void;
}

/**
 * Records every database access made through the app's OWN `PrismaService` for
 * as long as it is installed.
 *
 * WHY IT WRAPS THE LIVE CLIENT INSTEAD OF INJECTING A DOUBLE. Tasks #430/#431
 * already price this guard against a Prisma double resolved from a standalone
 * injector (`opsgenie-webhook.guard.spec.ts`). A double can only report the
 * calls the guard itself makes — it cannot see a query added by anything ELSE
 * on the path from the socket to the guard (a global guard, a middleware, an
 * interceptor, a lazily-resolved provider). This wraps the one client the whole
 * application shares, so a query from any of them is recorded too.
 *
 * WHY IT ENUMERATES `Prisma.ModelName` RATHER THAN SPYING ON ONE METHOD.
 * `expect(organization.findFirst).not.toHaveBeenCalled()` proves only that the
 * one query the test author thought of did not run. FR-006's claim is "zero",
 * so a NEW read added ahead of the secret check has to fail this without anyone
 * remembering to spy on it — and has to NAME itself in the diff when it does.
 *
 * Model delegates are stable, configurable own properties of the client, so
 * shadowing them with `defineProperty` and writing the originals back is a
 * complete, reversible install — no reference held elsewhere can route around
 * it, and nothing survives `restore()`.
 */
function recordPrismaCalls(prisma: PrismaService): PrismaRecorder {
  const calls: string[] = [];
  const client = prisma as unknown as Record<string, unknown>;
  const undo: (() => void)[] = [];

  const shadow = (key: string, replacement: unknown): void => {
    const original = client[key];
    const define = (value: unknown) =>
      Object.defineProperty(client, key, {
        value,
        writable: true,
        configurable: true,
        enumerable: false,
      });
    define(replacement);
    undo.push(() => define(original));
  };

  for (const modelName of Object.values(Prisma.ModelName)) {
    const key = modelName.charAt(0).toLowerCase() + modelName.slice(1);
    const delegate = client[key];
    if (typeof delegate !== 'object' || delegate === null) continue;

    shadow(
      key,
      new Proxy(delegate as Record<string, unknown>, {
        get(target, property) {
          const value: unknown = Reflect.get(target, property);
          if (
            typeof property !== 'string' ||
            typeof value !== 'function' ||
            NOT_A_QUERY.has(property)
          ) {
            return value;
          }
          return (...args: unknown[]) => {
            calls.push(`${key}.${property}`);
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      }),
    );
  }

  for (const key of RAW_CLIENT_CALLS) {
    const original = client[key];
    if (typeof original !== 'function') continue;
    const fn = original as (...a: unknown[]) => unknown;
    shadow(key, (...args: unknown[]) => {
      calls.push(key);
      return fn.apply(prisma, args);
    });
  }

  return {
    calls,
    restore: () => {
      while (undo.length > 0) undo.pop()?.();
    },
  };
}

/**
 * Stops every registered `@Cron` sweep and returns the function that restarts
 * them.
 *
 * The application under test really does schedule background work (the edge
 * provisional sweep every ten minutes, the SLO evaluator every five, the voice
 * retention sweep hourly), and those sweeps talk to the same Postgres through
 * the same client. A tick landing inside a recording window would add database
 * calls that have nothing to do with the request being measured, and a "costs
 * zero" assertion would fail perhaps one run in a hundred for a reason no one
 * could reproduce. Quiescing them makes the measurement deterministic instead
 * of merely probable — a flaky security assertion gets muted, and a muted
 * assertion protects nothing.
 */
function pauseScheduledSweeps(app: INestApplication): () => void {
  let registry: SchedulerRegistry;
  try {
    registry = app.get(SchedulerRegistry, { strict: false });
  } catch {
    // No scheduler in this composition — nothing to quiesce, and nothing to
    // restore. Deliberately not a failure: this helper exists to remove noise,
    // not to assert that the noise sources are present.
    return () => undefined;
  }

  const jobs = [...registry.getCronJobs().values()];
  for (const job of jobs) job.stop();
  return () => {
    for (const job of jobs) job.start();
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

  // ─── T023 / #401 ──────────────────────────────────────────────────────────
  describe('T023 (US3) — a refused delivery is priced before Postgres (SC-004)', () => {
    // SC-004: "Every one of a burst of unauthenticated requests is rejected
    // before any database query executes." The word doing the work there is
    // BURST, and getting it right is the whole reason this block is shaped the
    // way it is.
    //
    // ── WHY "ZERO" IS A CLAIM ABOUT THE BURST, NOT ABOUT EVERY SINGLE REQUEST ─
    // `WebhookRejectionAudit` aggregates: the FIRST refusal for a given
    // (source, ip, reason) inside a one-minute window flushes one audit record,
    // and every refusal after it only increments a counter in memory. That
    // flush is a database write, on purpose — it is what keeps probing visible
    // as a pattern. So "a rejection costs zero queries" is false of the first
    // one and true of all the rest, and a test asserting a flat zero would be
    // asserting the absence of the brake this endpoint is supposed to have.
    //
    // The two costs are therefore measured separately:
    //
    //   * the COLD delivery (bucket empty) — whatever it spends, it must never
    //     be the guard's `organization` lookup;
    //   * the WARM burst (bucket flushed) — literally zero database calls, which
    //     is the steady state an actual flood runs in.
    //
    // ── HOW WARM AND COLD ARE CONTROLLED ─────────────────────────────────────
    // The aggregation key includes the source IP, and the guard reads
    // `x-forwarded-for` ahead of the socket address. Every test below therefore
    // claims its own address, which makes its bucket state a property of the
    // test rather than of the order the file happens to run in — and stops the
    // unauthenticated deliveries in the block below from warming a bucket this
    // block is relying on being cold.
    //
    // ── WHAT THIS ADDS OVER THE UNIT TESTS (#430/#431) ────────────────────────
    // Those resolve the guard from a standalone injector against a Prisma
    // double, which can only report the queries the guard itself makes. This
    // runs the real HTTP pipeline — global throttler, route guard, aggregating
    // audit, real client, real Postgres — and records every access through the
    // client the whole application shares. It is the difference between "the
    // guard asks for nothing" and "nothing on the path to the guard asks for
    // anything either".
    //
    // ── ON BURST SIZE ─────────────────────────────────────────────────────────
    // Three, deliberately. `POST /triggers/opsgenie` carries a 60/minute
    // throttle that every delivery in this FILE shares, and a burst big enough
    // to be impressive here would start failing its neighbours with 429s. Three
    // is enough to distinguish "per-request cost" from "one-off cost", which is
    // the only thing the size has to establish.
    let resumeSweeps: () => void;

    beforeAll(() => {
      resumeSweeps = pauseScheduledSweeps(stack.app);
    });

    afterAll(() => {
      resumeSweeps?.();
    });

    /** A 64-hex secret shaped exactly like an issued one, belonging to nobody. */
    const UNKNOWN_SECRET = 'f'.repeat(64);

    /** One unauthenticated delivery, attributed to a chosen source address. */
    function probe(sourceIp: string, secret?: string) {
      const pending = request(server)
        .post('/triggers/opsgenie')
        .set('X-Forwarded-For', sourceIp);
      if (secret !== undefined) pending.set(OPSGENIE_SECRET_HEADER, secret);
      return pending.send(payload('Create', 'og-alert-t023-0001'));
    }

    /** Runs `fn` with every access through the app's own client recorded. */
    async function recording(fn: () => Promise<void>): Promise<string[]> {
      const recorder = recordPrismaCalls(stack.prisma);
      try {
        await fn();
      } finally {
        // `finally`, so a failed expectation inside `fn` cannot leave a
        // recording proxy installed on the client every later test shares.
        recorder.restore();
      }
      return recorder.calls;
    }

    it('never performs the organization lookup for a missing secret header', async () => {
      // A cold bucket: nothing has been refused from this address, so this
      // delivery is the one that flushes an audit record. Even so, the guard's
      // own database access — the hash→organization lookup — must not happen,
      // because the header failed a pure-string check two steps earlier.
      const calls = await recording(async () => {
        const res = await probe('198.51.100.23');
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: 'unauthorized' });
      });

      expect(calls.filter((call) => call.startsWith('organization.'))).toEqual(
        [],
      );
    });

    it('costs literally ZERO database calls for every delivery in a burst', async () => {
      const ip = '198.51.100.24';
      // Flush this bucket's one aggregated record first, so what the burst
      // measures is the steady state, not the one-off write.
      await probe(ip);

      const calls = await recording(async () => {
        const responses = await Promise.all([probe(ip), probe(ip), probe(ip)]);
        for (const res of responses) {
          // Asserted, not assumed: a 429 from the shared route throttle would
          // otherwise pass this test for entirely the wrong reason — nothing
          // reaches the database when nothing reaches the handler.
          expect(res.status).toBe(401);
          expect(res.body).toEqual({ error: 'unauthorized' });
        }
      });

      // The claim in full: not "not that one query", but nothing at all.
      expect(calls).toEqual([]);
    });

    it('spends EXACTLY ONE lookup on a well-formed secret matching no organization', async () => {
      // This is also the CONTROL for the assertion above. `toEqual([])` is only
      // evidence if the recorder can see a query when there is one to see; if
      // this test ever stops recording `organization.findFirst`, the zero above
      // means nothing and both fail together.
      const ip = '198.51.100.25';
      await probe(ip, UNKNOWN_SECRET);

      const calls = await recording(async () => {
        const res = await probe(ip, UNKNOWN_SECRET);
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: 'unauthorized' });
      });

      // Every structural check passed, so the lookup is genuinely unavoidable:
      // with a per-tenant secret nothing can know which organization is being
      // addressed until the hash resolves it. One read is the honest floor —
      // and `toEqual` on the whole sequence is what pins it as the CEILING too,
      // failing on a second read, a retry, or an audit INSERT added after it.
      expect(calls).toEqual(['organization.findFirst']);
    });

    it('opens nothing while being probed', async () => {
      const before = await incidentCount();
      await probe('198.51.100.26');
      await probe('198.51.100.26', UNKNOWN_SECRET);
      expect(await incidentCount()).toBe(before);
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
});
