// trigger-webhook.guard.spec.ts — pluggable-core US4 (research.md R17): the
// ONE guard, driven generically (provider read from the URL, nothing pinned),
// through each of its three auth modes with a valid, an invalid and a missing
// credential. The per-provider specs (`opsgenie-webhook.guard.spec.ts`,
// `pagerduty-webhook.spec.ts`, …) still exercise the pinned subclasses in
// depth; this file proves the generic dispatch reaches the same code and the
// same invariants — a uniform reason-free 401, the rejection reason in the
// audit path only, the tenant attached both generically and in the legacy
// field the old controllers read.

import { createHash, createHmac } from 'node:crypto';
import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import type { AppConfigService } from '@landfall/config';
import type { AuditService } from '@landfall/observability';
import { Prisma, type PrismaService } from '@landfall/persistence';
import type { CortexXdrWebhookSecrets } from './cortex-xdr-secrets';
import type { PagerDutyWebhookSecrets } from './pagerduty-secrets';
import { defaultTriggerProviderRegistry } from './registry';
import {
  TriggerWebhookGuard,
  absent,
  providerIdFromPath,
  type TriggerWebhookRequest,
} from './trigger-webhook.guard';
import type { WebhookRejectionAudit } from './webhook-rejection-audit';

const ORG = { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' };
const SECRET = 'a'.repeat(64);
const hashOf = (value: string) => createHash('sha256').update(value).digest('hex');

function contextFor(req: TriggerWebhookRequest): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

/** Prisma double shaped like the migrated database: every SECURITY DEFINER resolver lands on `$queryRaw`. */
function prismaByHash(match: typeof ORG | null) {
  const hashes: unknown[] = [];
  return {
    hashes,
    $queryRaw: jest.fn(async (_strings: unknown, ...values: unknown[]) => {
      hashes.push(values[0]);
      return match ? [match] : [];
    }),
    organization: { findFirst: jest.fn(async () => match), findUnique: jest.fn(async () => match) },
  };
}

/** The PagerDuty shape: `resolveTenantIdBySlug` probes the function, finds it absent (42883) and falls back to `findUnique`. */
function prismaBySlug(match: typeof ORG | null) {
  return {
    $queryRaw: jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('function does not exist', {
        code: 'P2010',
        clientVersion: 'test',
        meta: { code: '42883' },
      }),
    ),
    organization: { findUnique: jest.fn(async () => match), findFirst: jest.fn(async () => match) },
  };
}

function build(options: {
  prisma: unknown;
  secrets?: string[];
  webhookSecret?: string;
  cortexXdrSecrets?: string[];
}) {
  const record = jest.fn(async () => undefined);
  const auditRecord = jest.fn(async () => undefined);
  const forTenant = jest.fn(async () => options.secrets ?? []);
  const cortexXdrForTenant = jest.fn(async () => options.cortexXdrSecrets ?? []);
  const guard = new TriggerWebhookGuard(
    defaultTriggerProviderRegistry(),
    options.prisma as PrismaService,
    { record } as unknown as WebhookRejectionAudit,
    { record: auditRecord } as unknown as AuditService,
    { forTenant } as unknown as PagerDutyWebhookSecrets,
    { githubApp: { webhookSecret: options.webhookSecret ?? '' } } as unknown as AppConfigService,
    { forTenant: cortexXdrForTenant } as unknown as CortexXdrWebhookSecrets,
  );
  return { guard, record, auditRecord, forTenant, cortexXdrForTenant };
}

async function refusal(guard: TriggerWebhookGuard, req: TriggerWebhookRequest): Promise<Error> {
  try {
    await guard.canActivate(contextFor(req));
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the guard to refuse, but it allowed the request');
}

describe('TriggerWebhookGuard — provider selection', () => {
  it('reads the provider from the generic route path', () => {
    expect(providerIdFromPath('/triggers/opsgenie')).toBe('opsgenie');
    expect(providerIdFromPath('/triggers/buzz/acme')).toBe('buzz');
    expect(providerIdFromPath('/triggers/grafana?x=1')).toBe('grafana');
    expect(providerIdFromPath('/triggers')).toBeUndefined();
    expect(providerIdFromPath(undefined)).toBeUndefined();
  });

  it('answers 404 for a path naming no registered provider (and never a tenant-shaped 401)', async () => {
    const { guard, record } = build({ prisma: prismaByHash(ORG) });
    await expect(guard.canActivate(contextFor({ headers: {}, path: '/triggers/nagios' }))).rejects.toBeInstanceOf(NotFoundException);
    await expect(guard.canActivate(contextFor({ headers: {}, path: '/triggers/manual' }))).rejects.toBeInstanceOf(NotFoundException);
    expect(record).not.toHaveBeenCalled();
  });

  it('is constructible with absent collaborators for the modes a pinned subclass never uses', async () => {
    const guard = new TriggerWebhookGuard(
      defaultTriggerProviderRegistry(),
      prismaByHash(ORG) as unknown as PrismaService,
      absent(),
      absent(),
      absent(),
      absent(),
      absent(),
    );
    const req: TriggerWebhookRequest = { headers: { 'x-landfall-opsgenie-secret': SECRET }, path: '/triggers/opsgenie' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    // A refusal still throws the uniform 401 when no audit sink is wired.
    await expect(guard.canActivate(contextFor({ headers: {}, path: '/triggers/opsgenie' }))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('shared-header (Opsgenie / Alertmanager / Buzz / Grafana)', () => {
  it('valid: hashes the header, resolves the tenant by that hash, attaches it generically and in the legacy field', async () => {
    const prisma = prismaByHash(ORG);
    const { guard, record } = build({ prisma });
    const req: TriggerWebhookRequest = { headers: { 'x-landfall-alertmanager-secret': SECRET }, path: '/triggers/alertmanager' };

    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(prisma.hashes).toEqual([hashOf(SECRET)]);
    expect(req.triggerProvider).toBe('alertmanager');
    expect(req.triggerOrg).toEqual(ORG);
    expect(req.alertmanagerOrg).toEqual(ORG);
    expect(req.opsgenieOrg).toBeUndefined();
    expect(record).not.toHaveBeenCalled();
  });

  it('invalid: a well-formed secret matching no organization is the uniform 401, audited as secret_invalid under the provider id', async () => {
    const { guard, record } = build({ prisma: prismaByHash(null) });
    const error = await refusal(guard, { headers: { 'x-landfall-opsgenie-secret': 'b'.repeat(64), 'x-forwarded-for': '203.0.113.7' }, path: '/triggers/opsgenie' });
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(record).toHaveBeenCalledWith('opsgenie', 'secret_invalid', '203.0.113.7');
  });

  it('missing: no header is the byte-identical 401, audited as missing_secret, with NO database read', async () => {
    const prisma = prismaByHash(ORG);
    const { guard, record } = build({ prisma });
    const error = await refusal(guard, { headers: {}, path: '/triggers/buzz/acme', params: { slug: 'acme' } });
    expect((error as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(record).toHaveBeenCalledWith('buzz', 'missing_secret', 'unknown');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    // An over-long header is refused before hashing, too.
    await refusal(guard, { headers: { 'x-landfall-buzz-secret': 'x'.repeat(4097) }, path: '/triggers/buzz/acme', params: { slug: 'acme' } });
    expect(record).toHaveBeenLastCalledWith('buzz', 'malformed_secret', 'unknown');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('a provider that requires the URL slug refuses a valid secret against another organization, or no slug at all', async () => {
    const { guard, record } = build({ prisma: prismaByHash(ORG) });
    await refusal(guard, { headers: { 'x-landfall-buzz-secret': SECRET }, path: '/triggers/buzz/other', params: { slug: 'other' } });
    expect(record).toHaveBeenLastCalledWith('buzz', 'secret_invalid', 'unknown');
    await refusal(guard, { headers: { 'x-landfall-buzz-secret': SECRET }, path: '/triggers/buzz' });
    expect(record).toHaveBeenLastCalledWith('buzz', 'secret_invalid', 'unknown');
    const ok: TriggerWebhookRequest = { headers: { 'x-landfall-buzz-secret': SECRET }, path: '/triggers/buzz/acme', params: { slug: 'acme' } };
    await expect(guard.canActivate(contextFor(ok))).resolves.toBe(true);
    expect(ok.buzzOrg).toEqual(ORG);
  });

  it('grafana: the ingest token presented as the shared header resolves through the ingest-token hash', async () => {
    const prisma = prismaByHash(ORG);
    const { guard } = build({ prisma });
    const req: TriggerWebhookRequest = { headers: { 'x-landfall-grafana-secret': SECRET }, path: '/triggers/grafana' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(prisma.hashes).toEqual([hashOf(SECRET)]);
    expect(req.triggerOrg).toEqual(ORG);
    // A slug on a provider that does not require one is compared when present, never required.
    await refusal(guard, { headers: { 'x-landfall-grafana-secret': SECRET }, path: '/triggers/grafana/other', params: { slug: 'other' } });
  });
});

describe('ingest-token (the shared surface, and the ingest-token family by name)', () => {
  const TOKEN = 'f'.repeat(64);

  it('valid: a Bearer token resolves the tenant by its hash and attaches triggerOrg', async () => {
    const prisma = prismaByHash(ORG);
    const { guard, auditRecord } = build({ prisma });
    const req: TriggerWebhookRequest = { headers: { authorization: `Bearer ${TOKEN}` }, path: '/triggers/datadog' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(prisma.hashes).toEqual([hashOf(TOKEN)]);
    expect(req.triggerProvider).toBe('datadog');
    expect(req.triggerOrg).toEqual(ORG);
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('invalid: a token matching no organization is a 401 with an audited rejection', async () => {
    const { guard, auditRecord } = build({ prisma: prismaByHash(null) });
    const error = await refusal(guard, { headers: { authorization: `Bearer ${TOKEN}` }, path: '/triggers/coralogix' });
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'trigger.rejected', outcome: 'denied', metadata: { reason: 'unknown/invalid token' } }),
    );
  });

  it('missing: no Authorization header (or a non-Bearer one) is a 401 with no database read', async () => {
    const prisma = prismaByHash(ORG);
    const { guard, auditRecord } = build({ prisma });
    await refusal(guard, { headers: {}, path: '/triggers/sentry' });
    await refusal(guard, { headers: { authorization: `Basic ${TOKEN}` }, path: '/triggers/sentry' });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(auditRecord).toHaveBeenCalledWith(expect.objectContaining({ metadata: { reason: 'missing token' } }));
  });

  it('the shared `POST /triggers` surface pins the mode and never needs a provider in the path', async () => {
    const guard = build({ prisma: prismaByHash(ORG) }).guard;
    (guard as unknown as { pin: { mode: string } }).pin = { mode: 'ingest-token' };
    const req: TriggerWebhookRequest = { headers: { authorization: `Bearer ${TOKEN}` }, path: '/triggers' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(req.triggerOrg).toEqual(ORG);
    expect(req.triggerProvider).toBeUndefined();
  });
});

describe('hmac-sha256, per-tenant secret, tenant from the URL slug (PagerDuty)', () => {
  const envelope = {
    event: {
      id: 'EV-1',
      event_type: 'incident.triggered',
      occurred_at: '2026-08-07T10:15:00Z',
      data: { id: 'PGR0VU2', title: 'Checkout 5xx rate above 2%', service: { id: 'PF9KMXH', summary: 'checkout-api' } },
    },
  };
  const raw = JSON.stringify(envelope);
  const sign = (secret: string) => `v1=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`;
  const request = (header?: string): TriggerWebhookRequest => ({
    headers: header === undefined ? {} : { 'x-pagerduty-signature': header },
    params: { slug: 'acme' },
    path: '/triggers/pagerduty/acme',
    rawBody: Buffer.from(raw, 'utf8'),
  });

  it('valid: verifies against the tenant\'s secrets and attaches the parsed envelope plus the org in both fields', async () => {
    const { guard, forTenant, record } = build({ prisma: prismaBySlug(ORG), secrets: [SECRET] });
    const req = request(sign(SECRET));
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(forTenant).toHaveBeenCalledWith(ORG.id);
    expect(req.pdOrg).toEqual(ORG);
    expect(req.triggerOrg).toEqual(ORG);
    expect(req.triggerProvider).toBe('pagerduty');
    expect(req.pdEvent).toMatchObject({ id: 'EV-1', eventType: 'incident.triggered' });
    expect(record).not.toHaveBeenCalled();
  });

  it('invalid: a wrong signature, an unknown slug and no configured secret are the same uniform 401, distinguished only in the audit path', async () => {
    const wrong = build({ prisma: prismaBySlug(ORG), secrets: [SECRET] });
    const e1 = await refusal(wrong.guard, request(sign('b'.repeat(64))));
    expect((e1 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(wrong.record).toHaveBeenCalledWith('pagerduty', 'signature_invalid', expect.any(String), { slug: 'acme' });

    const unknown = build({ prisma: prismaBySlug(null), secrets: [SECRET] });
    const e2 = await refusal(unknown.guard, request(sign(SECRET)));
    expect((e2 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(unknown.record).toHaveBeenCalledWith('pagerduty', 'unknown_org', expect.any(String), {});
    expect(unknown.forTenant).not.toHaveBeenCalled();

    const none = build({ prisma: prismaBySlug(ORG), secrets: [] });
    const e3 = await refusal(none.guard, request(sign(SECRET)));
    expect((e3 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(none.record).toHaveBeenCalledWith('pagerduty', 'not_configured', expect.any(String), { slug: 'acme' });
  });

  it('missing: no signature header (or a malformed one) is refused before the body, the slug or the secrets are touched', async () => {
    const prisma = prismaBySlug(ORG);
    const { guard, forTenant, record } = build({ prisma, secrets: [SECRET] });
    await refusal(guard, request(undefined));
    expect(record).toHaveBeenLastCalledWith('pagerduty', 'missing_signature', expect.any(String), {});
    await refusal(guard, request('garbage'));
    expect(record).toHaveBeenLastCalledWith('pagerduty', 'malformed_signature', expect.any(String), {});
    expect(prisma.organization.findUnique).not.toHaveBeenCalled();
    expect(forTenant).not.toHaveBeenCalled();
    // A body that is not an envelope is a 400, still before any read.
    const junk = await refusal(guard, { ...request(sign(SECRET)), rawBody: Buffer.from('{"hello":"world"}') });
    expect(junk).toBeInstanceOf(BadRequestException);
    expect(prisma.organization.findUnique).not.toHaveBeenCalled();
  });
});

describe('hmac-sha256, per-tenant secret, tenant from the URL slug, own scheme (Cortex XDR, 641-cortex-xdr-integration)', () => {
  const body = { incident_id: '123', creation_time: 1700000000000, severity: 'high', status: 'new' };
  const raw = JSON.stringify(body);
  const sign = (secret: string) => createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
  const request = (header?: string): TriggerWebhookRequest => ({
    headers: header === undefined ? {} : { 'x-xdr-hmac-sha256': header },
    params: { slug: 'acme' },
    path: '/triggers/cortex-xdr/acme',
    rawBody: Buffer.from(raw, 'utf8'),
    body,
  });

  it("valid: verifies against the tenant's Cortex XDR webhook secrets and attaches the org generically", async () => {
    const { guard, cortexXdrForTenant, record } = build({ prisma: prismaBySlug(ORG), cortexXdrSecrets: [SECRET] });
    const req = request(sign(SECRET));
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(cortexXdrForTenant).toHaveBeenCalledWith(ORG.id);
    expect(req.triggerOrg).toEqual(ORG);
    expect(req.triggerProvider).toBe('cortex-xdr');
    // No bespoke request field the way pdEvent/githubBody are — the generic
    // ingestUniform path reads the ordinary parsed `body` directly.
    expect(record).not.toHaveBeenCalled();
  });

  it('is checked against Cortex XDR secrets, never PagerDuty ones — the two schemes never cross-authenticate', async () => {
    const { guard, forTenant, cortexXdrForTenant } = build({
      prisma: prismaBySlug(ORG),
      secrets: [SECRET],
      cortexXdrSecrets: ['a-different-cortex-xdr-secret'],
    });
    const req = request(sign(SECRET)); // signed with the PagerDuty secret, not the Cortex XDR one
    await expect(guard.canActivate(contextFor(req))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(cortexXdrForTenant).toHaveBeenCalledWith(ORG.id);
    expect(forTenant).not.toHaveBeenCalled();
  });

  it('invalid: a wrong signature, an unknown slug and no configured secret are the same uniform 401, distinguished only in the audit path', async () => {
    const wrong = build({ prisma: prismaBySlug(ORG), cortexXdrSecrets: [SECRET] });
    const e1 = await refusal(wrong.guard, request(sign('b'.repeat(32))));
    expect((e1 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(wrong.record).toHaveBeenCalledWith('cortex-xdr', 'signature_invalid', expect.any(String), { slug: 'acme' });

    const unknown = build({ prisma: prismaBySlug(null), cortexXdrSecrets: [SECRET] });
    const e2 = await refusal(unknown.guard, request(sign(SECRET)));
    expect((e2 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(unknown.record).toHaveBeenCalledWith('cortex-xdr', 'unknown_org', expect.any(String), {});
    expect(unknown.cortexXdrForTenant).not.toHaveBeenCalled();

    const none = build({ prisma: prismaBySlug(ORG), cortexXdrSecrets: [] });
    const e3 = await refusal(none.guard, request(sign(SECRET)));
    expect((e3 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(none.record).toHaveBeenCalledWith('cortex-xdr', 'not_configured', expect.any(String), { slug: 'acme' });
  });

  it('missing: no signature header (or a malformed one) is refused before the slug or the secrets are touched', async () => {
    const prisma = prismaBySlug(ORG);
    const { guard, cortexXdrForTenant, record } = build({ prisma, cortexXdrSecrets: [SECRET] });
    await refusal(guard, request(undefined));
    expect(record).toHaveBeenLastCalledWith('cortex-xdr', 'missing_signature', expect.any(String), {});
    await refusal(guard, request('garbage'));
    expect(record).toHaveBeenLastCalledWith('cortex-xdr', 'malformed_signature', expect.any(String), {});
    expect(prisma.organization.findUnique).not.toHaveBeenCalled();
    expect(cortexXdrForTenant).not.toHaveBeenCalled();
  });
});

describe('hmac-sha256, platform secret, tenant from the verified body (GitHub)', () => {
  const WEBHOOK_SECRET = 'platform-secret';
  const body = { action: 'created', installation: { id: 4242 }, repository: { full_name: 'acme/checkout' }, alert: { rule: {} } };
  const raw = JSON.stringify(body);
  const sign = (secret: string) => `sha256=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`;
  const request = (header?: string, event = 'code_scanning_alert'): TriggerWebhookRequest => ({
    headers: {
      ...(header === undefined ? {} : { 'x-hub-signature-256': header }),
      'x-github-event': event,
      'x-github-delivery': 'd-1',
    },
    path: '/triggers/github',
    rawBody: Buffer.from(raw, 'utf8'),
  });
  /** `resolveGithubInstallation` (one `$queryRaw` on the migration-0041 function) then `orgByTenantId`
   * (a `withTenant` transaction around `organization.findUnique`). */
  function prismaForInstallation(found: boolean) {
    const findUnique = jest.fn(async () => (found ? { slug: ORG.slug } : null));
    const tx = { $executeRaw: jest.fn(async () => 0), organization: { findUnique } };
    return {
      $queryRaw: jest.fn(async () => (found ? [{ tenant_id: ORG.id, connection_id: 'conn-1' }] : [])),
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      organization: { findFirst: jest.fn(async () => (found ? ORG : null)), findUnique },
    };
  }

  it('valid: verifies against the platform secret FIRST, then resolves the tenant from installation.id', async () => {
    const prisma = prismaForInstallation(true);
    const { guard, record } = build({ prisma, webhookSecret: WEBHOOK_SECRET });
    const req = request(sign(WEBHOOK_SECRET));
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(req.githubOrg).toEqual({ id: ORG.id, slug: ORG.slug, connectionId: 'conn-1' });
    expect(req.triggerOrg).toEqual(ORG);
    expect(req.githubEventType).toBe('code_scanning_alert');
    expect(req.githubDeliveryId).toBe('d-1');
    expect(req.githubBody).toEqual(body);
    expect(record).not.toHaveBeenCalled();
  });

  it('valid: a ping passes verification and never resolves a tenant', async () => {
    const prisma = prismaForInstallation(true);
    const { guard } = build({ prisma, webhookSecret: WEBHOOK_SECRET });
    const req = request(sign(WEBHOOK_SECRET), 'ping');
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(req.githubPing).toBe(true);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('invalid: a wrong signature never reaches the database; an unresolvable installation is the same uniform 401', async () => {
    const forged = prismaForInstallation(true);
    const wrong = build({ prisma: forged, webhookSecret: WEBHOOK_SECRET });
    const e1 = await refusal(wrong.guard, request(sign('not-the-secret')));
    expect((e1 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(wrong.record).toHaveBeenCalledWith('github', 'signature_invalid', expect.any(String), {});
    expect(forged.$queryRaw).not.toHaveBeenCalled();

    const unknown = build({ prisma: prismaForInstallation(false), webhookSecret: WEBHOOK_SECRET });
    const e2 = await refusal(unknown.guard, request(sign(WEBHOOK_SECRET)));
    expect((e2 as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(unknown.record).toHaveBeenCalledWith('github', 'unknown_installation', expect.any(String), { installationId: '4242' });

    // No platform secret configured at all: fails closed as not_configured.
    const unconfigured = build({ prisma: prismaForInstallation(true) });
    await refusal(unconfigured.guard, request(sign(WEBHOOK_SECRET)));
    expect(unconfigured.record).toHaveBeenCalledWith('github', 'not_configured', expect.any(String), {});
  });

  it('missing: no signature header is refused before the body is read or the secret consulted', async () => {
    const prisma = prismaForInstallation(true);
    const { guard, record } = build({ prisma, webhookSecret: WEBHOOK_SECRET });
    const error = await refusal(guard, request(undefined));
    expect((error as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
    expect(record).toHaveBeenCalledWith('github', 'missing_signature', expect.any(String), {});
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
