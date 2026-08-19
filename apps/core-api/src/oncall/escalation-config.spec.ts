// escalation-config.spec.ts — feature 056 (epic #191 "P0-2"). Unit tests for
// EscalationConfigService's defaults + validation rules. The real
// withTenant/orgByTenantId DB behavior is covered by
// oncall-escalation-approval.integration-spec.ts (Testcontainers) — same
// split workflow-config.spec.ts already uses for this exact class of
// per-org-config service.
import { BadRequestException } from '@nestjs/common';
import { DEFAULT_ESCALATION_TIMEOUT_MINUTES, EscalationConfigService } from './escalation-config.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  orgByTenantId: jest.fn(),
  withTenant: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

function makeService(org: { escalationTimeoutMinutes?: number | null; escalationFallbackResponders?: unknown } = {}) {
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT_ID);
  persistence.orgByTenantId.mockResolvedValue({
    escalationTimeoutMinutes: org.escalationTimeoutMinutes ?? null,
    escalationFallbackResponders: org.escalationFallbackResponders ?? null,
  });
  const update = jest.fn();
  persistence.withTenant.mockImplementation(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({ organization: { update } }),
  );
  const prisma = {} as never;
  return { service: new EscalationConfigService(prisma), update };
}

describe('EscalationConfigService.get — documented defaults (FR-001/FR-005)', () => {
  it('resolves NULL columns to the documented defaults (5 minutes, empty fallback list)', async () => {
    const { service } = makeService();
    await expect(service.get('acme')).resolves.toEqual({
      timeoutMinutes: DEFAULT_ESCALATION_TIMEOUT_MINUTES,
      fallbackResponders: [],
    });
  });

  it('returns the stored values when configured', async () => {
    const { service } = makeService({
      escalationTimeoutMinutes: 3,
      escalationFallbackResponders: [{ responderId: 'r1', displayName: 'Ana' }],
    });
    await expect(service.get('acme')).resolves.toEqual({
      timeoutMinutes: 3,
      fallbackResponders: [{ responderId: 'r1', displayName: 'Ana' }],
    });
  });

  it('unknown organization slug is a named 400, not a silent default', async () => {
    persistence.resolveTenantIdBySlug.mockResolvedValueOnce(null);
    const { service } = makeService();
    await expect(service.get('no-such-org')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('EscalationConfigService.set — validation (FR-001/data-model.md)', () => {
  it('accepts a positive integer timeout and well-formed fallback entries', async () => {
    const { service, update } = makeService();
    await service.set('acme', { timeoutMinutes: 5, fallbackResponders: [{ responderId: 'r1', displayName: 'Ana' }] });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([0, -1, 1.5, NaN])('rejects a non-positive-integer timeout: %s', async (timeoutMinutes) => {
    const { service } = makeService();
    await expect(service.set('acme', { timeoutMinutes, fallbackResponders: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a fallback entry with an empty responderId', async () => {
    const { service } = makeService();
    await expect(
      service.set('acme', { timeoutMinutes: 5, fallbackResponders: [{ responderId: '', displayName: 'Ana' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a fallback entry with an empty displayName', async () => {
    const { service } = makeService();
    await expect(
      service.set('acme', { timeoutMinutes: 5, fallbackResponders: [{ responderId: 'r1', displayName: '' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts an empty fallback list (FR-006: honest no-chain, never fabricated)', async () => {
    const { service, update } = makeService();
    await service.set('acme', { timeoutMinutes: 5, fallbackResponders: [] });
    expect(update).toHaveBeenCalledTimes(1);
  });
});
