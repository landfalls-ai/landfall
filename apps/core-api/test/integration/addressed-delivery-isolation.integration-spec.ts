// addressed-delivery-isolation.integration-spec.ts — the REQUIRED tenant-
// isolation test for per-participant addressed delivery (Landfall Edge T081;
// Principle II, `contracts/control-plane.md` §5).
//
// ⚠️ THIS FEATURE WIDENS A TENANT BOUNDARY, WHICH IS WHY THE TEST IS REQUIRED
// RATHER THAN NICE TO HAVE. Two files say so in their own words:
//
//   • `realtime.publisher.ts:61-73` records the existing room key as
//     "constructed no other way (GR-004)" — and T090 adds a THIRD key shape
//     beside it, carrying a per-participant suffix;
//   • `realtime.gateway.ts:116-122` notes that the WS handshake is *"the
//     boundary an isolation test is most likely to forget."*
//
// ── THE TWO HALVES, AND WHY BOTH ARE NEEDED ────────────────────────────────
//
//   1. END TO END. Two tenants, two incidents, two edge sockets. A delivery
//      routed on tenant A's incident reaches A's socket and NOTHING reaches B's.
//      This is the real path — a real append, the real router, the real
//      publisher, a real Redis fan-out across two replicas.
//
//   2. THE SAME `voterKey` UNDER TWO TENANTS. Half 1 cannot produce that case:
//      an edge session's subject is `guest:<uuid>`, minted per redeem, so two
//      tenants' participants never collide by construction. But the property
//      that MATTERS is that the tenant prefix — not the uniqueness of a uuid —
//      is what separates the rooms. So the second half addresses a delivery
//      through the app's OWN publisher with tenant B's ids and tenant A's actor,
//      and asserts A's socket hears nothing. Without it, deleting the tenant
//      prefix from the room key would leave half 1 perfectly green.
//
// Tenancy is resolved through `resolveTenantIdBySlug` + `withTenant`, never a
// bare by-slug read: `dev` and CI run as `landfall_app` with FORCE RLS, where a
// bare `organization.findUnique({ where: { slug } })` matches ZERO rows.
//
// ── AND THE DATABASE HALF IS READ ON A CONNECTION THAT CAN ACTUALLY REFUSE ──
//
// The stack's own `PrismaService` is the Testcontainers SUPERUSER, on a schema
// built by `prisma db push` — no policies, no `landfall_app`, and a superuser
// is exempt from RLS regardless. `withTenant` on it sets the GUC and then reads
// every tenant's rows, so an isolation assertion written against it can only
// ever fail. `rls-role.ts` derives the enforcing connection instead, replaying
// the COMMITTED policy SQL and connecting as `landfall_app` — the mechanism
// `libs/persistence/test/rls.integration-spec.ts` already uses, and the one
// `specs/OPEN-WORK.md`'s recorded gap #6 names.
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { PrismaClient, resolveTenantIdBySlug } from '@landfall/persistence';
import type { IncidentDelivery } from '@landfall/contracts';

import { RealtimePublisher, participantRoom } from '../../src/realtime/realtime.publisher';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import {
  appRoleClient,
  assertDefaultDeny,
  incidentIdsVisibleTo,
  provisionRlsAndAppRole,
} from './rls-role';

interface Tenant {
  slug: string;
  token: string;
  incidentId: string;
  edgeToken: string;
  edgeSubject: string;
  socket?: Socket;
  received: IncidentDelivery[];
}

const settle = (ms = 2_500): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function connect(url: string, token: string, slug: string): Promise<Socket> {
  const socket = io(`${url}/realtime`, {
    auth: { token, slug },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS connect timed out')), 15_000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return socket;
}

/** The `sub` an edge session token carries, read from the JWT payload without
 * verifying it — this is a test reading its own credential, not a trust
 * decision. It is what `roomsFor` derives the participant room key from. */
function subjectOf(jwt: string): string {
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
  return String(payload.sub);
}

describe('addressed delivery is tenant-isolated (Landfall Edge T081)', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  /** The `landfall_app` (NOSUPERUSER/NOBYPASSRLS) connection — see `rls-role.ts`.
   * Used ONLY for assertions about what the database itself refuses. */
  let appRole: PrismaClient;
  let a: Tenant;
  let b: Tenant;

  const serverA = (): ReturnType<RealtimeStack['appA']['getHttpServer']> => stack.appA.getHttpServer();

  async function makeTenant(slug: string, name: string, email: string): Promise<Tenant> {
    const token = await onboardUser(stack.appA, email);
    await request(serverA())
      .post('/onboarding/organizations')
      .set({ Authorization: `Bearer ${token}` })
      .send({ name, slug })
      .expect(201);
    // ⚠️ GUEST JOIN, ON PURPOSE, AND IT IS WHAT MAKES THE DELIVERY REACHABLE AT
    // ALL — see the `redeem` call below. Enabled through the shipped admin route
    // (feature 024's server-side default is OFF), never by writing the column.
    await request(serverA())
      .put(`/o/${slug}/guest-join`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ guestJoinEnabled: true })
      .expect(200);
    const trig = await request(serverA())
      .post(`/o/${slug}/triggers`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ title: 'CloudFront 5xx spike', entityHint: 'service:web-edge', severity: 'sev3' })
      .expect(201);
    const incidentId = trig.body.incidentId as string;

    // ⚠️ THE INCIDENT NEEDS A SEVERITY OF RECORD BEFORE IT CAN BE ESCALATED, AND
    // A TRIGGER DOES NOT GIVE IT ONE. `TriggersService.ingest` appends
    // `incident.triggered` + `severity.proposed`, and `incident-events.ts:242-246`
    // deliberately does NOT fold the proposal into `severity` — *"a proposal is
    // not a decision (Principle V)"*. So `projectState(...).severity` is `null`
    // for a trigger-created incident, `isEscalation(null, 'sev1')` is FALSE
    // (`route.ts:262-267` needs BOTH ends ranked), and the interrupt rung never
    // fires. Accepting the proposed severity first is what a responder actually
    // does, and it is what makes the sev3 → sev1 step below an ESCALATION rather
    // than an arrival out of nowhere. Appended before anybody is subscribed, so
    // it cannot itself show up in the `received` arrays.
    await postEvent({ slug, token, incidentId }, 'severity.changed', { severity: 'sev3' });

    // The credential an Edge daemon actually holds: a single-use share link,
    // redeemed. Minted and consumed the shipped way, not synthesized.
    const link = await request(serverA())
      .post(`/o/${slug}/incidents/${incidentId}/edge/share-link`)
      .set({ Authorization: `Bearer ${token}` })
      .send({})
      .expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    // ⚠️ REDEEMED AS A GUEST, WITH A NAME — NOT `.send({})`, AND THE DIFFERENCE
    // IS THE WHOLE TEST. `edge-share.service.ts:166-197`: a redeem carrying a
    // `guestDisplayName` mints `guest:<uuid>`; a bare redeem mints an edge
    // session for the LINK CREATOR, `sub` and all. With the bare form the only
    // addressed participant IS the member who then appends the escalation, and
    // `route.ts`'s rung 0 suppresses an own-authored event before any rule can
    // fire (`route.author-suppression.v1`, "you authored this") — correctly.
    // Nothing is delivered, and nothing is wrong with the delivery path.
    // A guest is also what this file's own header assumes ("an edge session's
    // subject is `guest:<uuid>`, minted per redeem"), and it is the realistic
    // shape of the case: the person who escalated and the responder whose agent
    // gets interrupted are two different people.
    const redeemed = await request(serverA())
      .post(`/j/${code}/redeem`)
      .send({ guestDisplayName: `Edge investigator ${slug}` })
      .expect(201);
    const edgeToken = redeemed.body.token as string;

    // Join, so the participant is on the roster the router addresses. A redeemed
    // ticket is a credential; joining is what puts somebody in the room.
    //
    // ⚠️ AND JOIN ALONE IS THE LEASE — NO HEARTBEAT IS EMITTED HERE, AND NONE
    // COULD HELP. `JoinedHumansService.foldRoster` folds the DURABLE timeline
    // and sets `lastActiveMs` from the join event itself, so a freshly-joined
    // participant is `leaseLive` (`HEARTBEAT_LEASE_MS` = `DEFAULT_STALE_MS`,
    // 45 s) and is in `roster.denominator`, which is the set
    // `EdgeRoutingService.route` addresses. That is presumed-live-from-join, the
    // reading T038's rule takes. It is also the ONLY reading available: since
    // feature 116 a heartbeat appends NO durable event (`edge.service.ts:112-125`
    // — it writes ephemeral presence and broadcasts `presence.updated`), so
    // POST .../edge/heartbeat cannot move this fold by a millisecond. A test
    // that "fixed" this by heartbeating first would have changed nothing and
    // hidden why.
    await request(serverA())
      .post(`/o/${slug}/incidents/${incidentId}/edge/join`)
      .set({ Authorization: `Bearer ${edgeToken}` })
      .send({ edgeAgentLabel: 'Landfall Edge' })
      .expect(201);

    return { slug, token, incidentId, edgeToken, edgeSubject: subjectOf(edgeToken), received: [] };
  }

  async function subscribe(tenant: Tenant): Promise<void> {
    const socket = await connect(stack.urlB, tenant.edgeToken, tenant.slug);
    socket.on('incident.delivery', (d: IncidentDelivery) => tenant.received.push(d));
    socket.emit('incident.subscribe', { incidentId: tenant.incidentId });
    tenant.socket = socket;
  }

  /** Append a raw event, retrying the optimistic-concurrency 409. Takes only the
   * scope it needs, so it can also be used during `makeTenant`, before the
   * `Tenant` is complete. */
  async function postEvent(
    tenant: Pick<Tenant, 'slug' | 'token' | 'incidentId'>,
    type: string,
    payload: Record<string, unknown>,
  ): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (
        await request(serverA())
          .get(`/o/${tenant.slug}/incidents/${tenant.incidentId}/events`)
          .set({ Authorization: `Bearer ${tenant.token}` })
          .expect(200)
      ).body as Array<{ seq?: number }>;
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(serverA())
        .post(`/o/${tenant.slug}/incidents/${tenant.incidentId}/events`)
        .set({ Authorization: `Bearer ${tenant.token}` })
        .send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      if (res.status !== 409) {
        throw new Error(`postEvent(${type}): ${res.status} — ${JSON.stringify(res.body)}`);
      }
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  beforeAll(async () => {
    // A reactive agent appending under us would make "did anything reach B?"
    // unanswerable — the same reason `realtime-vetting-filter` pins it.
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startRealtimeStack();
    // The enforcing connection for the third test's database half. Provisioned
    // BEFORE any tenant exists, and it changes nothing for the app under test —
    // that stays on the superuser connection, which bypasses RLS either way.
    await provisionRlsAndAppRole(stack.prisma);
    appRole = appRoleClient(process.env.DATABASE_URL as string);
    await appRole.$connect();
    a = await makeTenant('addr-iso-a', 'Addressed Isolation A', 'addr-iso-a@example.com');
    b = await makeTenant('addr-iso-b', 'Addressed Isolation B', 'addr-iso-b@example.com');
    await subscribe(a);
    await subscribe(b);
  }, 300_000);

  afterAll(async () => {
    a?.socket?.disconnect();
    b?.socket?.disconnect();
    await appRole?.$disconnect().catch(() => undefined);
    await stack?.stop();
    delete process.env.CHAT_REACTION_ENABLED;
  }, 60_000);

  it('routes a delivery to the addressed tenant, and to nobody in the other one', async () => {
    // A severity ESCALATION: sev3 → sev1, one of FR-019's four interrupt
    // triggers, and the one that is critical for every participant at once.
    await postEvent(a, 'severity.changed', { severity: 'sev1' });
    await settle();

    expect(a.received.length).toBeGreaterThan(0);
    // Not just "something arrived" — the RIGHT thing, with the rule named.
    const interrupt = a.received.find((d) => d.tier === 'interrupt');
    expect(interrupt).toBeDefined();
    expect(interrupt!.trigger).toBe('severity-escalated');
    expect(interrupt!.ruleId).toBe('route.interrupt.severity-escalated.v1');
    // FR-022 — non-optional, and a display name rather than a raw id.
    expect(interrupt!.attribution.displayName.length).toBeGreaterThan(0);
    expect(interrupt!.attribution.displayName.startsWith('u-')).toBe(false);

    // THE ISOLATION ASSERTION.
    expect(b.received).toEqual([]);
  }, 180_000);

  it('the tenant prefix — not a unique subject — is what separates the rooms', async () => {
    // Addressed with tenant A's ACTOR but tenant B's tenant/incident ids. If the
    // room key were built from the voterKey alone, this would land on A's
    // socket. It is the only way to reach the same-voterKey-two-tenants case,
    // which the HTTP surface cannot produce.
    const tenantA = await resolveTenantIdBySlug(stack.prisma, a.slug);
    const tenantB = await resolveTenantIdBySlug(stack.prisma, b.slug);
    expect(tenantA).toBeTruthy();
    expect(tenantB).toBeTruthy();
    expect(tenantA).not.toBe(tenantB);

    const actor = { humanActorId: a.edgeSubject, agentInstanceId: '', kind: 'member' as const };
    expect(participantRoom(tenantA!, a.incidentId, actor)).not.toBe(
      participantRoom(tenantB!, a.incidentId, actor),
    );

    const before = a.received.length;
    const publisher = stack.appB.get(RealtimePublisher);
    publisher.publishAddressedDelivery(tenantB!, b.incidentId, actor, {
      seq: 9_999,
      tier: 'interrupt',
      trigger: 'severity-escalated',
      ruleId: 'route.interrupt.severity-escalated.v1',
      attribution: { displayName: 'Cross-tenant probe', actorKind: 'system' },
      entry: { seq: 9_999, type: 'severity.changed', payload: { severity: 'sev1' } },
    });
    await settle();

    expect(a.received.length).toBe(before);
    // And it did not leak into B's socket either: B's participant is a DIFFERENT
    // subject, so B's own room is not this one.
    expect(b.received).toEqual([]);
  }, 120_000);

  it('the incident is a boundary too, not only the tenant', async () => {
    const tenantA = await resolveTenantIdBySlug(stack.prisma, a.slug);

    // ⚠️ THE PRECONDITION IS PART OF THE TEST. On the stack's own superuser
    // connection this read returns BOTH tenants' incidents — not because
    // anything leaked, but because that connection is exempt from RLS and the
    // `db push` schema carries no policies to be exempt from. Proving the
    // connection is genuinely denied first is what separates "only A's rows came
    // back" from "nothing is enforcing anything and A is all there is".
    await assertDefaultDeny(appRole);

    // Read through `withTenant` on the `landfall_app` role: under FORCE RLS a
    // read from outside a tenant scope matches zero rows, which is the #1166
    // correction this codebase already carries at every such call site.
    const incidents = await incidentIdsVisibleTo(appRole, tenantA!);
    expect(incidents).toContain(a.incidentId);
    expect(incidents).not.toContain(b.incidentId);

    const actor = { humanActorId: a.edgeSubject, agentInstanceId: '', kind: 'member' as const };
    expect(participantRoom(tenantA!, a.incidentId, actor)).not.toBe(
      participantRoom(tenantA!, 'some-other-incident', actor),
    );
  }, 120_000);
});
