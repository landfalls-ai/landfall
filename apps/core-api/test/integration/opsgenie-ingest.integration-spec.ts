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
//
// The file grew past US1 as later tasks landed: the T021-T024 blocks below
// cover US3's hardening, and T019 covers the half of US2 that needs no
// dispatch — an Acknowledge/Close for an alert with no link (FR-007), which is
// `ignored` today and stays `ignored` after US2's dispatch (#396/T020) lands.
// T021b (#399) covers the other half of US2's redelivery story: a Create that
// arrives twice is already safe by T011's attach-not-duplicate path, but an
// Acknowledge/Close that arrives twice has a different mechanism entirely — an
// idempotent append-skip keyed on the action itself (#398/T021a, FR-011).
// Which success criterion each of those blocks is
// evidence FOR — and the two places spec.md's wording does not match what the
// shipped design actually guarantees — is recorded once, in
// `src/triggers/opsgenie-webhook.guard.ts`'s "SUCCESS-CRITERIA COVERAGE"
// header (T030/#408), rather than restated per block here. Note in particular
// that nothing in this file runs on a PR: `integration` is
// `workflow_dispatch`-only on both `dev` and `main`.

import request from 'supertest';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RedisThrottlerStorage } from '../../src/rate-limit/redis-throttler-storage';
import { Prisma, type PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { OPSGENIE_SECRET_HEADER } from '../../src/triggers/opsgenie-webhook.guard';
import { assertUniformRejection } from './support/uniform-rejection';

/**
 * Issue #1162: `POST /triggers/opsgenie` carries a 60/minute route throttle,
 * and — with no `trust proxy` configured — the default ThrottlerGuard tracker
 * is the SOCKET address, so every supertest delivery in this file shares one
 * bucket regardless of `X-Forwarded-For` (which only the guard's own audit
 * aggregation reads). The file has grown well past 60 requests, so whichever
 * blocks happen to run last start drawing 429s for reasons of file ORDER, not
 * behavior. Draining the throttle bucket between blocks keeps each block's
 * verdicts about its own requests. Test-side only — the route's production
 * throttle is untouched, and T023's cold/warm cost accounting is unaffected
 * (its buckets are the guard's own, keyed by X-Forwarded-For).
 *
 * Hardening pass (issue #170): the throttler storage is now Redis-backed
 * (`RedisThrottlerStorage`), which has no `.storage` Map to `.clear()` — each
 * booted app instance already gets its own random namespace under
 * `NODE_ENV=test`, so draining is now "delete every key under THIS instance's
 * own namespace".
 */
async function drainRouteThrottle(app: INestApplication): Promise<void> {
  const storage = app.get<RedisThrottlerStorage>(ThrottlerStorage as never, { strict: false });
  await storage.clearNamespace();
}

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

/**
 * Waits until the application's own asynchronous aftermath of the tests ABOVE
 * has finished touching the database.
 *
 * `pauseScheduledSweeps` stops the `@Cron` sweeps, but the noisiest background
 * writer in this application is not a cron at all: `OutboxRelayWorker` is a
 * plain 1-second `setInterval` that publishes committed events to NATS, and the
 * consumers it wakes (the chat-reactive agent, the org-memory listeners, the
 * on-call channel mirror) each resolve their organization and open a
 * `withTenant` transaction. That is `organization.findUnique`, `$transaction`
 * and `$executeRaw` arriving on the shared client from work no request in this
 * block asked for.
 *
 * Found by #406, running quickstart.md's suite command end to end: T023's
 * exact-sequence assertions passed in isolation and failed in the whole-file
 * run — and then passed on a re-run of that same whole file. A test that is
 * right half the time is not evidence, so the window is quieted rather than the
 * assertions weakened. Filtering these call names out instead would have gutted
 * the block: `$transaction`/`$executeRaw` on a refused delivery is precisely
 * the regression `toEqual([])` exists to catch.
 *
 * Draining is safe to do once, in `beforeAll`: every delivery T023 makes is
 * unauthenticated, so the block itself commits nothing and wakes nobody.
 */
async function settleBackgroundWork(stack: IntegrationStack): Promise<void> {
  const RELAY_INTERVAL_MS = 1_000;
  const deadline = Date.now() + 30_000;

  // Poll rather than sleep-once: a consumer can append events of its own, so
  // "nothing pending" has to hold after the cascade, not before it.
  for (;;) {
    const pending = await stack.prisma.outboxEvent.count({
      where: { publishedAt: null },
    });
    if (pending === 0) break;
    if (Date.now() > deadline) {
      throw new Error(
        `outbox still has ${pending} unpublished event(s) after 30s — the relay is not draining`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, RELAY_INTERVAL_MS / 2));
  }

  // Published is not consumed. One more relay interval, plus margin, gives the
  // NATS consumers woken by the final batch time to finish their own writes.
  await new Promise((resolve) => setTimeout(resolve, RELAY_INTERVAL_MS * 2));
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

  // ─── T017 / #393 ──────────────────────────────────────────────────────────
  describe('T017 (US2) — an Acknowledge for a LINKED alert is recorded on that room', () => {
    // FR-006, the half of US2 that writes. The unlinked half (FR-007) is
    // T019's, and the two are deliberately separate blocks: they are different
    // permanent contracts that happen to share a route, and folding them
    // together is how a change to one silently rewrites the other.
    //
    // The dispatch under test landed in #396/T020. This block was written to
    // the contract rather than to that implementation, so it is the thing that
    // would notice if the dispatch regressed to the `ignored` arm it replaced.
    //
    // WHY IT ASSERTS THE PAYLOAD AND NOT ONLY THE EVENT TYPE. `actionAt` is
    // OPSGENIE's timestamp, not our receipt time, and that distinction is the
    // whole basis of #398's redelivery de-dup: a redelivered Acknowledge
    // carries the same `actionAt`, which is what lets a later reader tell
    // "acknowledged twice" from "one acknowledgement delivered twice". An
    // implementation that stamped `Date.now()` here would look correct in every
    // type-only assertion and would quietly destroy that distinction — so the
    // delivery below carries an explicit `updatedAt` and the test insists it
    // comes back out.
    const ALERT = 'og-alert-t017-0001';
    /** Opsgenie's own action timestamp, deliberately not "now". */
    const ACTION_AT = '2026-08-07T10:15:00.000Z';

    let incidentId: string;
    let seedTimeline: TimelineEvent[];

    beforeAll(async () => {
      const created = await deliver(payload('Create', ALERT));
      expect(created.status).toBe(202);
      expect(created.body.outcome).toBe('opened');
      incidentId = created.body.incidentId as string;
      seedTimeline = await timeline(incidentId);
    });

    it('answers 202 {outcome:"recorded", incidentId} for the Create\'d room', async () => {
      const before = await incidentCount();

      const res = await deliver(
        payload('Acknowledge', ALERT, { updatedAt: ACTION_AT }),
      );

      expect(res.status).toBe(202);
      // Exact equality: `recorded` names the room the alert was already linked
      // to. A second incident id here would mean the Acknowledge went somewhere
      // of its own, which is the FR-006 failure this whole story exists to
      // prevent on the Create path and must not reappear on this one.
      expect(res.body).toEqual({ outcome: 'recorded', incidentId });
      // "MUST NOT create a new incident" — asserted on the same delivery that
      // produced the answer above, not on a separate one.
      expect(await incidentCount()).toBe(before);
    });

    it('appends exactly one `opsgenie.alert.acknowledged`, carrying Opsgenie\'s own timestamp', async () => {
      const after = await timeline(incidentId);

      const acknowledged = after.filter(
        (e) => e.type === 'opsgenie.alert.acknowledged',
      );
      expect(acknowledged).toHaveLength(1);
      // The frozen `OpsgenieAlertActionPayloadSchema` shape, exactly — no more
      // fields and no fewer. `toEqual` rather than `toMatchObject` because a
      // payload that quietly grew a field is a contract change that should have
      // to announce itself in this diff.
      expect(acknowledged[0].payload).toEqual({
        opsgenieAlertId: ALERT,
        actionAt: ACTION_AT,
      });

      // It APPENDED — the seed events are still there, in order, untouched.
      // A "record" implemented as a rewrite would pass a count-of-one check.
      expect(after.slice(0, seedTimeline.length)).toEqual(seedTimeline);
      expect(after.map((e) => e.type)).toEqual([
        'incident.triggered',
        'severity.proposed',
        'opsgenie.alert.acknowledged',
      ]);
    });

    it('records against the linked room only — no OTHER room is touched', async () => {
      // The bug this catches is a link lookup that resolves to "an" incident
      // rather than "the" one. By now the suite has opened several rooms in
      // this organization, so a wrong answer has somewhere to land, and a test
      // that only ever read the room it expected would never see it.
      //
      // Its own pair of alerts, so it neither depends on nor disturbs the two
      // cases above — which matters more than usual here, because there is no
      // de-duplication yet (#398/FR-011) and a stray second Acknowledge for
      // `ALERT` would append a second event and break the count above.
      const target = await deliver(payload('Create', 'og-alert-t017-target'));
      const bystander = await deliver(
        payload('Create', 'og-alert-t017-bystander'),
      );
      const targetId = target.body.incidentId as string;
      const bystanderId = bystander.body.incidentId as string;
      expect(targetId).not.toBe(bystanderId);

      const targetBefore = await timeline(targetId);
      const bystanderBefore = await timeline(bystanderId);

      const res = await deliver(
        payload('Acknowledge', 'og-alert-t017-target', { updatedAt: ACTION_AT }),
      );

      expect(res.body).toEqual({ outcome: 'recorded', incidentId: targetId });
      expect(await timeline(targetId)).toHaveLength(targetBefore.length + 1);
      expect(await timeline(bystanderId)).toEqual(bystanderBefore);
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

  // ─── T018 / #394 ──────────────────────────────────────────────────────────
  describe('T018 (US2) — a Close is recorded and NEVER moves the incident\'s status', () => {
    // Two requirements in one block because they are one delivery: FR-006 says
    // the Close appends to the linked room, FR-008 says it must not resolve it.
    //
    // FR-008 is the one worth being exact about. "Opsgenie closed its alert" is
    // a fact about OPSGENIE. Whether the war room is resolved is a human's
    // decision (Principle V), and a Close that quietly resolved the incident
    // would close a room over people still working in it — the most damaging
    // way this route could fail, and the least visible, because everything
    // about it looks like success.
    //
    // WHY IT READS THE STATUS THROUGH TWO SURFACES AND ALSO CHECKS THE
    // TIMELINE. They fail differently, and any one of them alone leaves a hole:
    //
    //   * the projected fold (`GET /:id/state`) is what a replay produces, so it
    //     catches a `status.changed` appended to the timeline;
    //   * the denormalized `incidents.status` column is what the room list and
    //     every UI actually read, so it catches a direct write to the read model
    //     that never went through an event — invisible to the fold;
    //   * "no `status.changed` event exists on this timeline at all" is the
    //     structural version of the same claim, and it is the one that still
    //     fails if some future status vocabulary made `closed` and the incident's
    //     prior status compare equal by accident.
    const ALERT = 'og-alert-t018-0001';
    /** Opsgenie's own action timestamp, deliberately not "now". */
    const ACTION_AT = '2026-08-07T11:30:00.000Z';

    let incidentId: string;
    let seedTimeline: TimelineEvent[];
    let statusBefore: string | null;
    let columnBefore: string | null;

    /** The incident's status as the event fold computes it. */
    async function projectedStatus(id: string): Promise<string | null> {
      const res = await request(server)
        .get(`/o/${SLUG}/incidents/${id}/state`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      // The state endpoint wraps the projection as { state: {...} } — the same
      // unwrap edge-provisional's helper performs (this test was born reading
      // res.body.status and failed from its first run; integration is
      // dispatch-only so nothing caught it at merge).
      const body = res.body as { state?: { status?: string | null }; status?: string | null };
      return (body.state ?? body).status ?? null;
    }

    /** The denormalized read-model column the room list serves from. */
    async function storedStatus(id: string): Promise<string | null> {
      const row = await stack.prisma.incident.findUnique({
        where: { id },
        select: { status: true },
      });
      return row?.status ?? null;
    }

    beforeAll(async () => {
      const created = await deliver(payload('Create', ALERT));
      expect(created.status).toBe(202);
      expect(created.body.outcome).toBe('opened');
      incidentId = created.body.incidentId as string;

      seedTimeline = await timeline(incidentId);
      statusBefore = await projectedStatus(incidentId);
      columnBefore = await storedStatus(incidentId);

      // Guards the assertions below against passing vacuously. If a
      // trigger-opened incident ever projected `null` again — the feature-002
      // defect feature 040 repaired — "identical before and after" would be
      // `null === null` and would hold no matter what the Close did.
      expect(statusBefore).toBe('open');
      expect(columnBefore).toBe('open');
    });

    it('answers 202 {outcome:"recorded", incidentId} and opens no second room', async () => {
      const before = await incidentCount();

      const res = await deliver(payload('Close', ALERT, { updatedAt: ACTION_AT }));

      expect(res.status).toBe(202);
      expect(res.body).toEqual({ outcome: 'recorded', incidentId });
      expect(await incidentCount()).toBe(before);
    });

    it('appends exactly one `opsgenie.alert.closed`, carrying Opsgenie\'s own timestamp', async () => {
      const after = await timeline(incidentId);

      const closed = after.filter((e) => e.type === 'opsgenie.alert.closed');
      expect(closed).toHaveLength(1);
      // The frozen `OpsgenieAlertActionPayloadSchema` shape, exactly — and
      // `actionAt` is what Opsgenie sent, not our receipt time. `toEqual`
      // rather than `toMatchObject`, so a payload that quietly grew a field has
      // to announce itself in the diff that grew it.
      expect(closed[0].payload).toEqual({
        opsgenieAlertId: ALERT,
        actionAt: ACTION_AT,
      });

      expect(after.slice(0, seedTimeline.length)).toEqual(seedTimeline);
      expect(after.map((e) => e.type)).toEqual([
        'incident.triggered',
        'severity.proposed',
        'opsgenie.alert.closed',
      ]);
    });

    it('leaves the incident\'s own status untouched — FR-008, the direct assertion', async () => {
      expect(await projectedStatus(incidentId)).toBe(statusBefore);
      expect(await storedStatus(incidentId)).toBe(columnBefore);

      // And structurally: resolution arrives ONLY as an explicit
      // `status.changed` append, so the absence of one is the absence of a
      // resolution — however the status vocabulary later changes.
      const after = await timeline(incidentId);
      expect(after.filter((e) => e.type === 'status.changed')).toEqual([]);
    });

    it('records a Close for a room a human already resolved, and leaves it resolved', async () => {
      // The other direction of the same requirement, and the one that says what
      // `recordAction` deliberately does NOT consult: whether the room is still
      // open. An Acknowledge or Close arriving after someone declared the
      // incident handled is still a true fact about that alert — dropping it
      // would lose the record of an alert that kept firing — but it must not
      // reach for the status field on the way past either.
      const ALERT_RESOLVED = 'og-alert-t018-resolved';
      const created = await deliver(payload('Create', ALERT_RESOLVED));
      const resolvedId = created.body.incidentId as string;
      await resolve(resolvedId);
      expect(await projectedStatus(resolvedId)).toBe('resolved');

      const res = await deliver(
        payload('Close', ALERT_RESOLVED, { updatedAt: ACTION_AT }),
      );

      expect(res.body).toEqual({ outcome: 'recorded', incidentId: resolvedId });
      expect(await projectedStatus(resolvedId)).toBe('resolved');
      expect(await storedStatus(resolvedId)).toBe('resolved');
      expect(
        (await timeline(resolvedId)).filter(
          (e) => e.type === 'opsgenie.alert.closed',
        ),
      ).toHaveLength(1);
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

    beforeAll(async () => {
      resumeSweeps = pauseScheduledSweeps(stack.app);
      // …and the un-scheduled background writers the blocks above left running.
      await settleBackgroundWork(stack);
    }, 60_000);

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
      // The outbox dispatcher is a BACKGROUND writer on the shared client — it
      // interleaves into any window on its own schedule, and its updates are
      // not per-request guard I/O, which is the only thing these counts price.
      // Without this filter the two exact-sequence assertions below flake on
      // whether a dispatch tick landed inside the window.
      return recorder.calls.filter((c) => !c.startsWith('outboxEvent.'));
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

  // ─── T019 / #395 ──────────────────────────────────────────────────────────
  describe('T019 (US2) — Ack/Close for an alert Landfall has no link for is accepted and ignored', () => {
    // FR-007 and the spec's "out-of-order delivery" edge case, on the real
    // route. Opsgenie does not promise ordering and a webhook integration can
    // be wired up mid-flight, so an `Acknowledge` or `Close` arriving BEFORE —
    // or entirely WITHOUT — a matching `Create` is ordinary traffic, not a
    // fault. The required answer is `202 {outcome:"ignored"}`: accepted, so
    // Opsgenie does not retry and eventually disable the integration, and
    // recorded as nothing, because there is no room to record it against.
    //
    // WHY THIS BLOCK IS FORWARD-COMPATIBLE WITH #396/T020, and the `it.each`
    // further down this file is not. That case bundles Acknowledge/Close in
    // with the permanently-unhandled action values and asserts `ignored` for
    // all of them — true only until US2's dispatch lands, at which point the
    // LINKED half becomes `recorded` and that case has to be rewritten. This
    // block asserts the half that never changes: FR-007 makes "no link" →
    // `ignored` the permanent contract, and #396's dispatch is reached only
    // once a link is found. Nothing here should need editing when it lands.
    //
    // WHY IT COUNTS ROWS RATHER THAN READING ONE INCIDENT'S TIMELINE. The
    // acceptance criterion is "no timeline event is appended anywhere — not
    // just 'not on the wrong incident', genuinely nowhere". A dispatch bug that
    // fell back to *some* incident when the link lookup missed (the most recent
    // one, the first one, one belonging to another organization) would pass
    // every assertion scoped to a room the test already knows about, because
    // the room it wrote to is precisely the one the test did not think to look
    // at. Counting every row in the database before and after is the only shape
    // that has nowhere to hide.
    const UNLINKED_ACK = 'og-alert-t019-unlinked-ack';
    const UNLINKED_CLOSE = 'og-alert-t019-unlinked-close';

    let resumeSweeps: () => void;

    beforeAll(async () => {
      // Same reason T023 quiesces them: a scheduled sweep firing mid-assertion
      // appends events that have nothing to do with the delivery being
      // measured, and a "zero new rows" claim would then fail occasionally for
      // a reason nobody could reproduce. A flaky assertion gets muted, and a
      // muted assertion protects nothing.
      resumeSweeps = pauseScheduledSweeps(stack.app);

      // #1162, same reason as T022/T024: this block makes a dozen deliveries
      // against the 60/min bucket every delivery in this FILE shares, and T011
      // (#427) added four more. A 429 here would fail an assertion about
      // audit-trail content for a reason that is really about file order.
      await drainRouteThrottle(stack.app);
    });

    afterAll(() => {
      resumeSweeps?.();
    });

    /** Every timeline event in the database, across every incident and tenant. */
    const allTimelineEvents = () => stack.prisma.timelineEvent.count();

    /** Every incident in the database, across every tenant. */
    const allIncidents = () => stack.prisma.incident.count();

    it.each([
      ['Acknowledge', UNLINKED_ACK],
      ['Close', UNLINKED_CLOSE],
    ])('answers 202 {outcome:"ignored"} for an unlinked %s', async (action, alertId) => {
      const res = await deliver(payload(action, alertId));

      expect(res.status).toBe(202);
      // Exact equality, not a property check: `incidentId` must NOT appear on
      // an ignored answer. Leaking one would tell an Opsgenie-side caller that
      // some room exists for an alert Landfall has no link for.
      expect(res.body).toEqual({ outcome: 'ignored' });
    });

    it('creates no incident and appends no event ANYWHERE, for either action', async () => {
      const incidentsBefore = await allIncidents();
      const eventsBefore = await allTimelineEvents();
      const orgIncidentsBefore = await incidentCount();

      // Fresh alert ids, so this measurement stands on its own rather than
      // depending on the deliveries the case above already made.
      for (const action of ['Acknowledge', 'Close']) {
        const res = await deliver(
          payload(action, `og-alert-t019-count-${action.toLowerCase()}`),
        );
        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'ignored' });
      }

      expect(await allIncidents()).toBe(incidentsBefore);
      expect(await allTimelineEvents()).toBe(eventsBefore);
      // Belt and braces through the product's own read surface too: a row
      // count proves nothing was written, this proves nothing became visible.
      expect(await incidentCount()).toBe(orgIncidentsBefore);
    });

    it('stays ignored when the same unlinked alert is delivered repeatedly', async () => {
      // Opsgenie retries on its own schedule, and an operator can replay a
      // delivery by hand. Redelivery of an action for an alert with no link
      // must keep costing nothing — not accumulate rows, and not eventually
      // open a room on the Nth attempt.
      const incidentsBefore = await allIncidents();
      const eventsBefore = await allTimelineEvents();

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const res = await deliver(payload('Acknowledge', UNLINKED_ACK));
        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'ignored' });
      }

      expect(await allIncidents()).toBe(incidentsBefore);
      expect(await allTimelineEvents()).toBe(eventsBefore);
    });

    // ─── T011 / #427 ────────────────────────────────────────────────────────
    it('leaves an AUDIT trail for the no-op — accepted is not the same as silent', async () => {
      // The other half of spec 054's edge case, and the half that was missing:
      // "never silently dropped without an audit trail". Every assertion above
      // this one proves nothing was WRITTEN; this one proves the delivery was
      // nonetheless RECORDED, which is what an operator whose Opsgenie
      // subscription omits the `Create` action has to go on. Asserted against
      // the real hash-chained audit table rather than a spy, because the value
      // of this row is that it survives the request that produced it.
      //
      // The action is spelled out here rather than imported from the controller
      // on purpose: `OPSGENIE_ACTION_IGNORED_AUDIT` is what the unit spec proves
      // the controller uses, and this pins the actual string an operator's own
      // audit-log filter has to match. Importing it would let a rename to a name
      // nobody queries pass both.
      const ALERT = 'og-alert-t011-audited-noop';

      const before = await stack.prisma.auditLogEntry.count({
        where: { action: 'opsgenie.action.ignored' },
      });

      const res = await deliver(payload('Acknowledge', ALERT));
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ outcome: 'ignored' });

      const rows = await stack.prisma.auditLogEntry.findMany({
        where: { action: 'opsgenie.action.ignored' },
        orderBy: { occurredAt: 'asc' },
      });
      expect(rows.length).toBe(before + 1);

      const row = rows[rows.length - 1];
      expect(row.actorType).toBe('system');
      expect(row.actorId).toBe('opsgenie');
      // `allowed`: the delivery authenticated and was accepted. Filing ordinary
      // traffic as `denied` would make the log read as a stream of refusals.
      expect(row.outcome).toBe('allowed');
      // Targeted at the ORGANIZATION, never at an incident — there is no
      // incident, which is the entire condition this row records. T016 asserts
      // the complement: no incident-targeted audit action names Opsgenie.
      expect(row.targetType).toBe('organization');
      expect(row.metadata).toMatchObject({
        reason: 'no_linked_alert',
        eventType: 'opsgenie.alert.acknowledged',
        opsgenieAlertId: ALERT,
      });
    });

    it('ignores an unlinked alert even while OTHER alerts hold open rooms', async () => {
      // The weak implementation this guards against is one that answers the
      // unlinked case by reaching for "an" incident rather than "the" incident
      // — indistinguishable from a correct one on an empty database. By this
      // point the suite has opened several rooms in this organization, so the
      // lookup genuinely has candidates to wrongly settle on.
      expect(await incidentCount()).toBeGreaterThan(0);

      const eventsBefore = await allTimelineEvents();

      const res = await deliver(payload('Close', 'og-alert-t019-among-rooms'));

      expect(res.status).toBe(202);
      expect(res.body).toEqual({ outcome: 'ignored' });
      expect(await allTimelineEvents()).toBe(eventsBefore);
    });

    it('writes NO such row when the alert IS linked — the row means "nothing was done"', async () => {
      // A counted signal is only worth counting if the negative case is quiet.
      // Open a room for an alert, then acknowledge THAT alert: the event lands
      // on the timeline and the ignored-audit count must not move.
      //
      // LAST IN THE BLOCK ON PURPOSE. It is the only case here that opens a
      // room, and every other case in this block asserts that some global count
      // did not move — so anything this Create causes to be written, now or a
      // moment later, has no assertion left behind it to disturb.
      const ALERT = 'og-alert-t011-linked-quiet';

      const opened = await deliver(payload('Create', ALERT));
      expect(opened.status).toBe(202);
      expect(opened.body.outcome).toBe('opened');

      const before = await stack.prisma.auditLogEntry.count({
        where: { action: 'opsgenie.action.ignored' },
      });

      const acked = await deliver(payload('Acknowledge', ALERT));
      expect(acked.status).toBe(202);
      expect(acked.body).toEqual({
        outcome: 'recorded',
        incidentId: opened.body.incidentId,
      });

      expect(
        await stack.prisma.auditLogEntry.count({
          where: { action: 'opsgenie.action.ignored' },
        }),
      ).toBe(before);
    });
  });

  // ─── T021b / #399 ─────────────────────────────────────────────────────────
  describe('T021b (US2) — a redelivered Acknowledge/Close appends exactly one event', () => {
    // FR-011, on the real route. Opsgenie retries any delivery it did not see a
    // 2xx for, so the SAME action arriving twice is ordinary traffic — a
    // response lost on the way back is enough. What must not survive it is a
    // second timeline event: "acknowledged twice, at the same instant, by the
    // same actor" is a false record of what Opsgenie did, and the postmortem
    // reads that timeline.
    //
    // WHY THE PAYLOADS CARRY AN EXPLICIT `updatedAt`. The de-duplication key is
    // `(event type, opsgenieAlertId, actionAt)`, and `actionAt` is Opsgenie's
    // OWN action timestamp — which the normalizer degrades to receipt time when
    // the body has none. A fixture with no timestamp would therefore produce a
    // different key per delivery and pass this test for the wrong reason (it
    // would append twice and the assertion would have to be weakened to let
    // it). Real Opsgenie action webhooks carry `alert.updatedAt`, so this is
    // the realistic body, not a convenient one.
    //
    // WHY IT COUNTS EVENTS ON THE TIMELINE RATHER THAN TRUSTING TWO 202s. Both
    // requests looking fine is exactly what a broken implementation also looks
    // like from the outside — the duplicate is only visible in the room.
    const ACTION_AT = '2026-08-09T10:15:00.000Z';

    // #1162 / #406: this block is the heaviest spender in the file — six cases,
    // each opening a room and then redelivering an action two to four times —
    // and it runs after the ~60 deliveries above have already emptied the
    // shared 60/minute bucket. Without this drain its later cases fail on 429,
    // which is a verdict about file ORDER, not about redelivery. Found by
    // running quickstart.md's own documented suite command end to end (#406):
    // every case here passes in isolation and four of them fail in the whole-
    // file run. T022/T024 already drain for exactly this reason.
    beforeAll(async () => {
      await drainRouteThrottle(stack.app);
    });

    /** An action delivery that carries Opsgenie's own timestamp. */
    const action = (name: string, alertId: string, at = ACTION_AT) =>
      payload(name, alertId, { updatedAt: at });

    /** Every event of one type on an incident's timeline. */
    async function eventsOfType(
      incidentId: string,
      type: string,
    ): Promise<TimelineEvent[]> {
      return (await timeline(incidentId)).filter((e) => e.type === type);
    }

    /** Opens a room for a fresh alert and hands back its incident id. */
    async function openRoomFor(alertId: string): Promise<string> {
      const created = await deliver(payload('Create', alertId));
      expect(created.status).toBe(202);
      expect(created.body.outcome).toBe('opened');
      return created.body.incidentId as string;
    }

    it.each([
      ['Acknowledge', 'opsgenie.alert.acknowledged'] as const,
      ['Close', 'opsgenie.alert.closed'] as const,
    ])(
      'appends ONE event for a %s delivered twice, and answers success both times',
      async (name, eventType) => {
        const alertId = `og-alert-t021b-${name.toLowerCase()}`;
        const incidentId = await openRoomFor(alertId);

        const first = await deliver(action(name, alertId));
        const second = await deliver(action(name, alertId));

        // Idempotent SUCCESS, not an error — an error would make Opsgenie
        // retry a delivery there is nothing left to do with, and eventually
        // disable the integration outright.
        for (const res of [first, second]) {
          expect(res.status).toBe(202);
          expect(res.body).toEqual({ outcome: 'recorded', incidentId });
        }

        // The assertion this task exists for, read from the room itself.
        const appended = await eventsOfType(incidentId, eventType);
        expect(appended).toHaveLength(1);
        expect(appended[0].payload).toEqual({
          opsgenieAlertId: alertId,
          actionAt: ACTION_AT,
        });
      },
    );

    it('holds across more than two deliveries of the same Acknowledge', async () => {
      // Opsgenie's retry schedule is not "once"; an operator can also replay a
      // delivery by hand. A check that only survives the second attempt is not
      // idempotency.
      const alertId = 'og-alert-t021b-repeat';
      const incidentId = await openRoomFor(alertId);

      for (let attempt = 0; attempt < 4; attempt += 1) {
        const res = await deliver(action('Acknowledge', alertId));
        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'recorded', incidentId });
      }

      expect(
        await eventsOfType(incidentId, 'opsgenie.alert.acknowledged'),
      ).toHaveLength(1);
    });

    it('does not let a de-duplicated Acknowledge swallow the Close that follows', async () => {
      // Both actions can legitimately carry the same `actionAt` — an alert
      // acknowledged and closed in one gesture. The key includes the event
      // type precisely so the Close is not read as a redelivery of the
      // Acknowledge, which would lose the fact that the alert closed at all.
      const alertId = 'og-alert-t021b-ack-then-close';
      const incidentId = await openRoomFor(alertId);

      await deliver(action('Acknowledge', alertId));
      await deliver(action('Acknowledge', alertId)); // retry
      await deliver(action('Close', alertId));
      await deliver(action('Close', alertId)); // retry

      expect(
        await eventsOfType(incidentId, 'opsgenie.alert.acknowledged'),
      ).toHaveLength(1);
      expect(
        await eventsOfType(incidentId, 'opsgenie.alert.closed'),
      ).toHaveLength(1);
    });

    it('keeps a genuinely SECOND acknowledgement of a flapping alert', async () => {
      // The other half of the guarantee, and the one a too-eager de-dup breaks:
      // an alert acknowledged twice at two different times is two facts. If
      // this ever collapses to one, the timeline silently under-reports how
      // often an alert kept firing.
      const alertId = 'og-alert-t021b-flapping';
      const incidentId = await openRoomFor(alertId);

      await deliver(action('Acknowledge', alertId));
      await deliver(action('Acknowledge', alertId, '2026-08-09T12:30:00.000Z'));

      expect(
        await eventsOfType(incidentId, 'opsgenie.alert.acknowledged'),
      ).toHaveLength(2);
    });

    it('never changes the incident’s own status, however many times it is redelivered', async () => {
      // FR-008 restated against the de-dup path, because the change #398 makes
      // is in the append path itself: a `Close` says OPSGENIE closed its alert,
      // and whether the war room is resolved stays a human's decision
      // (Principle V).
      const alertId = 'og-alert-t021b-status';
      const incidentId = await openRoomFor(alertId);
      // Measured before and after rather than asserted to be zero: this claim
      // is about what the DELIVERY does, and pinning an absolute count would
      // make the case fail for anything else in the platform that ever appends
      // a status event to a room it owns.
      const before = await eventsOfType(incidentId, 'status.changed');

      await deliver(action('Close', alertId));
      await deliver(action('Close', alertId));

      expect(await eventsOfType(incidentId, 'status.changed')).toHaveLength(
        before.length,
      );
    });
  });

  // ─── The contract's non-Create answers, on the real route ─────────────────
  describe('authenticated deliveries this story does not act on', () => {
    // #1166 sweep follow-through: the #1133/#1154 merges grew this file past
    // its shared 60/min route budget again — drain, as T022/T024 already do.
    beforeAll(async () => {
      await drainRouteThrottle(stack.app);
    });

    // `og-alert-noop-0001` is deliberately never `Create`d anywhere in this
    // file, so every action below arrives for an alert with NO link. Since US2
    // landed (#396/T020) the two halves of this list are ignored for two
    // DIFFERENT and both-permanent reasons, which is worth keeping visible:
    // Acknowledge/Close are dispatched and find nothing to attach to (FR-007),
    // while AddNote and the empty action are never dispatched at all.
    it.each(['Acknowledge', 'Close'])(
      'accepts and ignores %s for an alert with no linked room (FR-007)',
      async (action) => {
        const res = await deliver(payload(action, 'og-alert-noop-0001'));
        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'ignored' });
      },
    );

    it.each(['AddNote', ''])(
      'accepts and ignores %p, an action this route never dispatches on',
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
    //
    // ── THE SAME DIVERGENCE, RESTATED for #423/T007 ──────────────────────────
    // #423 enumerates the three causes as "wrong secret, tampered signature,
    // missing signature header" — wording carried over from T004, its PagerDuty
    // sibling, whose route really is signature-authenticated (an HMAC over the
    // raw body). `POST /triggers/opsgenie` is not: Opsgenie presents a shared
    // secret in a header, so there is no signature to tamper with and no
    // signature header to omit. Writing those two cases here would mean
    // inventing inputs the route has no concept of; the honest mapping is the
    // three causes already enumerated above, which ARE this guard's three
    // rejection reasons. What #423 actually adds — and the reason this block
    // changed at all — is the third acceptance criterion: the verdict now runs
    // through `assertUniformRejection` instead of local comparisons.
    const OTHER_SLUG = 'opsgenie-ingest-other-org';
    let otherToken: string;

    // #1162: this block runs after ~60 same-bucket deliveries — drain the
    // route throttle so its verdicts are about authentication, not file order.
    beforeAll(async () => {
      await drainRouteThrottle(stack.app);
    });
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

      // #423/T007: the uniformity claim is enforced by the SHARED helper
      // (`support/uniform-rejection.ts`, task #418), not by hand-rolled
      // comparisons local to this file. Two reasons this matters beyond tidiness,
      // both of which the previous local version could not deliver:
      //
      //   * It compares RAW BODY TEXT, not just the parsed body. Two responses
      //     can `toEqual` as JSON and still ship different bytes — different key
      //     order, different whitespace — a difference a prober reads directly
      //     off the wire and `toEqual` cannot see.
      //   * It fails a uniform NON-rejection. Three identical `202`s are
      //     perfectly uniform and mean the guard stopped authenticating
      //     altogether; asserting "all three match" alone passes happily on that
      //     regression, which is precisely the shape of bug this block exists to
      //     catch.
      //
      // The PagerDuty half of US1 (T004, `trigger-pagerduty-hardening`) already
      // routes its verdict through this same helper, so both public ingest
      // routes now answer to one audited definition of "indistinguishable"
      // rather than two that can drift apart.
      assertUniformRejection([missing, unmatched, malformed], {
        labels: [
          'missing secret header',
          'well-formed secret matching no organization',
          'over-long (malformed) secret header',
        ],
        expectedStatus: 401,
      });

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

  // ─── T024 / #402 ────────────────────────────────────────────────────────────
  describe('T024 (US3) — an authenticated odd body is accepted, never retried', () => {
    // #1162: same as T022 — drain the shared route-throttle bucket so a 202
    // verdict is about the body, not about how many tests ran before this one.
    beforeAll(async () => {
      await drainRouteThrottle(stack.app);
    });
    // Opsgenie retries a non-2xx delivery with backoff and eventually disables
    // the webhook integration outright. So a body that authenticated but does
    // not describe anything actionable must be ACCEPTED and dropped — feature
    // 040's SNS posture, applied here. A 4xx would be Landfall asking Opsgenie
    // to send the same useless payload again, forever.
    //
    // ── WHERE "MALFORMED" STOPS, AND WHY (operator decision, 2026-08-09) ──────
    // This task originally required an UNPARSEABLE body to answer 202 as well,
    // "not a raw body-parser 400". That cannot hold, and the reason is
    // structural rather than a matter of effort: `app.useBodyParser('json', …)`
    // in `main.ts` is Express MIDDLEWARE, so a body that fails JSON parsing is
    // refused before `OpsgenieWebhookGuard` has read the secret header at all.
    // There is no such thing as an "authenticated request with an unparseable
    // body" — nothing about it was ever authenticated.
    //
    // Answering 202 there would mean handing a 202 to any caller with no
    // credential whatsoever, and would reverse the sibling precedent in
    // `pagerduty-body-limit.ts`, which deliberately refuses an oversized
    // PagerDuty body at 413 pre-authentication for exactly the same reason (a
    // guard "could only ever refuse bytes it had already paid for").
    //
    // So the boundary is: a parse failure stays a 400, and the last test below
    // ASSERTS that rather than leaving it undefined. "Malformed" for the
    // retry-storm guarantee means parsed-but-not-alert-shaped, which is the
    // only class of body the controller can actually see — and the only class
    // Opsgenie itself could plausibly send, since it emits valid JSON.

    /**
     * Bodies that parse as JSON and authenticate, but describe no actionable
     * alert. Each must be accepted and dropped.
     *
     * The first two are the missing-`alert.alertId` case the criteria name
     * explicitly; the rest walk outward from it, because the controller keys
     * the whole feature on that one field and every shape below is a different
     * way of not having it.
     */
    const NOT_ACTIONABLE: [string, unknown][] = [
      ['an alert with no alertId', { action: 'Create', alert: { message: 'x' } }],
      ['an alertId that is present but empty', { action: 'Create', alert: { alertId: '' } }],
      ['no alert object at all', { action: 'Create' }],
      ['an alert of the wrong type entirely', { action: 'Create', alert: 'not-an-object' }],
      ['a JSON body that is not an object', []],
    ];

    it.each(NOT_ACTIONABLE)(
      'accepts %s as 202 {outcome:"ignored"}',
      async (_label, body) => {
        const res = await deliver(body as object);

        // Asserted as the whole response, not just the status: an `ignored`
        // that quietly grew an `incidentId` would mean something was opened.
        expect(res.status).toBe(202);
        expect(res.body).toEqual({ outcome: 'ignored' });
      },
    );

    it('opens no incident for any of them', async () => {
      // The count is the assertion for the timeline half of the criteria too.
      // A body with no `alertId` cannot resolve a link, so there is no room it
      // could have appended to — "created no incident" and "wrote no timeline
      // event" are the same claim here, and this is the one that is checkable
      // without an incident id to look up.
      const before = await incidentCount();

      await deliver({ action: 'Create', alert: { message: 'no id here' } });
      await deliver([]);

      expect(await incidentCount()).toBe(before);
    });

    it('refuses a body that fails JSON parsing with a 400, before the guard runs', async () => {
      // The recorded boundary, pinned so it cannot drift silently in either
      // direction. Two things are asserted, and the second is the load-bearing
      // one:
      //
      //   * it is a 400, not a 202 — the parser refuses it;
      //   * a VALID secret does not change that, which is what proves the
      //     refusal happens BEFORE authentication rather than because of it.
      //
      // If someone later adds a body-parser error handler that answers 202,
      // this test fails and sends them to the comment above — which is the
      // point, because that change would also start answering 202 to callers
      // holding no credential at all.
      const before = await incidentCount();
      const truncatedJson = '{"action":"Create","alert":{"alertId":';

      const withSecret = await request(server)
        .post('/triggers/opsgenie')
        .set(OPSGENIE_SECRET_HEADER, secret)
        .set('Content-Type', 'application/json')
        .send(truncatedJson);

      expect(withSecret.status).toBe(400);
      expect(withSecret.status).not.toBe(202);

      const withoutSecret = await request(server)
        .post('/triggers/opsgenie')
        .set('Content-Type', 'application/json')
        .send(truncatedJson);

      // Identical treatment with and without a credential — the parser never
      // consulted one. Note this is NOT the uniform-401 surface (#400): that
      // contract governs what the GUARD returns, and the guard never ran.
      expect(withoutSecret.status).toBe(400);

      expect(await incidentCount()).toBe(before);
    });
  });
});
