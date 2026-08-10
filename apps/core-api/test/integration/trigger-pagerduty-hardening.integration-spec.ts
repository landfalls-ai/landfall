// trigger-pagerduty-hardening.integration-spec.ts (T003/T004 — issues #419,
// #420; story #208, `specs/054-ingest-hardening/`).
//
// `POST /triggers/pagerduty/:slug` is PUBLIC, carries no bearer token, and can
// create an incident. Story #206 built it; this suite is the evidence that it
// behaves the way its own contract claims, exercised end to end against a real
// Postgres through the real guard — nothing here reaches around the HTTP
// surface to seed state, and the signing secret is installed through the
// product's own admin route, so the suite also proves the
// configure→sign→verify loop actually closes.
//
// Two halves, deliberately in one file (tasks.md phrases T004 as "extend T003's
// suite"):
//
//   T003 (#419)  a correctly-signed `incident.triggered` opens a war room, with
//                the title/severity/entity the normalizer promises and an
//                `externalRef` that makes the room findable again; a second,
//                DIFFERENT event about the same PagerDuty incident attaches to
//                that room instead of opening a second one.
//   T004 (#420)  every distinct way authentication can fail produces a response
//                a caller cannot tell apart from the others.
//
// WHY T004 IS NOT "expect(401) three times". That assertion passes just as
// happily when the three bodies read "unknown organization", "bad signature"
// and "no secret configured" — three different answers, all 401, and the
// endpoint is a customer-enumeration oracle the whole time: probe slugs, read
// off which organizations exist from the difference in the replies. So the
// comparison is BETWEEN the responses, via `assertUniformRejection` (T002),
// which compares raw body bytes and refuses to pass on a set that is uniformly
// ACCEPTED. See `support/uniform-rejection.ts` for the full rationale.
//
// ON THE `[BLOCKED: #206]` MARKER in tasks.md: its stated basis — "verified
// 2026-08-07 that `apps/core-api/src/triggers/` has no PagerDuty code yet" — is
// discharged. `pagerduty.controller.ts`, `pagerduty.service.ts`,
// `pagerduty-signature.guard.ts` and `pagerduty-secrets.ts` are all on this
// branch's base, which is what this file imports the header name from rather
// than restating it.
//
//   T005 (#421)  redelivery of an IDENTICAL payload appends nothing and opens
//                nothing — the REPLAY path, keyed on the PagerDuty EVENT id,
//                which is a different mechanism from T003's attach case above,
//                keyed on the PagerDuty INCIDENT id. Both are asserted in this
//                file precisely because a bug that collapsed the two identities
//                would show up as one or the other: duplicated rooms if replay
//                started keying on the incident, or swallowed follow-ups if
//                attach started keying on the event.
//
//   T010 (#426)  a correctly-signed FOLLOW-UP (`incident.escalated` /
//                `incident.resolved`) for a PagerDuty incident Landfall never
//                saw opens nothing and is recorded as an audited no-op. The
//                third identity question in this file, after attach (incident
//                id) and replay (event id): what happens when neither matches
//                anything at all.
//
// NOT COVERED HERE, on purpose, because it is its own ticket: the 422
// unrecognized-shape sweep across all four routes (T009/#425).

import request from 'supertest';
import type { Server } from 'node:http';
import { createHmac } from 'node:crypto';
import { PD_SIGNATURE_HEADER } from '@landfall/triggers';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { assertUniformRejection } from './support/uniform-rejection';

const SLUG = 'pd-hardening-org';
/** A second organization that never configures a webhook secret (see US-004). */
const UNCONFIGURED_SLUG = 'pd-hardening-unconfigured-org';

/** The signing secret this organization's PagerDuty subscription was issued. */
const WEBHOOK_SECRET = 'pd-hardening-signing-secret-0001';
/** A secret nobody configured anywhere — stands in for "wrong secret". */
const FOREIGN_SECRET = 'pd-hardening-not-this-orgs-secret';

interface TimelineEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

/**
 * A realistic PagerDuty Webhooks v3 `incident.triggered` envelope.
 *
 * `eventId` and `incidentId` are separate parameters because conflating them is
 * the bug `pagerduty.service.ts` is shaped around: the INCIDENT id is the attach
 * identity (shared by every event about one PagerDuty incident) and the EVENT id
 * is the replay identity (stable across PagerDuty's retries of one delivery).
 */
function envelope(
  eventId: string,
  incidentId: string,
  overrides: { eventType?: string; data?: Record<string, unknown> } = {},
): Record<string, unknown> {
  return {
    event: {
      id: eventId,
      event_type: overrides.eventType ?? 'incident.triggered',
      occurred_at: '2026-08-08T10:15:00Z',
      data: {
        id: incidentId,
        html_url: `https://acme.pagerduty.com/incidents/${incidentId}`,
        title: 'Checkout 5xx rate above 2%',
        status: 'triggered',
        urgency: 'high',
        priority: { summary: 'P2' },
        service: { id: 'PF9KMXH', summary: 'checkout-api' },
        escalation_policy: { summary: 'Checkout on-call' },
        ...(overrides.data ?? {}),
      },
    },
  };
}

/**
 * The exact bytes to send, plus the header PagerDuty would sign them with.
 *
 * The body is serialized ONCE and sent as a string: the signature covers the
 * bytes, so re-serializing a parsed object anywhere between here and the guard
 * would change key order or whitespace and fail every signature for reasons
 * that have nothing to do with what is under test.
 */
function sign(body: unknown, secret: string = WEBHOOK_SECRET) {
  const raw = JSON.stringify(body);
  return {
    raw,
    header: `v1=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`,
  };
}

describe('story #208 US1 — PagerDuty ingest: it opens the room, and it refuses uniformly', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer() as Server;

    ownerToken = await onboardUser(stack.app, 'pd-hardening-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'PD Hardening Org', slug: SLUG })
      .expect(201);

    // Through the ordinary admin surface, not a fixture written into a column:
    // `webhookSecret` is an optional field on the existing PagerDuty integration
    // (feature 046 connections + feature 041 secret storage), and configuring it
    // is what turns the ingest route on for this tenant — there is no separate
    // feature flag.
    await request(server)
      .post(`/o/${SLUG}/integrations/pagerduty/configure`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        config: { apiToken: 'pd-hardening-api-token', webhookSecret: WEBHOOK_SECRET },
      })
      .expect(201);

    // A second organization that exists and has NO webhook secret. It is the
    // only way to exercise the fail-closed "configured?" branch as a rejection
    // CAUSE rather than as a claim in a comment.
    const otherToken = await onboardUser(stack.app, 'pd-hardening-other@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ name: 'PD Hardening Unconfigured Org', slug: UNCONFIGURED_SLUG })
      .expect(201);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  /** One delivery, with whatever signature header the caller wants (or none). */
  function deliver(raw: string, header: string | undefined, slug: string = SLUG) {
    const call = request(server)
      .post(`/triggers/pagerduty/${slug}`)
      .set('content-type', 'application/json');
    if (header !== undefined) {
      call.set(PD_SIGNATURE_HEADER, header);
    }
    return call.send(raw);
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

  // ─── T003 / #419 ───────────────────────────────────────────────────────────
  describe('T003 — a correctly-signed incident.triggered opens a war room', () => {
    const PD_INCIDENT = 'PDHARD001';
    let incidentId: string;

    it('answers 201 {status:"created"} and creates exactly one incident', async () => {
      const before = await incidentCount();
      const { raw, header } = sign(envelope('EV-HARD-001', PD_INCIDENT));

      const res = await deliver(raw, header);

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('created');
      expect(res.body.incidentId).toEqual(expect.any(String));
      expect(res.body.workspaceUrl).toEqual(expect.any(String));
      incidentId = res.body.incidentId as string;
      expect(await incidentCount()).toBe(before + 1);
    });

    it('maps title, entity and severity the way the normalizer promises', async () => {
      const events = await timeline(incidentId);

      // The SAME seed pair every other automated trigger source writes — the
      // point of routing PagerDuty through the shared ingest core instead of
      // giving it an incident-creation path of its own.
      expect(events[0].type).toBe('incident.triggered');
      expect(events[0].payload['title']).toBe('Checkout 5xx rate above 2%');
      expect(events[0].payload['source']).toBe('pagerduty');
      // `service.summary` resolves the entity; the PagerDuty service is the
      // thing the page is about.
      expect(events[0].payload['entity']).toMatchObject({
        kind: 'service',
        id: 'checkout-api',
      });

      // `P2` → `SEV-2` (pdSeverity) → `sev2` (timeline vocabulary), with a basis
      // that names PagerDuty rather than inheriting another source's provenance
      // string — the timeline's contract is that nothing is unsourced.
      expect(events[1].type).toBe('severity.proposed');
      expect(events[1].payload['severity']).toBe('sev2');
      expect(String(events[1].payload['basis'])).toContain('pagerduty');
    });

    it('stamps the externalRef that makes the room findable again', async () => {
      // Without this the attach below has nothing to match on, and every
      // follow-up delivery opens another war room for one page.
      const events = await timeline(incidentId);
      expect(events[0].payload['externalRef']).toMatchObject({
        system: 'pagerduty',
        id: 'PDHARD001',
      });
    });

    it('leaves severity a PROPOSAL, and the incident open (Principle V)', async () => {
      const res = await request(server)
        .get(`/o/${SLUG}/incidents/${incidentId}/state`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(res.body.state.severity).toBeNull();
      expect(res.body.state.status).toBe('open');
    });

    it('attaches a NEW event about the same PagerDuty incident to that room', async () => {
      // Distinct from T005's replay case: this is a genuinely different
      // delivery (its own event id), and it must still find the room the first
      // one opened. Deduplicating on the EVENT id here would open a second war
      // room for one page — the duplicate-incident failure epic #189 names.
      const before = await incidentCount();
      const { raw, header } = sign(envelope('EV-HARD-002', PD_INCIDENT));

      const res = await deliver(raw, header);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'linked', incidentId });
      expect(await incidentCount()).toBe(before);
    });

    it('keeps two DIFFERENT PagerDuty incidents in two different rooms', async () => {
      const first = await deliver(...signedArgs('EV-HARD-003', 'PDHARD002'));
      const second = await deliver(...signedArgs('EV-HARD-004', 'PDHARD003'));

      expect(first.body.status).toBe('created');
      expect(second.body.status).toBe('created');
      expect(first.body.incidentId).not.toBe(second.body.incidentId);
    });
  });

  // ─── T005 / #421 ───────────────────────────────────────────────────────────
  describe('T005 — redelivering the IDENTICAL payload changes nothing', () => {
    // PagerDuty retries a delivery it did not see a 2xx for, and the retry is
    // byte-identical: same event id, same body, same signature. Every such
    // retry is a chance to open a second war room for one page, or to write a
    // second copy of an event a human is reading as a count of what happened.
    //
    // DISTINCT FROM T003's attach case, and the distinction is the whole point.
    // There, a genuinely NEW event about the same PagerDuty incident attaches
    // and appends. Here, the SAME event arrives twice and must append nothing.
    // The two are told apart by different identities — attach keys on the
    // INCIDENT id, replay on the EVENT id — so a bug that collapsed them would
    // either duplicate rooms or swallow real follow-ups, and only asserting
    // both cases in the same suite catches it either way.
    const PD_INCIDENT = 'PDHARD005';
    const PD_EVENT = 'EV-HARD-005';

    let incidentId: string;
    let afterFirst: TimelineEvent[];
    let countAfterFirst: number;

    it('opens exactly one room on the first delivery', async () => {
      const before = await incidentCount();
      const { raw, header } = sign(envelope(PD_EVENT, PD_INCIDENT));

      const res = await deliver(raw, header);

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('created');
      incidentId = res.body.incidentId as string;
      countAfterFirst = await incidentCount();
      expect(countAfterFirst).toBe(before + 1);

      afterFirst = await timeline(incidentId);
      // The seed pair every automated trigger source writes. Captured rather
      // than assumed, so the comparison below is against what actually landed.
      expect(afterFirst.map((e) => e.type)).toEqual([
        'incident.triggered',
        'severity.proposed',
      ]);
    });

    it('accepts the redelivery as 2xx rather than refusing it', async () => {
      // A 4xx here would be actively harmful: PagerDuty retries a non-2xx with
      // backoff, so refusing a retry is asking for the same retry again. The
      // honest answer to "I already have this" is "accepted, nothing to do".
      const { raw, header } = sign(envelope(PD_EVENT, PD_INCIDENT));

      const res = await deliver(raw, header);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('duplicate');
      // Deliberately no `incidentId` on this outcome: nothing was created or
      // linked by this delivery, and naming a room would imply it did work.
      expect(res.body.incidentId).toBeUndefined();
    });

    it('leaves exactly one incident — the redelivery opened no second room', async () => {
      expect(await incidentCount()).toBe(countAfterFirst);
    });

    it('appends ZERO events for the redelivered provider-side event', async () => {
      // Byte-for-byte, not a length check: a length check passes if the
      // redelivery both appended an event and something else removed one, and
      // it says nothing about an event being rewritten in place.
      expect(await timeline(incidentId)).toEqual(afterFirst);
    });

    it('still attaches a genuinely NEW event after a redelivery', async () => {
      // The failure mode on the other side of this ticket: an over-eager
      // idempotency check that keys on the incident rather than the event
      // would make every follow-up look like a replay, and the room would go
      // silent for the rest of the page. Asserted AFTER the replay above so it
      // runs against a room that has already seen one.
      const before = await incidentCount();
      const { raw, header } = sign(
        envelope('EV-HARD-005B', PD_INCIDENT, {
          eventType: 'incident.escalated',
        }),
      );

      const res = await deliver(raw, header);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ incidentId });
      expect(res.body.status).not.toBe('duplicate');
      expect(await incidentCount()).toBe(before);
      expect((await timeline(incidentId)).length).toBeGreaterThan(
        afterFirst.length,
      );
    });
  });

  // ─── T004 / #420 ───────────────────────────────────────────────────────────
  describe('T004 — every authentication failure is the same answer', () => {
    it('refuses wrong secret, tampered signature and missing header identically', async () => {
      const before = await incidentCount();
      const { raw, header } = sign(envelope('EV-AUTH-001', 'PDAUTH001'));

      // (1) A well-formed signature computed with a secret this organization
      //     never configured — the "someone else's webhook points at us" case.
      const wrongSecret = await deliver(
        raw,
        sign(envelope('EV-AUTH-001', 'PDAUTH001'), FOREIGN_SECRET).header,
      );

      // (2) A signature of the right SHAPE (`v1=` + 64 hex) whose bytes were
      //     altered — it survives the cheap structural check and is refused by
      //     the HMAC comparison itself, so this is the one cause that reaches
      //     the most expensive step. Flipping a hex digit rather than appending
      //     junk is what keeps it there.
      const tampered = await deliver(raw, tamper(header));

      // (3) No header at all — refused on the first, zero-I/O check.
      const missingHeader = await deliver(raw, undefined);

      // (4) A slug that resolves to no organization. Same class, and the one
      //     that turns a difference in the reply into a customer-enumeration
      //     oracle: probe slugs, read off which organizations exist.
      const unknownOrg = await deliver(raw, header, 'pd-hardening-no-such-org');

      // (5) A real organization that has configured no webhook secret. The
      //     fail-closed branch: "we could not check" must answer exactly like
      //     "we checked and it was wrong", never like "verified".
      const notConfigured = await deliver(raw, header, UNCONFIGURED_SLUG);

      // The assertion: not that each is a 401, but that no two of them differ.
      // `assertUniformRejection` compares raw body bytes and fails a set that is
      // uniformly ACCEPTED, so this cannot pass by the guard letting all five in.
      assertUniformRejection(
        [wrongSecret, tampered, missingHeader, unknownOrg, notConfigured],
        {
          labels: [
            'wrong secret',
            'tampered signature',
            'missing signature header',
            'unknown organization slug',
            'organization with no webhook secret configured',
          ],
          expectedStatus: 401,
        },
      );

      // Stated separately because uniformity alone would be satisfied by five
      // identical 401s that had each already written something.
      expect(await incidentCount()).toBe(before);
    });

    it('says nothing in the body about WHICH check failed', async () => {
      // The reason belongs in the audit log. A body that names the failure is
      // the same oracle in a different place — and it is the regression the
      // uniformity assertion above cannot catch on its own, because five
      // identically-verbose bodies are still uniform.
      const { raw, header } = sign(envelope('EV-AUTH-002', 'PDAUTH002'));
      const res = await deliver(raw, tamper(header));

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
    });

    it('creates nothing for a valid signature over a DIFFERENT body', async () => {
      // The signature is over the bytes, so a captured header replayed against
      // altered content must not authenticate the alteration. This is the check
      // that a guard verifying a re-serialized parsed object would silently
      // fail — it would compare a signature against bytes the caller never
      // actually sent.
      const before = await incidentCount();
      const original = sign(envelope('EV-AUTH-003', 'PDAUTH003'));
      const substituted = JSON.stringify(envelope('EV-AUTH-003', 'PDAUTH004'));

      const res = await deliver(substituted, original.header);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
      expect(await incidentCount()).toBe(before);
    });
  });

  // ─── T010 / #426 ───────────────────────────────────────────────────────────
  describe('T010 — a follow-up for a PagerDuty incident we never saw is recorded, not dropped', () => {
    // The edge case spec.md names as "well-formed but unknown alertId, non-create
    // event type". It is reached by an ordinary operational sequence, not an
    // attack: someone points a PagerDuty subscription at Landfall while an
    // incident is already paging, so the first delivery Landfall ever sees for
    // that incident is an `incident.escalated` or `incident.resolved` — the
    // `incident.triggered` that would have opened the room happened before the
    // subscription existed.
    //
    // There are two wrong answers and this block exists to pin the gap between
    // them, because BOTH pass a naive "no incident was created" assertion:
    //
    //   * Opening a room from the follow-up. For `incident.resolved` that
    //     creates a war room for an incident that is already over — a page to
    //     nobody, about nothing.
    //   * Dropping it on the floor. Then the one question worth asking after the
    //     fact — "did Landfall get anything for PD incident X?" — has no answer
    //     anywhere, and a subscription misconfigured for a month looks exactly
    //     like a quiet month.
    //
    // The contract is the third thing: no incident, AND a trace. So the audit
    // assertion below is not decoration on the count assertion — it is the half
    // that distinguishes "correctly ignored" from "silently lost".
    const UNSEEN_ESCALATED = 'PDNEVERSEEN001';
    const UNSEEN_RESOLVED = 'PDNEVERSEEN002';

    /** Every `pagerduty.event.ignored` audit row naming one PD incident id. */
    async function ignoredEntriesFor(pdIncidentId: string) {
      const rows = await stack.prisma.auditLogEntry.findMany({
        where: { action: 'pagerduty.event.ignored' },
        orderBy: { occurredAt: 'asc' },
      });
      return rows.filter(
        (row) =>
          (row.metadata as { pdIncidentId?: string } | null)?.pdIncidentId ===
          pdIncidentId,
      );
    }

    it('answers 200 {status:"ignored"} and opens NO room for an escalation', async () => {
      const before = await incidentCount();

      const { raw, header } = sign(
        envelope('EV-UNSEEN-001', UNSEEN_ESCALATED, {
          eventType: 'incident.escalated',
        }),
      );
      const res = await deliver(raw, header);

      // 200, not a 4xx: PagerDuty did nothing wrong, and a non-2xx here buys a
      // retry loop on a public endpoint for a delivery we have already decided
      // about. Same reasoning as the controller's `unsupported_event_type` arm.
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ignored' });
      // No incident id in the body — there is no room to name, and inventing one
      // would be the "opened a room for a resolved incident" bug in disguise.
      expect(res.body).not.toHaveProperty('incidentId');

      expect(await incidentCount()).toBe(before);
    });

    it('leaves a trace: one audited no-op naming the cause and the event type', async () => {
      // The half a count-only assertion cannot see.
      const entries = await ignoredEntriesFor(UNSEEN_ESCALATED);
      expect(entries).toHaveLength(1);

      const [entry] = entries;
      expect(entry.actorType).toBe('system');
      expect(entry.actorId).toBe('pagerduty');
      // `allowed`, not `denied`: nothing was refused. The delivery authenticated
      // correctly and was processed to a decision — recording it as a denial
      // would put a well-behaved subscription in the same bucket as a forged one.
      expect(entry.outcome).toBe('allowed');
      // Null because there IS no incident to point at. Asserted rather than left
      // implicit: a non-null target here would mean something attached this
      // event to an unrelated room.
      expect(entry.targetId).toBeNull();
      expect(entry.metadata).toMatchObject({
        reason: 'no_linked_incident',
        pdEventType: 'incident.escalated',
        pdIncidentId: UNSEEN_ESCALATED,
      });
    });

    it('does the same for a resolution — the case that must never open a room', async () => {
      const before = await incidentCount();

      const { raw, header } = sign(
        envelope('EV-UNSEEN-002', UNSEEN_RESOLVED, {
          eventType: 'incident.resolved',
          data: { status: 'resolved' },
        }),
      );
      const res = await deliver(raw, header);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ignored' });
      expect(await incidentCount()).toBe(before);

      const entries = await ignoredEntriesFor(UNSEEN_RESOLVED);
      expect(entries).toHaveLength(1);
      expect(entries[0].metadata).toMatchObject({
        reason: 'no_linked_incident',
        pdEventType: 'incident.resolved',
      });
    });

    it('stays ignored when the same unknown incident is delivered repeatedly', async () => {
      // Worth pinning because the replay check reads the TIMELINE, and an
      // ignored delivery writes no timeline event — so a redelivery is not a
      // replay by that mechanism and travels the full path again. The invariant
      // that has to hold is the outcome, not the route it took: still no room,
      // however many times it arrives.
      const before = await incidentCount();

      for (const eventId of ['EV-UNSEEN-003', 'EV-UNSEEN-004']) {
        const { raw, header } = sign(
          envelope(eventId, UNSEEN_ESCALATED, {
            eventType: 'incident.escalated',
          }),
        );
        const res = await deliver(raw, header);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ignored' });
      }

      expect(await incidentCount()).toBe(before);
      // Each delivery is its own audited no-op: three now, not one, because
      // three distinct deliveries genuinely arrived. Collapsing them would lose
      // the "how long has this subscription been misconfigured?" answer.
      expect(await ignoredEntriesFor(UNSEEN_ESCALATED)).toHaveLength(3);
    });

    it('still opens a room when the SAME incident finally sends a triggered', async () => {
      // The other side of the ticket: "ignored" must be a statement about this
      // DELIVERY, not a decision about the PagerDuty incident. An implementation
      // that remembered "we ignored PDNEVERSEEN001" and kept ignoring it would
      // pass every assertion above and silently swallow the real page.
      const before = await incidentCount();

      const { raw, header } = sign(
        envelope('EV-UNSEEN-005', UNSEEN_ESCALATED, {
          eventType: 'incident.triggered',
        }),
      );
      const res = await deliver(raw, header);

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('created');
      expect(res.body.incidentId).toEqual(expect.any(String));
      expect(await incidentCount()).toBe(before + 1);
    });
  });

  /** `deliver` arguments for a correctly-signed envelope, as a tuple. */
  function signedArgs(eventId: string, incidentId: string): [string, string] {
    const { raw, header } = sign(envelope(eventId, incidentId));
    return [raw, header];
  }
});

/**
 * Alter one hex digit of a `v1=<64 hex>` signature, keeping the header's SHAPE
 * valid so it is refused by the HMAC comparison rather than by the cheap
 * structural pre-filter — otherwise "tampered signature" would silently become
 * a second copy of "malformed header" and stop testing the step it names.
 */
function tamper(header: string): string {
  const digit = header.slice(-1);
  return `${header.slice(0, -1)}${digit === '0' ? '1' : '0'}`;
}
