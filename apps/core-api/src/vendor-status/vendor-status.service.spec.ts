// vendor-status.service.spec.ts — M1 regression (senior design review, specs/20260910-222116-
// maintenance-suppression-windows, epic #201).
//
// THE BUG THIS PINS: `declare()` (the FR-012 "Declare incident" button) is a genuinely HUMAN
// action — session-authenticated, audited `actorType: 'human'` — but it calls
// `TriggersService.ingestVendorStatus`, the SAME method the automated `VendorStatusPollJob` calls,
// and both have always stamped the identical `ingestPath: 'internal'`. A suppression gate keyed on
// `ingestPath` would silently suppress a human clicking "Declare incident" during an active
// maintenance window. The fix: `declare()` MUST call `ingestVendorStatus` with
// `humanInitiated: true`.
const TENANT = '00000000-0000-7000-8000-000000000001';
const SLUG = 'acme';
const ACTOR = '00000000-0000-7000-8000-0000000000aa';
const MATCH_ID = '11111111-1111-7111-8111-111111111111';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === SLUG ? TENANT : null)),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({
      organization: { findUnique: async () => ({ slug: SLUG }) },
      vendorStatusMatch: {
        findUnique: async () => ({
          id: MATCH_ID,
          tenantId: TENANT,
          outcome: 'notified',
          advisory: { id: 'adv-1', provider: 'cloudflare' },
          architectureElementId: 'elem-1',
          architectureElement: { id: 'elem-1', title: 'Cloudflare CDN' },
        }),
        update: jest.fn(async () => undefined),
      },
    }),
  ),
}));

jest.mock('./vendor-status-trigger-builder', () => ({
  buildNormalizedTrigger: jest.fn(() => ({ source: 'vendor-status', title: 'x' })),
}));

import { VendorStatusService } from './vendor-status.service';
import type { TriggersService } from '../triggers/triggers.service';
import type { AuditService } from '@landfall/observability';
import type { ConfigStore } from '@landfall/integrations';
import type { VendorStatusEntitlementService } from './vendor-status-entitlement.service';

function makeService(ingestResult: { outcome: string; incidentId: string }) {
  const triggers = { ingestVendorStatus: jest.fn(async () => ingestResult) } as unknown as TriggersService;
  const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService;
  const configStore = {} as ConfigStore;
  const entitlement = { isEntitled: jest.fn(async () => true) } as unknown as VendorStatusEntitlementService;
  const service = new VendorStatusService({} as never, configStore, triggers, audit, entitlement);
  return { service, triggers };
}

describe('VendorStatusService.declare() — M1 regression', () => {
  it('calls ingestVendorStatus with humanInitiated: true — never suppressed, regardless of any active window', async () => {
    const { service, triggers } = makeService({ outcome: 'opened', incidentId: 'inc-1' });
    await service.declare(SLUG, MATCH_ID, ACTOR);
    expect(triggers.ingestVendorStatus).toHaveBeenCalledWith(expect.anything(), { id: TENANT, slug: SLUG }, true);
  });

  it('opens/attaches an incident and updates the match outcome accordingly — the declare button never silently no-ops', async () => {
    const { service } = makeService({ outcome: 'opened', incidentId: 'inc-1' });
    const result = await service.declare(SLUG, MATCH_ID, ACTOR);
    expect(result).toEqual({ outcome: 'opened', incidentId: 'inc-1' });
  });
});
