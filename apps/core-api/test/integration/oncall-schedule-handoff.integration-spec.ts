// oncall-schedule-handoff.integration-spec.ts (story #212/#213, epic #193 P0-3,
// Testcontainers: real Postgres + RLS). Drives the room-facing schedule-resolution
// read against a REAL database and real tenant isolation.
//
// PagerDuty itself is never called here: `oncall.schedule.resolved` is seeded
// directly through the incident's own generic event-append endpoint, the SAME
// "mocked PagerDuty read" pattern `oncall-acknowledgement.integration-spec.ts`'s
// `seedRoster()` uses for `oncall.resolved` — event-sourcing means a fold reads
// the SAME way regardless of how the event landed. The PagerDuty integration IS
// configured (a dummy, never-network-called-BY-THIS-FILE token + `escalationPolicyIds`)
// so `sweep()`'s org-discovery step (which only reads that stored config) does not
// skip this organization.
//
// PR review fix, honestly recorded here rather than glossed over: the handoff
// SWEEP itself (`OnCallHandoffSweepService.sweepIncident`) now does a LIVE
// `OnCallService.resolveSchedule` re-resolve once a recorded boundary has passed
// — the fix for a real bug where the sweep could only ever notice the FIRST
// boundary after a room's last snapshot. That live call goes through the SAME
// non-DI-injected `PagerDutyIntegrationAdapter` (`new PagerDutyIntegrationAdapter()`
// inside `IntegrationsService`, not overridable via `overrideProvider`) every
// other real call in this app uses — there is no seam to fake it in a full
// Testcontainers boot the way `pagerduty-adapter.spec.ts`'s injected fake client
// does for a unit test. Exercising the sweep's full happy path (boundary passed
// → live PagerDuty resolve succeeds → handoff recorded) here would mean this file
// makes a REAL `api.pagerduty.com` call with a fake token — which every other
// PagerDuty test in this codebase deliberately never does ("NO real pagerduty.com
// call is ever made in a test", `pagerduty-adapter.ts`'s own header). So that
// happy path is proven at the UNIT tier instead
// (`oncall-handoff-sweep.service.spec.ts`, including a dedicated two-sequential-
// boundary-crossing case), with `IntegrationsService`/`OnCallService` mocked the
// same way the adapter's own tests fake PagerDuty. What IS safely provable here,
// against real Postgres/RLS, is covered below: the sweep short-circuits before
// ever reaching PagerDuty for a closed incident (FR-007), and the room-facing
// read path (seed → GET) round-trips correctly.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';
import { OnCallHandoffSweepService } from '../../src/oncall/oncall-handoff-sweep.service';

const SCHEDULE_RESOLVED = 'oncall.schedule.resolved';
const HANDOFF_OCCURRED = 'oncall.handoff.occurred';

interface SeedShift {
  responders: Array<{ responderId: string; displayName: string }>;
  startsAt: string;
  endsAt: string;
}

describe('on-call schedule resolution + handoff sweep (story #212/#213, epic #193 P0-3)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let sweep: OnCallHandoffSweepService;
  let token: string;
  const slug = 'oncall-sched-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    sweep = stack.app.get(OnCallHandoffSweepService);
    token = await onboardUser(stack.app, 'sched-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Sched Org', slug })
      .expect(201);
    // A dummy PagerDuty config — never actually called (no VERIFY_BEFORE_SAVE for
    // this provider, and the sweep's discovery step only reads this stored
    // config, never PagerDuty itself). This is what makes the org reachable by
    // `sweep()`'s real discovery loop rather than skipped for lack of a default.
    await request(server)
      .post(`/o/${slug}/integrations/pagerduty/configure`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { apiToken: 'dummy-never-called-token', escalationPolicyIds: 'POLICY1' } })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  async function openIncident(): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'On-call handoff test', entityHint: 'service:checkout', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }

  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  const handoffEvents = (tl: TimelineEvent[]): TimelineEvent[] => tl.filter((e) => e.type === HANDOFF_OCCURRED);

  async function seedScheduleResolved(id: string, current: SeedShift, next: SeedShift): Promise<number> {
    const tl = await timeline(id);
    const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({
        type: SCHEDULE_RESOLVED,
        expectedSeq: seq,
        payload: {
          lookupSeq: seq,
          outcome: 'resolved',
          scheduleRef: 'SCHED1',
          current: {
            responders: current.responders.map((r) => ({ ...r, slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} })),
            startsAt: current.startsAt,
            endsAt: current.endsAt,
          },
          next: {
            responders: next.responders.map((r) => ({ ...r, slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} })),
            startsAt: next.startsAt,
            endsAt: next.endsAt,
          },
          query: 'q',
          at: new Date().toISOString(),
        },
      })
      .expect(201);
    return seq;
  }

  async function closeIncident(id: string): Promise<void> {
    const tl = await timeline(id);
    const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({ type: 'status.changed', expectedSeq: seq, payload: { status: 'resolved' } })
      .expect(201);
  }

  it('GET schedule-resolution reads back a seeded resolution, with no handoff warning far from the boundary', async () => {
    const id = await openIncident();
    const farFuture = new Date(Date.now() + 6 * 60 * 60_000).toISOString();
    await seedScheduleResolved(
      id,
      { responders: [{ responderId: 'r1', displayName: 'Dana' }], startsAt: new Date().toISOString(), endsAt: farFuture },
      { responders: [{ responderId: 'r2', displayName: 'Ravi' }], startsAt: farFuture, endsAt: new Date(Date.now() + 12 * 60 * 60_000).toISOString() },
    );

    const res = await request(server).get(`/o/${slug}/incidents/${id}/oncall/schedule-resolution`).set(auth()).expect(200);
    expect(res.body.resolution.outcome).toBe('resolved');
    expect(res.body.resolution.current.responders[0]).toMatchObject({ responderId: 'r1', displayName: 'Dana' });
    expect(res.body.handoffWarning).toBeNull();
  }, 60_000);

  it('GET schedule-resolution computes a handoff warning inside the default 30-minute window', async () => {
    const id = await openIncident();
    const soon = new Date(Date.now() + 10 * 60_000).toISOString();
    await seedScheduleResolved(
      id,
      { responders: [{ responderId: 'r1', displayName: 'Dana' }], startsAt: new Date().toISOString(), endsAt: soon },
      { responders: [{ responderId: 'r2', displayName: 'Ravi' }], startsAt: soon, endsAt: new Date(Date.now() + 8 * 60 * 60_000).toISOString() },
    );

    const res = await request(server).get(`/o/${slug}/incidents/${id}/oncall/schedule-resolution`).set(auth()).expect(200);
    expect(res.body.handoffWarning).toMatchObject({
      outgoing: { responderId: 'r1', displayName: 'Dana' },
      incoming: { responderId: 'r2', displayName: 'Ravi' },
    });
    expect(res.body.handoffWarning.minutesUntil).toBeGreaterThanOrEqual(9);
    expect(res.body.handoffWarning.minutesUntil).toBeLessThanOrEqual(10);
  }, 60_000);

  it('the sweep does NOT record a handoff for an incident that closed before the boundary passed (FR-007) — and never reaches PagerDuty to find out', async () => {
    const id = await openIncident();
    const past = new Date(Date.now() - 5 * 60_000).toISOString();
    await seedScheduleResolved(
      id,
      { responders: [{ responderId: 'r1', displayName: 'Dana' }], startsAt: new Date(Date.now() - 8 * 60 * 60_000).toISOString(), endsAt: past },
      { responders: [{ responderId: 'r2', displayName: 'Ravi' }], startsAt: past, endsAt: new Date(Date.now() + 8 * 60 * 60_000).toISOString() },
    );
    await closeIncident(id);

    await sweep.sweep(new Date());
    expect(handoffEvents(await timeline(id))).toHaveLength(0);
  }, 60_000);
});
