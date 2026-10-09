// vendor-status-poll.job.spec.ts — M1 regression (senior design review, specs/20260910-222116-
// maintenance-suppression-windows, epic #201).
//
// The automated poller's own two `ingestVendorStatus` calls MUST pass `humanInitiated: false` —
// the mirror image of `vendor-status.service.spec.ts`'s `declare()` assertion — so a
// scope-matching active maintenance window suppresses an auto-incident subscription's match
// exactly like any other automated source, while `declare()`'s call (humanInitiated: true) never
// is.
const TENANT = '00000000-0000-7000-8000-000000000001';

jest.mock('@landfall/persistence', () => {
  const tx = {
    vendorStatusMatch: {
      findUnique: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
      findMany: jest.fn(async () => []),
    },
  };
  return {
    PrismaService: class {},
    withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) => fn(tx)),
    __tx: tx,
  };
});

jest.mock('./vendor-status-matcher', () => ({
  matchAdvisory: jest.fn(() => [{ element: { id: 'elem-1', title: 'Cloudflare CDN', confidence: 'high' }, matchReasoning: 'x' }]),
}));

jest.mock('./vendor-status-trigger-builder', () => ({
  buildNormalizedTrigger: jest.fn(() => ({ source: 'vendor-status', title: 'x' })),
  toAdvisoryRow: jest.fn(() => ({})),
}));

import { VendorStatusPollJob } from './vendor-status-poll.job';
import type { TriggersService } from '../triggers/triggers.service';
import type { TriggerOrg } from '../triggers/ingest-token.guard';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistenceMock = jest.requireMock('@landfall/persistence') as { __tx: { vendorStatusMatch: { findMany: jest.Mock } } };

const TRIGGER_ORG: TriggerOrg = { id: TENANT, slug: 'acme' };

function makeJob(ingestResult: { outcome: string; incidentId: string }) {
  const triggers = { ingestVendorStatus: jest.fn(async () => ingestResult) } as unknown as TriggersService;
  const job = new VendorStatusPollJob({} as never, {} as never, {} as never, triggers, {} as never, {} as never);
  return { job, triggers };
}

describe('VendorStatusPollJob — M1 regression', () => {
  it('processOpenAdvisory (auto-incident) calls ingestVendorStatus with humanInitiated: false', async () => {
    const { job, triggers } = makeJob({ outcome: 'opened', incidentId: 'inc-1' });
    const advisory = { id: 'adv-1', impact: 'critical', resolvedAt: null };
    const subscription = { id: 'sub-1', provider: 'cloudflare', responseLevel: 'auto-incident', severityThreshold: null };
    await (job as unknown as { processOpenAdvisory: (...a: unknown[]) => Promise<void> }).processOpenAdvisory(
      TENANT,
      TRIGGER_ORG,
      subscription,
      advisory,
      [{ id: 'elem-1', title: 'Cloudflare CDN' }],
    );
    expect(triggers.ingestVendorStatus).toHaveBeenCalledWith(expect.anything(), TRIGGER_ORG, false);
  });

  it('processRecoveries calls ingestVendorStatus with humanInitiated: false', async () => {
    const { job, triggers } = makeJob({ outcome: 'recorded', incidentId: 'inc-1' });
    const match = {
      advisory: { provider: 'cloudflare', resolvedAt: new Date('2026-09-11T00:00:00Z') },
      architectureElementId: 'elem-1',
      architectureElement: { title: 'Cloudflare CDN' },
    };
    persistenceMock.__tx.vendorStatusMatch.findMany.mockResolvedValueOnce([match]);
    await (job as unknown as { processRecoveries: (...a: unknown[]) => Promise<void> }).processRecoveries(TENANT, TRIGGER_ORG, 'cloudflare');
    expect(triggers.ingestVendorStatus).toHaveBeenCalledWith(expect.anything(), TRIGGER_ORG, false);
  });
});
