// github-webhook-signature.guard.spec.ts — feature 20260818 (T006).
//
// The cryptography itself is proven against a REAL, live GitHub App during
// this feature's implementation (JWT sign → token exchange → scoped API call,
// all 2xx) and against injected fetch in `libs/triggers/test/github.spec.ts`.
// What is proven HERE is the wiring a pure crypto test cannot see: the guard
// refuses every way a delivery can fail to authenticate, and REFUSES
// IDENTICALLY (uniform 401 — the anti-enumeration invariant this file's
// header comment and `pagerduty-signature.guard.ts`'s both document), the
// cheap checks run before the DB read, and `ping` is the one deliberate
// exception that never reaches tenant resolution at all.
//
// `resolveGithubInstallation`/`orgByTenantId` are mocked at the module level
// (not exercised against a real Postgres here) because they are free-function
// imports, not DI-injected — the SQL they wrap is what was verified live
// against a real Postgres + a real `landfall_app`-scoped role during this
// feature's implementation (see research D13 / data-model.md §9).

import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { AppConfigService } from '@landfall/config';
import type { PrismaService } from '@landfall/persistence';
import { GITHUB_SIGNATURE_HEADER, GITHUB_EVENT_HEADER, GITHUB_DELIVERY_HEADER } from '@landfall/triggers';
import {
  GithubWebhookSignatureGuard,
  MAX_BODY_BYTES,
  type GithubWebhookRequest,
} from './github-webhook-signature.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveGithubInstallation: jest.fn(),
  orgByTenantId: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const SECRET = 'f0635f05f258f14225b3bd8a8e12caec5fd044158e210fc9dc8c9a237d40e03b';
const TENANT = { id: '11111111-1111-4111-8111-111111111111', slug: 'acme' };

function signed(body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  return { raw, header: `sha256=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}` };
}

function makeRequest(overrides: Partial<GithubWebhookRequest> & { rawBody?: string; header?: string; event?: string; delivery?: string } = {}): GithubWebhookRequest {
  const body = overrides.rawBody ?? JSON.stringify({ installation: { id: 42 } });
  return {
    headers: {
      [GITHUB_SIGNATURE_HEADER]: overrides.header ?? signed(JSON.parse(body)).header,
      [GITHUB_EVENT_HEADER]: overrides.event ?? 'code_scanning_alert',
      [GITHUB_DELIVERY_HEADER]: overrides.delivery ?? 'delivery-1',
    },
    rawBody: Buffer.from(body, 'utf8'),
    ip: '203.0.113.5',
  };
}

function context(request: GithubWebhookRequest) {
  return { switchToHttp: () => ({ getRequest: () => request }) } as never;
}

describe('GithubWebhookSignatureGuard (feature 20260818, T006)', () => {
  let guard: GithubWebhookSignatureGuard;
  let auditRecord: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    auditRecord = jest.fn().mockResolvedValue(undefined);
    const config = { githubApp: { webhookSecret: SECRET, enabled: true, appId: '1', privateKey: 'x', appSlug: 's' } } as unknown as AppConfigService;
    const prisma = {} as PrismaService;
    const rejections = { record: auditRecord } as unknown as WebhookRejectionAudit;
    guard = new GithubWebhookSignatureGuard(config, prisma, rejections);
  });

  it('valid signature + resolvable installation passes and attaches org/body', async () => {
    persistence.resolveGithubInstallation.mockResolvedValue({ tenantId: TENANT.id, connectionId: 'default' });
    persistence.orgByTenantId.mockResolvedValue({ slug: TENANT.slug });

    const request = makeRequest();
    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(request.githubOrg).toEqual({ id: TENANT.id, slug: TENANT.slug, connectionId: 'default' });
    expect(request.githubEventType).toBe('code_scanning_alert');
    expect(request.githubDeliveryId).toBe('delivery-1');
  });

  it('missing signature header is rejected with the uniform 401', async () => {
    const request = makeRequest({ header: '' });
    delete (request.headers as Record<string, unknown>)[GITHUB_SIGNATURE_HEADER];
    await expect(guard.canActivate(context(request))).rejects.toThrow(UnauthorizedException);
    expect(auditRecord).toHaveBeenCalledWith('github', 'missing_signature', expect.any(String), {});
  });

  it('a wrong signature is rejected with the SAME uniform 401 as a missing one', async () => {
    const request = makeRequest({ header: 'sha256=' + '0'.repeat(64) });
    await expect(guard.canActivate(context(request))).rejects.toThrow(UnauthorizedException);
    expect(auditRecord).toHaveBeenCalledWith('github', 'signature_invalid', expect.any(String), {});
  });

  it('a valid signature but unresolvable installation gets the SAME uniform 401 — never a 404 (research D8(a))', async () => {
    persistence.resolveGithubInstallation.mockResolvedValue(undefined);
    const request = makeRequest();
    await expect(guard.canActivate(context(request))).rejects.toThrow(UnauthorizedException);
    expect(auditRecord).toHaveBeenCalledWith('github', 'unknown_installation', expect.any(String), { installationId: '42' });
  });

  it('resolved tenant but missing org row (edge case) also gets the uniform 401', async () => {
    persistence.resolveGithubInstallation.mockResolvedValue({ tenantId: TENANT.id, connectionId: 'default' });
    persistence.orgByTenantId.mockResolvedValue(null);
    const request = makeRequest();
    await expect(guard.canActivate(context(request))).rejects.toThrow(UnauthorizedException);
  });

  it('ping passes WITHOUT ever calling the tenant resolver', async () => {
    const pingBody = JSON.stringify({ zen: 'hello' }); // no installation.id at all — the App-registration-time ping
    const request = makeRequest({ rawBody: pingBody, event: 'ping', header: signed(JSON.parse(pingBody)).header });
    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(request.githubPing).toBe(true);
    expect(persistence.resolveGithubInstallation).not.toHaveBeenCalled();
  });

  it('an oversized body is rejected as bad_request before any signature check', async () => {
    const huge = 'x'.repeat(MAX_BODY_BYTES + 1);
    const request = makeRequest();
    request.rawBody = Buffer.from(huge, 'utf8');
    await expect(guard.canActivate(context(request))).rejects.toThrow(BadRequestException);
    expect(auditRecord).toHaveBeenCalledWith('github', 'malformed_body', expect.any(String), {});
  });

  it('a non-JSON but signature-valid body is rejected as bad_request, not trusted', async () => {
    const raw = 'not json';
    const request = makeRequest({ rawBody: raw, header: signedRaw(raw) });
    await expect(guard.canActivate(context(request))).rejects.toThrow(BadRequestException);
  });
});

function signedRaw(raw: string, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`;
}
