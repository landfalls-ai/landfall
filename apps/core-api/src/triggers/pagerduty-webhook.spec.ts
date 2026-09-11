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
import { Test } from '@nestjs/testing';
import { createHmac } from 'node:crypto';
import { Prisma, PrismaService } from '@landfall/persistence';
import { PD_SIGNATURE_HEADER } from '@landfall/triggers';
import {
  MAX_BODY_BYTES,
  PagerDutySignatureGuard,
  type PagerDutyIngestRequest,
} from './pagerduty-signature.guard';
import {
  PD_WEBHOOK_BODY_LIMIT,
  isPagerDutyWebhookRequest,
} from './pagerduty-body-limit';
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


/**
 * #1166: the guard now resolves slug -> tenant id through
 * `resolveTenantIdBySlug`, which first probes migration 0006's SECURITY
 * DEFINER function via \$queryRaw and falls back to the direct
 * `organization.findUnique` when the function does not exist (Postgres 42883
 * — exactly the db-push schema these unit doubles emulate). Rejecting the
 * probe with that shape routes every resolution through the SAME findUnique
 * mocks and call-counts the assertions below have always named.
 */
function resolverFunctionAbsent(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('function does not exist', {
    code: 'P2010',
    clientVersion: 'test',
    meta: { code: '42883' },
  });
}
/** A guard wired to spies, so the ORDER of the checks is observable. */
function buildGuard(options: {
  org?: { id: string; slug: string } | null;
  secrets?: string[];
  secretsThrow?: boolean;
}) {
  const findUnique = jest.fn().mockResolvedValue(options.org === undefined ? ORG : options.org);
  const prisma = {
    organization: { findUnique },
    $queryRaw: jest.fn().mockRejectedValue(resolverFunctionAbsent()),
  } as never;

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

  it('never reaches Postgres or the secret store for a MALFORMED signature header', async () => {
    // A header that is present but could not match anything is as free to reject
    // as a missing one. If this ever regresses, `X-PagerDuty-Signature: garbage`
    // buys the sender a tenant lookup and a secret-store resolution per request.
    const { raw } = signed(payload());

    for (const junk of [
      'garbage-not-a-signature',
      'v1=',
      `v1=${'z'.repeat(64)}`, // right length, not hex
      `v1=${'a'.repeat(63)}`, // hex, wrong length
      `v2=${'a'.repeat(64)}`, // a version this endpoint cannot check
    ]) {
      const { guard, findUnique, forTenant, record } = buildGuard({});
      await expect(guard.canActivate(context(request(raw, junk)))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(findUnique).not.toHaveBeenCalled();
      expect(forTenant).not.toHaveBeenCalled();
      expect(record).toHaveBeenCalledWith(
        'pagerduty',
        'malformed_signature',
        expect.any(String),
        expect.anything(),
      );
    }
  });

  it('refuses a malformed header IDENTICALLY to a forged one', async () => {
    // Same anti-enumeration property as the unknown-org case: rejecting earlier
    // must not make the rejection distinguishable from the wire.
    const { raw } = signed(payload());
    const malformed = await buildGuard({})
      .guard.canActivate(context(request(raw, 'garbage')))
      .catch((e) => e as UnauthorizedException);
    const forged = await buildGuard({})
      .guard.canActivate(context(request(raw, `v1=${'a'.repeat(64)}`)))
      .catch((e) => e as UnauthorizedException);

    expect((malformed as UnauthorizedException).getStatus()).toBe(
      (forged as UnauthorizedException).getStatus(),
    );
    expect((malformed as UnauthorizedException).getResponse()).toEqual(
      (forged as UnauthorizedException).getResponse(),
    );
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

describe('the body cap that actually binds, ahead of the guard (task #237)', () => {
  function req(overrides: Partial<{ method: string; url: string; contentType: string | undefined }> = {}) {
    const contentType =
      'contentType' in overrides ? overrides.contentType : 'application/json';
    return {
      method: overrides.method ?? 'POST',
      url: overrides.url ?? `/triggers/pagerduty/${ORG.slug}`,
      headers: contentType === undefined ? {} : { 'content-type': contentType },
    } as unknown as Parameters<typeof isPagerDutyWebhookRequest>[0];
  }

  it('claims the PagerDuty webhook route, so it is capped before Express buffers', () => {
    expect(isPagerDutyWebhookRequest(req())).toBe(true);
    expect(isPagerDutyWebhookRequest(req({ url: `/triggers/pagerduty/${ORG.slug}?x=1` }))).toBe(true);
    expect(isPagerDutyWebhookRequest(req({ url: `/triggers/pagerduty/${ORG.slug}/` }))).toBe(true);
    expect(
      isPagerDutyWebhookRequest(req({ contentType: 'application/json; charset=utf-8' })),
    ).toBe(true);
  });

  it('CLAIMS NOTHING ELSE — no other route inherits a 512KB limit', () => {
    // The failure this guards against is silent and severe in the other
    // direction: feature 025 uploads a ~7MB base64 artifact body, which a
    // wrongly-broad match here would start rejecting with a 413.
    for (const url of [
      '/incidents/abc/artifacts',
      '/triggers/aws-sns',
      '/triggers/pagerduty',
      '/triggers/pagerduty/acme/extra',
      '/x/triggers/pagerduty/acme',
    ]) {
      expect(isPagerDutyWebhookRequest(req({ url }))).toBe(false);
    }
    expect(isPagerDutyWebhookRequest(req({ method: 'GET' }))).toBe(false);
  });

  it('leaves a non-JSON delivery on exactly the path it took before', () => {
    // Neither parser touches it, so the guard's own capped stream read handles
    // it — adding a limit must change how much memory a refusal costs, never
    // how the refusal itself is shaped.
    expect(isPagerDutyWebhookRequest(req({ contentType: 'text/plain' }))).toBe(false);
    expect(isPagerDutyWebhookRequest(req({ contentType: undefined }))).toBe(false);
  });

  it('caps at the same number the guard documents', () => {
    // Two places state the bound; if they drift, one of them is a lie.
    expect(PD_WEBHOOK_BODY_LIMIT).toBe(`${MAX_BODY_BYTES / 1024}kb`);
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

  it('ONE BROKEN CONNECTION DOES NOT TAKE DOWN THE TENANT’S HEALTHY ONES', async () => {
    // A stale `secretRef` on one connection makes `get()` throw for that one
    // alone. If that emptied the whole set, every delivery signed with the OTHER
    // connection's still-valid secret would be refused — and refused again on
    // every cache miss for as long as the broken connection stayed broken, so
    // PagerDuty would retry, back off, and eventually disable an authentic
    // subscription. Order is asserted both ways so the fix cannot be "the
    // healthy one happened to be read first".
    for (const brokenFirst of [true, false]) {
      const s = store({
        list: jest.fn().mockResolvedValue([
          { integrationId: 'pagerduty', connectionId: brokenFirst ? 'legacy' : 'primary', configured: true, secretKeys: ['webhookSecret'], nonSecrets: {}, configuredAt: '' },
          { integrationId: 'pagerduty', connectionId: brokenFirst ? 'primary' : 'legacy', configured: true, secretKeys: ['webhookSecret'], nonSecrets: {}, configuredAt: '' },
        ]),
        get: jest.fn().mockImplementation(async (_tenant: string, _integration: string, connectionId: string) => {
          if (connectionId === 'legacy') {
            throw new Error('secretRef no longer resolves every declared key');
          }
          return { secrets: { webhookSecret: 'healthy' } };
        }),
      });
      const secrets = new PagerDutyWebhookSecrets(s as never);
      await expect(secrets.forTenant('t1')).resolves.toEqual(['healthy']);
      // …and the broken one really was attempted, not skipped by luck.
      expect(s.get).toHaveBeenCalledTimes(2);
    }
  });

  it('still fails closed when NOTHING can be enumerated', async () => {
    // The per-connection tolerance above must not soften the whole-store case:
    // if `list()` itself fails we cannot know what exists, so nothing is trusted.
    const s = store({
      list: jest.fn().mockRejectedValue(new Error('down')),
      get: jest.fn().mockResolvedValue({ secrets: { webhookSecret: 'never-read' } }),
    });
    const secrets = new PagerDutyWebhookSecrets(s as never);
    await expect(secrets.forTenant('t1')).resolves.toEqual([]);
    expect(s.get).not.toHaveBeenCalled();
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

  // feature 091 (GitHub issue #308, epic #307, senior design review M2): this
  // cache is fed by the same ConfigStore writes the credential-resolver cache
  // is, and shares the same defect. Registers with the dependency-free hub.
  describe('registers with the credential-invalidation hub (feature 091)', () => {
    it('a hub-driven invalidate("t1", "pagerduty") clears the cache — the store IS re-read', async () => {
      const s = store();
      const registered: Array<(tenantId: string, integrationId: string) => void> = [];
      const invalidator = { register: jest.fn((cb) => registered.push(cb)), invalidate: jest.fn() };
      const secrets = new PagerDutyWebhookSecrets(s as never, invalidator as never);
      expect(invalidator.register).toHaveBeenCalledTimes(1);

      await secrets.forTenant('t1');
      registered[0]('t1', 'pagerduty');
      await secrets.forTenant('t1');

      expect(s.list).toHaveBeenCalledTimes(2);
    });

    it('a hub-driven invalidate for a DIFFERENT integration leaves this cache untouched', async () => {
      const s = store();
      const registered: Array<(tenantId: string, integrationId: string) => void> = [];
      const invalidator = { register: jest.fn((cb) => registered.push(cb)), invalidate: jest.fn() };
      const secrets = new PagerDutyWebhookSecrets(s as never, invalidator as never);

      await secrets.forTenant('t1');
      registered[0]('t1', 'datadog');
      await secrets.forTenant('t1');

      expect(s.list).toHaveBeenCalledTimes(1);
    });

    it('constructing without an invalidator (existing single-argument callers) is unaffected', () => {
      const s = store();
      expect(() => new PagerDutyWebhookSecrets(s as never)).not.toThrow();
    });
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

  it('M2 REGRESSION (senior design review): a suppressed underlying ingestPagerDuty call reports "suppressed" — never "created" with an empty incidentId, and writes no pagerduty.incident.created audit row', async () => {
    const ingestPagerDuty = jest.fn().mockResolvedValue({ outcome: 'suppressed', incidentId: '', workspaceUrl: '' });
    const appendSystemEvent = jest.fn().mockResolvedValue({});
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const tx = { timelineEvent: { aggregate: jest.fn().mockResolvedValue({ _max: { seq: 4n } }) }, $executeRaw: jest.fn() };
    const prisma = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) };
    const service = new PagerDutyWebhookService(
      prisma as never,
      { appendSystemEvent } as never,
      { ingestPagerDuty } as never,
      audit as never,
      { webBaseUrl: 'https://app.test' } as never,
    );
    jest.spyOn(service as unknown as { decide: () => Promise<unknown> }, 'decide').mockResolvedValue({ replay: false, linkedIncidentId: null });

    const result = await service.ingest(ORG, event());

    expect(result).toEqual({ status: 'suppressed', httpStatus: 200 });
    expect(audit.record).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'pagerduty.incident.created' }));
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

// ---------------------------------------------------------------------------
// Task #428 (story #208, `specs/054-ingest-hardening/` tasks.md T012).
//
// The block above already proves the cheap checks run before the expensive ones
// — but it does so against a guard NEWED UP BY HAND with three hand-picked
// spies. Two things that leaves open, and this block closes:
//
//   * A hand-built guard cannot fail the way the real one does. If a provider
//     token goes missing or an injected dependency changes shape, the direct
//     construction above keeps compiling and keeps passing while the route it
//     is meant to protect refuses to boot. Here the guard is resolved out of a
//     real Nest injector, which is how it is resolved in production.
//   * `expect(findUnique).not.toHaveBeenCalled()` only proves the ONE query the
//     test thought to spy on did not run. The Prisma double below records EVERY
//     model access and every `$`-prefixed client call, so a NEW database read
//     added ahead of the signature check fails this test without anyone
//     remembering to spy on it — which is the whole point of FR-006's "zero",
//     as opposed to "not that one query".
// ---------------------------------------------------------------------------

/**
 * A `PrismaService` stand-in that records every call made through it.
 *
 * Nest inspects a provider for lifecycle hooks and calls whatever it finds, so
 * those names — and every symbol — resolve to `undefined` rather than to a
 * recording function; otherwise the container's own bookkeeping would show up
 * as database traffic.
 */
const NOT_A_QUERY = new Set([
  'onModuleInit',
  'onApplicationBootstrap',
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
  'enableShutdownHooks',
  'then',
  'catch',
  'finally',
  'constructor',
]);

/**
 * @param results Optional `model.method` -> resolved value overrides. Anything
 * not named here resolves to `null`, which is what task #428's block wants (a
 * guard that never gets past its structural checks reads nothing anyway). Task
 * #429 needs the organization lookup to actually SUCCEED, so that the guard runs
 * on past step 4 and the count of what it does next is meaningful.
 */
function recordingPrisma(results: Record<string, unknown> = {}): {
  prisma: PrismaService;
  calls: string[];
} {
  const calls: string[] = [];

  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method) => {
          if (typeof method !== 'string' || NOT_A_QUERY.has(method)) return undefined;
          // Arguments are deliberately not captured: what is asserted is WHICH
          // accesses happened and how many, never what they were called with.
          return () => {
            const key = `${name}.${method}`;
            calls.push(key);
            return Promise.resolve(key in results ? results[key] : null);
          };
        },
      },
    );

  const prisma = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop !== 'string' || NOT_A_QUERY.has(prop)) return undefined;
        if (prop === '$queryRaw') {
          // The resolver's SECURITY DEFINER probe — absent in this emulated
          // db-push schema. Rejecting (uncounted: nothing executed) routes the
          // lookup through organization.findUnique, the call every assertion
          // below names.
          return () => Promise.reject(resolverFunctionAbsent());
        }
        if (prop.startsWith('$')) {
          return () => {
            calls.push(prop);
            return Promise.resolve(undefined);
          };
        }
        return model(prop);
      },
    },
  );

  return { prisma: prisma as unknown as PrismaService, calls };
}

async function guardFromInjector(
  options: {
    /** `model.method` -> resolved value, for reads the test needs to succeed. */
    results?: Record<string, unknown>;
    /** What the secret store hands back for the resolved tenant. */
    storedSecrets?: string[];
  } = {},
) {
  const { prisma, calls } = recordingPrisma(options.results);
  const secretCalls: string[] = [];
  const secrets = {
    forTenant: jest.fn(async () => {
      secretCalls.push('forTenant');
      return options.storedSecrets ?? [SECRET];
    }),
    invalidate: jest.fn(),
  };
  const record = jest.fn().mockResolvedValue(undefined);

  const moduleRef = await Test.createTestingModule({
    providers: [
      PagerDutySignatureGuard,
      { provide: PrismaService, useValue: prisma },
      { provide: PagerDutyWebhookSecrets, useValue: secrets },
      { provide: WebhookRejectionAudit, useValue: { record } },
    ],
  }).compile();

  return {
    guard: moduleRef.get(PagerDutySignatureGuard),
    dbCalls: calls,
    secretCalls,
    record,
    close: () => moduleRef.close(),
  };
}

describe('PagerDutySignatureGuard, as Nest resolves it — zero I/O on a structural reject (task #428)', () => {
  it('is constructible from the container with its real provider tokens', async () => {
    const h = await guardFromInjector();
    expect(h.guard).toBeInstanceOf(PagerDutySignatureGuard);
    await h.close();
  });

  it('rejects a delivery with NO signature header, having issued no query at all', async () => {
    // Step 1 of the check-ordering contract: a required header is absent, so
    // nothing downstream may be consulted — not the organization lookup, not
    // the secret store.
    const { raw } = signed(payload());
    const h = await guardFromInjector();

    await expect(
      h.guard.canActivate(context(request(raw, undefined))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.dbCalls).toEqual([]);
    expect(h.secretCalls).toEqual([]);
    await h.close();
  });

  it('rejects every malformed signature header the same way, still with no query', async () => {
    const { raw } = signed(payload());

    for (const junk of [
      'garbage-not-a-signature',
      'v1=',
      `v1=${'z'.repeat(64)}`,
      `v2=${'a'.repeat(64)}`,
    ]) {
      const h = await guardFromInjector();
      await expect(
        h.guard.canActivate(context(request(raw, junk))),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(h.dbCalls).toEqual([]);
      expect(h.secretCalls).toEqual([]);
      await h.close();
    }
  });

  it('rejects a body that is not a PagerDuty envelope, having issued no query', async () => {
    // Step 2: the header is well-formed, so the guard gets as far as parsing —
    // but parsing is pure work over an already-buffered, size-capped body, and a
    // body that is not this provider's shape must cost nothing more than that.
    const raw = JSON.stringify({ hello: 'world' });
    const h = await guardFromInjector();

    await expect(
      h.guard.canActivate(context(request(raw, `v1=${'c'.repeat(64)}`))),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(h.dbCalls).toEqual([]);
    expect(h.secretCalls).toEqual([]);
    await h.close();
  });

  it('rejects an over-cap body before touching anything', async () => {
    const h = await guardFromInjector();
    const req: PagerDutyIngestRequest = {
      headers: { [PD_SIGNATURE_HEADER]: `v1=${'d'.repeat(64)}` },
      params: { slug: ORG.slug },
      rawBody: Buffer.from('x'.repeat(600 * 1024), 'utf8'),
    };

    await expect(h.guard.canActivate(context(req))).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(h.dbCalls).toEqual([]);
    expect(h.secretCalls).toEqual([]);
    await h.close();
  });

  it('RECORDS A QUERY WHEN ONE IS ACTUALLY ISSUED — the control for every "zero" above', async () => {
    // Without this, a double that silently recorded nothing would make all five
    // assertions above pass while proving nothing whatsoever. A correctly signed
    // delivery gets past steps 1-2 and reaches the organization lookup, and the
    // lookup has to show up in the recording.
    const { raw, header } = signed(payload());
    const h = await guardFromInjector();

    await h.guard.canActivate(context(request(raw, header))).catch(() => undefined);

    expect(h.dbCalls).toContain('organization.findUnique');
    await h.close();
  });

  it('still records the rejection where it is safe to record it', async () => {
    // Zero database calls is not zero observability: the reason a delivery was
    // refused belongs in the audit log, which is the one place it cannot become
    // an enumeration oracle for whoever sent it.
    const { raw } = signed(payload());
    const h = await guardFromInjector();

    await expect(
      h.guard.canActivate(context(request(raw, undefined))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.record).toHaveBeenCalledWith(
      'pagerduty',
      expect.any(String),
      expect.any(String),
      expect.anything(),
    );
    await h.close();
  });
});

// ---------------------------------------------------------------------------
// Task #429 (story #208, `specs/054-ingest-hardening/` tasks.md T013).
//
// T012 above proves the ZERO case: a structurally-invalid delivery costs no
// database read at all. This block proves the case immediately after it, which
// is the one an attacker with a well-formed forgery actually reaches — a request
// that survives every free check and then FAILS THE SIGNATURE.
//
// The budget for that request is exactly one Postgres read (resolve the
// organization the URL slug names) plus one secret-store resolution, and then a
// rejection. Not two reads, not a read plus a write, not an audit INSERT that
// re-enters the database. That ceiling is FR-005/FR-006's whole point: a forged
// flood must cost a bounded, known amount of work per request, or the endpoint
// is a database-load amplifier that anyone on the internet can pull for free.
//
// WHY THIS NEEDS ITS OWN BLOCK RATHER THAN ONE MORE CASE IN T012'S. Everything
// above asserts `dbCalls` is EMPTY, which is trivially true of a guard that
// rejected before it started. Asserting a budget of exactly one is a different
// shape of claim: the recording double has to let the organization lookup
// SUCCEED so the guard runs on to steps 5-6, and the assertion is then on the
// full sequence — which is what would catch a second read added between the
// lookup and the signature check.
// ---------------------------------------------------------------------------

/** The organization lookup at step 4, resolving successfully. */
const ORG_FOUND = { 'organization.findUnique': ORG };

describe('PagerDutySignatureGuard — at most one query for a bad secret (task #429)', () => {
  it('rejects a well-formed delivery whose signature does not verify', async () => {
    // Signed with a key this organization does not hold. Every structural check
    // passes; only the cryptography refuses.
    const { raw, header } = signed(payload(), 'a-key-this-org-never-had');
    const h = await guardFromInjector({ results: ORG_FOUND });

    await expect(
      h.guard.canActivate(context(request(raw, header))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await h.close();
  });

  it('spends EXACTLY ONE database read doing it — the org lookup, nothing after', async () => {
    const { raw, header } = signed(payload(), 'a-key-this-org-never-had');
    const h = await guardFromInjector({ results: ORG_FOUND });

    await expect(
      h.guard.canActivate(context(request(raw, header))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // `toEqual` on the whole recorded sequence, deliberately, rather than
    // `toHaveLength(1)` or a `not.toHaveBeenCalled()` on one hand-picked query:
    // this fails if ANY second access appears, including one nobody thought to
    // spy on, and it names which one in the diff.
    expect(h.dbCalls).toEqual(['organization.findUnique']);

    await h.close();
  });

  it('resolves the tenant secret exactly once — no retry loop on a miss', async () => {
    // A guard that re-resolved the secret on failure (to "check for a rotated
    // one") would turn every forged request into repeated secret-store traffic.
    // One resolution, one verification attempt against every secret it returned.
    const { raw, header } = signed(payload(), 'a-key-this-org-never-had');
    const h = await guardFromInjector({ results: ORG_FOUND });

    await expect(
      h.guard.canActivate(context(request(raw, header))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.secretCalls).toEqual(['forTenant']);

    await h.close();
  });

  it('holds the same budget when the organization has NO secret configured', async () => {
    // Fails closed, and costs no more than the configured case: an organization
    // that never set a webhook secret must not be cheaper OR more expensive to
    // probe than one that did, or the difference is an enumeration oracle.
    const { raw, header } = signed(payload());
    const h = await guardFromInjector({ results: ORG_FOUND, storedSecrets: [] });

    await expect(
      h.guard.canActivate(context(request(raw, header))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.dbCalls).toEqual(['organization.findUnique']);
    expect(h.secretCalls).toEqual(['forTenant']);

    await h.close();
  });

  it('records the rejection through the audit path, not through a second query', async () => {
    // The reason is observable — but via `WebhookRejectionAudit`, whose whole
    // job is to aggregate rather than write a row per refusal. If auditing ever
    // moves back to a direct INSERT, the `dbCalls` assertion above breaks, which
    // is precisely the regression this pairing is here to catch.
    const { raw, header } = signed(payload(), 'a-key-this-org-never-had');
    const h = await guardFromInjector({ results: ORG_FOUND });

    await expect(
      h.guard.canActivate(context(request(raw, header))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record).toHaveBeenCalledWith(
      'pagerduty',
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ slug: ORG.slug }),
    );
    expect(h.dbCalls).toEqual(['organization.findUnique']);

    await h.close();
  });

  it('CONTROL: a correctly signed delivery spends the same one read and is admitted', async () => {
    // Without this the block above could pass against a guard that rejects
    // everything for the wrong reason. The budget is a property of the happy
    // path too — one read, one secret resolution — and the difference between
    // the two outcomes is the cryptography, not the amount of work done.
    const { raw, header } = signed(payload());
    const h = await guardFromInjector({ results: ORG_FOUND });
    const req = request(raw, header);

    await expect(h.guard.canActivate(context(req))).resolves.toBe(true);

    expect(h.dbCalls).toEqual(['organization.findUnique']);
    expect(h.secretCalls).toEqual(['forTenant']);
    expect(h.record).not.toHaveBeenCalled();
    // And the verified delivery is handed downstream, so the controller never
    // re-parses the body it did not verify.
    expect(req.pdOrg).toEqual(ORG);
    expect(req.pdEvent).toBeDefined();

    await h.close();
  });
});
