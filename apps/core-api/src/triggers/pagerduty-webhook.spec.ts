// pagerduty-webhook.spec.ts — the core-api half of tasks #237/#238.
//
// The cryptography itself is proven in `libs/triggers/test/pagerduty.spec.ts`.
// What is proven HERE is the wiring that a pure test cannot see, and that is
// where this class of endpoint actually goes wrong:
//
//   * the guard refuses every way a delivery can fail to authenticate, and
//     REFUSES IDENTICALLY, so the route is not a customer-enumeration oracle;
//   * the cheap checks really do run before the expensive ones, so an
//     unauthenticated flood never reaches Postgres or the secret store;
//   * the secret cache fails closed and does not become a DoS amplifier;
//   * the trigger normalizer produces the shape feature 002's resolver expects.

import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { PD_SIGNATURE_HEADER } from '@landfall/triggers';
import {
  PagerDutySignatureGuard,
  type PagerDutyIngestRequest,
} from './pagerduty-signature.guard';
import { PagerDutyWebhookSecrets } from './pagerduty-secrets';
import { WebhookRejectionAudit } from './webhook-rejection-audit';
import { normalizePagerDutyTrigger } from './normalize';
import { PagerDutyWebhookService } from './pagerduty.service';
import { resolveTrigger } from './resolve';
import { parsePdWebhookEnvelope } from '@landfall/triggers';

const SECRET = 'e93facc0-a2b0-4e1a-9d1e-6f2c8a5b4d3e';
// A real UUID: `withTenant` refuses anything else, which is itself part of the
// tenant-isolation guard rail this feature rides on.
const ORG = { id: '11111111-1111-4111-8111-111111111111', slug: 'acme' };

function payload(overrides: Record<string, unknown> = {}) {
  const { data: dataOverride, ...eventOverrides } = overrides;
  return {
    event: {
      id: 'EV-1',
      event_type: 'incident.triggered',
      occurred_at: '2026-08-07T10:15:00Z',
      ...eventOverrides,
      data: {
        id: 'PGR0VU2',
        html_url: 'https://acme.pagerduty.com/incidents/PGR0VU2',
        title: 'Checkout 5xx rate above 2%',
        status: 'triggered',
        urgency: 'high',
        priority: { summary: 'P2' },
        service: { id: 'PF9KMXH', summary: 'checkout-api' },
        escalation_policy: { summary: 'Checkout on-call' },
        ...((dataOverride as Record<string, unknown>) ?? {}),
      },
    },
  };
}

function signed(body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  return {
    raw,
    header: `v1=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`,
  };
}

function request(
  raw: string,
  header: string | undefined,
  slug = ORG.slug,
): PagerDutyIngestRequest {
  return {
    headers: header === undefined ? {} : { [PD_SIGNATURE_HEADER]: header },
    params: { slug },
    ip: '203.0.113.9',
    rawBody: Buffer.from(raw, 'utf8'),
  };
}

function context(req: PagerDutyIngestRequest) {
  return { switchToHttp: () => ({ getRequest: () => req }) } as never;
}

/** A guard wired to spies, so the ORDER of the checks is observable. */
function buildGuard(options: {
  org?: { id: string; slug: string } | null;
  secrets?: string[];
  secretsThrow?: boolean;
}) {
  const findUnique = jest.fn().mockResolvedValue(options.org === undefined ? ORG : options.org);
  const prisma = { organization: { findUnique } } as never;

  const forTenant = jest
    .fn()
    .mockImplementation(async () =>
      options.secretsThrow ? [] : (options.secrets ?? [SECRET]),
    );
  const secrets = { forTenant } as unknown as PagerDutyWebhookSecrets;

  const record = jest.fn().mockResolvedValue(undefined);
  const rejections = { record } as unknown as WebhookRejectionAudit;

  return {
    guard: new PagerDutySignatureGuard(prisma, secrets, rejections),
    findUnique,
    forTenant,
    record,
  };
}

describe('PagerDutySignatureGuard — the trust boundary (task #237)', () => {
  it('admits a correctly signed delivery and hands the parsed event downstream', async () => {
    const { raw, header } = signed(payload());
    const { guard } = buildGuard({});
    const req = request(raw, header);

    await expect(guard.canActivate(context(req))).resolves.toBe(true);
    expect(req.pdOrg).toEqual(ORG);
    expect(req.pdEvent && 'id' in req.pdEvent ? req.pdEvent.id : null).toBe('EV-1');
  });

  it('refuses a forged signature', async () => {
    const { raw } = signed(payload());
    const { guard, record } = buildGuard({});
    const req = request(raw, `v1=${'a'.repeat(64)}`);

    await expect(guard.canActivate(context(req))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(record).toHaveBeenCalledWith(
      'pagerduty',
      'signature_invalid',
      expect.any(String),
      expect.anything(),
    );
    expect(req.pdEvent).toBeUndefined();
  });

  it('refuses a body altered after signing', async () => {
    const { header } = signed(payload());
    const tampered = JSON.stringify(payload({ data: { title: 'nope' } }));
    const { guard } = buildGuard({});
    await expect(
      guard.canActivate(context(request(tampered, header))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses when the tenant has configured no webhook secret', async () => {
    const { raw, header } = signed(payload());
    const { guard, record } = buildGuard({ secrets: [] });
    await expect(guard.canActivate(context(request(raw, header)))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(record).toHaveBeenCalledWith(
      'pagerduty',
      'not_configured',
      expect.any(String),
      expect.anything(),
    );
  });

  it('AN UNKNOWN ORGANIZATION IS INDISTINGUISHABLE FROM A BAD SIGNATURE', async () => {
    // The anti-enumeration property. If these two ever diverge in status code or
    // body, anyone can probe slugs and read off which organizations exist.
    const { raw, header } = signed(payload());

    const unknown = buildGuard({ org: null });
    const badSig = buildGuard({});

    const a = await unknown.guard
      .canActivate(context(request(raw, header, 'does-not-exist')))
      .catch((e) => e as UnauthorizedException);
    const b = await badSig.guard
      .canActivate(context(request(raw, `v1=${'b'.repeat(64)}`)))
      .catch((e) => e as UnauthorizedException);

    expect(a).toBeInstanceOf(UnauthorizedException);
    expect(b).toBeInstanceOf(UnauthorizedException);
    expect((a as UnauthorizedException).getStatus()).toBe(
      (b as UnauthorizedException).getStatus(),
    );
    expect((a as UnauthorizedException).getResponse()).toEqual(
      (b as UnauthorizedException).getResponse(),
    );
    // …and the reason still reaches the audit log, where it is safe.
    expect(unknown.record).toHaveBeenCalledWith(
      'pagerduty',
      'unknown_org',
      expect.any(String),
      expect.anything(),
    );
  });

  it('never reaches Postgres or the secret store without a signature header', async () => {
    const { raw } = signed(payload());
    const { guard, findUnique, forTenant } = buildGuard({});

    await expect(guard.canActivate(context(request(raw, undefined)))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findUnique).not.toHaveBeenCalled();
    expect(forTenant).not.toHaveBeenCalled();
  });

  it('never reaches Postgres or the secret store for a non-PagerDuty body', async () => {
    // The cost-ascending order in one assertion: junk is shed on string work.
    const raw = JSON.stringify({ hello: 'world' });
    const { guard, findUnique, forTenant } = buildGuard({});

    await expect(
      guard.canActivate(context(request(raw, `v1=${'c'.repeat(64)}`))),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(findUnique).not.toHaveBeenCalled();
    expect(forTenant).not.toHaveBeenCalled();
  });

  it('shifts an unhandled-but-valid event type to the controller, not a rejection', async () => {
    const body = payload({ event_type: 'incident.acknowledged' });
    const { raw, header } = signed(body);
    const { guard } = buildGuard({});
    const req = request(raw, header);

    await expect(guard.canActivate(context(req))).resolves.toBe(true);
    expect(req.pdEvent).toEqual({ unsupported: true });
  });

  it('refuses a body over the size cap instead of buffering it', async () => {
    const huge = 'x'.repeat(600 * 1024);
    const { guard, findUnique } = buildGuard({});
    const req: PagerDutyIngestRequest = {
      headers: { [PD_SIGNATURE_HEADER]: `v1=${'d'.repeat(64)}` },
      params: { slug: ORG.slug },
      rawBody: Buffer.from(huge, 'utf8'),
    };
    await expect(guard.canActivate(context(req))).rejects.toBeInstanceOf(BadRequestException);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('does not look up an absurdly long slug', async () => {
    const { raw, header } = signed(payload());
    const { guard, findUnique } = buildGuard({});
    await expect(
      guard.canActivate(context(request(raw, header, 'x'.repeat(500)))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe('PagerDutyWebhookSecrets — fails closed, and cheaply (task #237)', () => {
  function store(overrides: Partial<Record<'list' | 'get', jest.Mock>> = {}) {
    return {
      list:
        overrides.list ??
        jest.fn().mockResolvedValue([
          {
            integrationId: 'pagerduty',
            connectionId: 'default',
            configured: true,
            secretKeys: ['apiToken', 'webhookSecret'],
            nonSecrets: {},
            configuredAt: '',
          },
        ]),
      get:
        overrides.get ??
        jest.fn().mockResolvedValue({ secrets: { webhookSecret: SECRET } }),
      save: jest.fn(),
      remove: jest.fn(),
      recordHealth: jest.fn(),
    };
  }

  it('resolves the secret for every configured connection', async () => {
    const s = store({
      list: jest.fn().mockResolvedValue([
        { integrationId: 'pagerduty', connectionId: 'a', configured: true, secretKeys: ['webhookSecret'], nonSecrets: {}, configuredAt: '' },
        { integrationId: 'pagerduty', connectionId: 'b', configured: true, secretKeys: ['webhookSecret'], nonSecrets: {}, configuredAt: '' },
      ]),
      get: jest
        .fn()
        .mockResolvedValueOnce({ secrets: { webhookSecret: 'one' } })
        .mockResolvedValueOnce({ secrets: { webhookSecret: 'two' } }),
    });
    const secrets = new PagerDutyWebhookSecrets(s as never);
    await expect(secrets.forTenant('t1')).resolves.toEqual(['one', 'two']);
  });

  it('ignores connections for other providers and unconfigured ones', async () => {
    const s = store({
      list: jest.fn().mockResolvedValue([
        { integrationId: 'datadog', connectionId: 'default', configured: true, secretKeys: ['webhookSecret'], nonSecrets: {}, configuredAt: '' },
        { integrationId: 'pagerduty', connectionId: 'x', configured: false, secretKeys: ['webhookSecret'], nonSecrets: {}, configuredAt: '' },
        { integrationId: 'pagerduty', connectionId: 'y', configured: true, secretKeys: ['apiToken'], nonSecrets: {}, configuredAt: '' },
      ]),
    });
    const secrets = new PagerDutyWebhookSecrets(s as never);
    await expect(secrets.forTenant('t1')).resolves.toEqual([]);
    expect(s.get).not.toHaveBeenCalled();
  });

  it('returns nothing — never "accept anything" — when the secret store is down', async () => {
    const s = store({ list: jest.fn().mockRejectedValue(new Error('secrets manager down')) });
    const secrets = new PagerDutyWebhookSecrets(s as never);
    await expect(secrets.forTenant('t1')).resolves.toEqual([]);
  });

  it('caches so a flood cannot amplify into the secret store', async () => {
    const s = store();
    const secrets = new PagerDutyWebhookSecrets(s as never);
    for (let i = 0; i < 25; i += 1) {
      await secrets.forTenant('t1');
    }
    expect(s.list).toHaveBeenCalledTimes(1);
    expect(s.get).toHaveBeenCalledTimes(1);
  });

  it('caches a FAILED resolution too, so an outage cannot amplify itself', async () => {
    const s = store({ list: jest.fn().mockRejectedValue(new Error('down')) });
    const secrets = new PagerDutyWebhookSecrets(s as never);
    await secrets.forTenant('t1');
    await secrets.forTenant('t1');
    expect(s.list).toHaveBeenCalledTimes(1);
  });

  it('re-reads after an explicit invalidate, so a rotation takes effect', async () => {
    const s = store();
    const secrets = new PagerDutyWebhookSecrets(s as never);
    await secrets.forTenant('t1');
    secrets.invalidate('t1');
    await secrets.forTenant('t1');
    expect(s.list).toHaveBeenCalledTimes(2);
  });
});

describe('PagerDutyWebhookService — open, attach, or neither (task #238)', () => {
  // The DECISION is stubbed here, not the branching. What the two raw SQL
  // predicates actually match against real rows belongs to the Testcontainers
  // integration suite; what is proven here is that each decision leads to
  // exactly one outcome, and in particular that no path ever opens a second
  // incident for a PagerDuty incident we already know about.
  function build(decision: { replay: boolean; linkedIncidentId: string | null }) {
    const ingestPagerDuty = jest.fn().mockResolvedValue({
      incidentId: 'inc-new',
      tenantId: ORG.id,
      entity: { kind: 'service', id: 'checkout-api' },
      proposedSeverity: 'sev2',
      workspaceUrl: 'https://app.test/o/acme/incidents/inc-new',
    });
    const appendSystemEvent = jest.fn().mockResolvedValue({});
    const aggregate = jest.fn().mockResolvedValue({ _max: { seq: 4n } });
    // `withTenant` opens a real transaction and sets the RLS GUC; the fake
    // client just runs the callback so `nextSeq` exercises its own logic.
    const tx = { timelineEvent: { aggregate }, $executeRaw: jest.fn() };
    const prisma = {
      timelineEvent: { aggregate },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    };

    const service = new PagerDutyWebhookService(
      prisma as never,
      { appendSystemEvent } as never,
      { ingestPagerDuty } as never,
      { record: jest.fn().mockResolvedValue(undefined) } as never,
      { webBaseUrl: 'https://app.test' } as never,
    );
    type Decider = { decide: () => Promise<typeof decision> };
    jest.spyOn(service as unknown as Decider, 'decide').mockResolvedValue(decision);
    return { service, ingestPagerDuty, appendSystemEvent };
  }

  function event(overrides: Record<string, unknown> = {}) {
    const p = parsePdWebhookEnvelope(payload(overrides));
    if (p === null || 'unsupported' in p) {
      throw new Error('fixture must parse');
    }
    return p;
  }

  it('opens an incident for a PagerDuty incident it has never seen', async () => {
    const { service, ingestPagerDuty } = build({ replay: false, linkedIncidentId: null });
    await expect(service.ingest(ORG, event())).resolves.toMatchObject({
      status: 'created',
      incidentId: 'inc-new',
      httpStatus: 201,
    });
    expect(ingestPagerDuty).toHaveBeenCalledTimes(1);
    // The externalRef is what makes the room findable again.
    expect(ingestPagerDuty.mock.calls[0][2]).toEqual({
      system: 'pagerduty',
      id: 'PGR0VU2',
      deliveryId: 'EV-1',
      url: 'https://acme.pagerduty.com/incidents/PGR0VU2',
    });
  });

  it('NEVER opens a second incident for a PagerDuty incident already linked', async () => {
    const { service, ingestPagerDuty, appendSystemEvent } = build({
      replay: false,
      linkedIncidentId: 'inc-existing',
    });
    await expect(service.ingest(ORG, event())).resolves.toMatchObject({
      status: 'linked',
      incidentId: 'inc-existing',
      httpStatus: 200,
    });
    expect(ingestPagerDuty).not.toHaveBeenCalled();
    expect(appendSystemEvent).not.toHaveBeenCalled();
  });

  it('appends an escalation to the linked room at the next sequence', async () => {
    const { service, appendSystemEvent } = build({
      replay: false,
      linkedIncidentId: 'inc-existing',
    });
    await expect(
      service.ingest(ORG, event({ event_type: 'incident.escalated', id: 'EV-2' })),
    ).resolves.toMatchObject({ status: 'appended', incidentId: 'inc-existing', httpStatus: 200 });

    const [slug, incidentId, dto, actor] = appendSystemEvent.mock.calls[0];
    expect(slug).toBe('acme');
    expect(incidentId).toBe('inc-existing');
    expect(dto.type).toBe('pagerduty.escalated');
    expect(dto.expectedSeq).toBe(5);
    expect(dto.payload.externalRef).toMatchObject({ id: 'PGR0VU2', deliveryId: 'EV-2' });
    expect(actor).toBe('pagerduty');
  });

  it('records a resolution WITHOUT closing the war room (Principle V)', async () => {
    const { service, appendSystemEvent } = build({
      replay: false,
      linkedIncidentId: 'inc-existing',
    });
    await service.ingest(ORG, event({ event_type: 'incident.resolved', id: 'EV-3' }));

    const types = appendSystemEvent.mock.calls.map((c) => c[0 + 2].type);
    expect(types).toEqual(['pagerduty.resolved']);
    expect(types).not.toContain('status.changed');
  });

  it('treats a replayed delivery as a 200 no-op, never a retry-inducing error', async () => {
    const { service, ingestPagerDuty, appendSystemEvent } = build({
      replay: true,
      linkedIncidentId: null,
    });
    await expect(service.ingest(ORG, event())).resolves.toEqual({
      status: 'duplicate',
      httpStatus: 200,
    });
    expect(ingestPagerDuty).not.toHaveBeenCalled();
    expect(appendSystemEvent).not.toHaveBeenCalled();
  });

  it('ignores a follow-up with no room to attach to — never opens one from it', async () => {
    // A `resolved` arriving first would otherwise open an incident that is
    // already over.
    const { service, ingestPagerDuty } = build({ replay: false, linkedIncidentId: null });
    await expect(
      service.ingest(ORG, event({ event_type: 'incident.resolved' })),
    ).resolves.toEqual({ status: 'ignored', httpStatus: 200 });
    expect(ingestPagerDuty).not.toHaveBeenCalled();
  });

  it('RETRIES A LOST SEQ RACE INSTEAD OF 409-ing AN AUTHENTIC DELIVERY', async () => {
    // Two legitimate follow-ups for one incident (an escalation then a
    // resolution seconds later) are NOT replays, so nothing dedupes them and
    // both can compute the same next seq. The loser must recompute — a 409
    // escaping here would make PagerDuty retry with backoff and eventually
    // disable the subscription, which is what this file's header forbids.
    const { service, appendSystemEvent } = build({
      replay: false,
      linkedIncidentId: 'inc-existing',
    });
    appendSystemEvent
      .mockRejectedValueOnce(new ConflictException('expectedSeq stale, retry'))
      .mockResolvedValueOnce({});

    await expect(
      service.ingest(ORG, event({ event_type: 'incident.resolved', id: 'EV-9' })),
    ).resolves.toMatchObject({ status: 'appended', httpStatus: 200 });
    expect(appendSystemEvent).toHaveBeenCalledTimes(2);
  });

  it('gives up after a bounded number of seq retries rather than looping', async () => {
    const { service, appendSystemEvent } = build({
      replay: false,
      linkedIncidentId: 'inc-existing',
    });
    appendSystemEvent.mockRejectedValue(new ConflictException('expectedSeq stale, retry'));

    await expect(
      service.ingest(ORG, event({ event_type: 'incident.escalated', id: 'EV-10' })),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(appendSystemEvent).toHaveBeenCalledTimes(3);
  });

  it('propagates a non-conflict append failure immediately, without retrying', async () => {
    const { service, appendSystemEvent } = build({
      replay: false,
      linkedIncidentId: 'inc-existing',
    });
    appendSystemEvent.mockRejectedValue(new Error('database is on fire'));

    await expect(
      service.ingest(ORG, event({ event_type: 'incident.escalated', id: 'EV-11' })),
    ).rejects.toThrow('database is on fire');
    expect(appendSystemEvent).toHaveBeenCalledTimes(1);
  });
});

describe('PagerDutyWebhookService.decide — the tenant boundary (task #238)', () => {
  // These assert the SQL itself, not what it matches. That is deliberate: RLS
  // is INERT on the only environment this is verified against (dev's
  // DATABASE_URL is a Postgres superuser, exempt from it), so the explicit
  // `tenant_id` predicate IS the isolation boundary here — the same reason
  // `IncidentsService.listIncidents` carries a redundant-looking one. A test
  // that only checked returned rows against a fake would pass just as happily
  // with the predicate deleted.
  function buildForDecide() {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const locks: unknown[][] = [];
    const $queryRaw = jest.fn((sql: { text: string; values: unknown[] }) => {
      queries.push({ text: sql.text, values: sql.values });
      return Promise.resolve([]);
    });
    const $executeRaw = jest.fn((...args: unknown[]) => {
      locks.push(args);
      return Promise.resolve(1);
    });
    const tx = { $queryRaw, $executeRaw };
    const prisma = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) };
    const service = new PagerDutyWebhookService(
      prisma as never,
      { appendSystemEvent: jest.fn() } as never,
      { ingestPagerDuty: jest.fn() } as never,
      { record: jest.fn().mockResolvedValue(undefined) } as never,
      { webBaseUrl: 'https://app.test' } as never,
    );
    return { service, queries, locks };
  }

  function decideOn(service: PagerDutyWebhookService) {
    const p = parsePdWebhookEnvelope(payload());
    if (p === null || 'unsupported' in p) {
      throw new Error('fixture must parse');
    }
    type Decider = { decide: (t: string, e: typeof p) => Promise<unknown> };
    return (service as unknown as Decider).decide(ORG.id, p);
  }

  it('SCOPES BOTH LOOKUPS TO THE CALLING TENANT, NEVER THE WHOLE TABLE', async () => {
    const { service, queries } = buildForDecide();
    await decideOn(service);

    // Concretely: without this, a tenant holding a valid secret for their own
    // connection could send a correctly-signed follow-up naming ANOTHER
    // tenant's PagerDuty incident id — not a secret, it is in the incident URL
    // — and both write to that tenant's timeline and read its raw incident
    // UUID back out of the response body.
    expect(queries).toHaveLength(2);
    for (const q of queries) {
      expect(q.text).toMatch(/tenant_id\s*=\s*\$\d+/);
      expect(q.values).toContain(ORG.id);
    }
  });

  it('discriminates the advisory lock by tenant, so unrelated orgs never serialize', async () => {
    const { service, locks } = buildForDecide();
    await decideOn(service);

    // The GUC set by `withTenant` is the first $executeRaw; the lock is ours.
    const lockValues = locks.flatMap((args) => args.slice(1).flat());
    expect(lockValues).toContain(`pd:${ORG.id}:PGR0VU2`);
  });
});

describe('normalizePagerDutyTrigger → feature 002 resolution (task #238)', () => {
  function parsed(body: unknown) {
    const p = parsePdWebhookEnvelope(body);
    if (p === null || 'unsupported' in p) {
      throw new Error('fixture must parse');
    }
    return p;
  }

  it('produces the entity hint the existing resolver already understands', () => {
    const t = normalizePagerDutyTrigger(parsed(payload()));
    expect(t.source).toBe('pagerduty');
    expect(t.entityHints).toEqual(['service:checkout-api']);
    expect(resolveTrigger(t).entity).toEqual({ kind: 'service', id: 'checkout-api' });
  });

  it('maps PagerDuty priority to the timeline severity vocabulary', () => {
    expect(resolveTrigger(normalizePagerDutyTrigger(parsed(payload()))).proposedSeverity).toBe(
      'sev2',
    );
    const p1 = payload({ data: { priority: { summary: 'P1' } } });
    expect(resolveTrigger(normalizePagerDutyTrigger(parsed(p1))).proposedSeverity).toBe('sev1');
  });

  it('falls back to urgency, with a basis that names what it used', () => {
    const noPriority = payload({ data: { priority: null, urgency: 'low' } });
    const r = resolveTrigger(normalizePagerDutyTrigger(parsed(noPriority)));
    expect(r.proposedSeverity).toBe('sev4');
    expect(r.severityBasis).toContain('urgency=low');
  });

  it('never claims a provenance it does not have', () => {
    // The defect class task #235 recorded: a source falling through to another
    // source's branch and being stamped with a basis string that is simply false.
    const r = resolveTrigger(normalizePagerDutyTrigger(parsed(payload())));
    expect(r.severityBasis).toContain('pagerduty');
    expect(r.severityBasis).not.toContain('cloudwatch');
    expect(r.severityBasis).not.toContain('datadog');
  });

  it('carries the escalation policy into the summary a responder reads', () => {
    expect(normalizePagerDutyTrigger(parsed(payload())).rawSummary).toContain(
      'Checkout on-call',
    );
  });
});
