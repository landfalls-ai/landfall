// governance-settings.service.spec.ts — the `adminAdmitEnabled` half of the
// org governance settings (feature 20260904-095747, D2 / FR-009 / FR-010;
// task T020), on `OrganizationsService` directly with a fake tenant row. The
// HTTP path (admin gate, real Postgres, the audit view) is
// `test/integration/governance-settings.integration-spec.ts` and
// `admin-admit.integration-spec.ts`.
//
// What it pins: a NULL column reads as ON (the never-configured default);
// a PATCH that flips it persists the new value and writes ONE semantic
// `governance.settings.changed` row with `{ setting: 'adminAdmit', before,
// after }` — the same shape the gate-mode change writes, so the audit view
// needs no new case; a PATCH carrying the current value writes nothing; a
// PATCH changing both settings writes one row per setting.
import type { PrismaService } from '@landfall/persistence';
import type { AuditService } from '@landfall/observability';
import type { AppConfigService } from '@landfall/config';
import type { Authorizer } from '@landfall/auth';
import type { OutboxService } from '@landfall/events';

import { OrganizationsService } from './organizations.service';
import type { DemoSeedService } from '../demo/demo-seed.service';
import type { AnalyticsService } from '../analytics/analytics.service';

const TENANT = '00000000-0000-7000-8000-000000000001';
const SLUG = 'acme';
const ACTOR = '00000000-0000-7000-8000-0000000000aa';

/** The one organization row these settings live on. Mutated by `update`. */
const row: { retractionDeliveryMode: string | null; adminAdmitEnabled: boolean | null; chatQuestionGraceMs: number | null } = {
  retractionDeliveryMode: null,
  adminAdmitEnabled: null,
  chatQuestionGraceMs: null,
};
const updates: Array<Record<string, unknown>> = [];

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === SLUG ? TENANT : null)),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({
      organization: {
        findUnique: async () => ({ ...row }),
        update: async (args: { data: Record<string, unknown> }) => {
          updates.push(args.data);
          Object.assign(row, args.data);
          return { ...row };
        },
      },
    }),
  ),
}));

function makeService(): { service: OrganizationsService; audit: { record: jest.Mock } } {
  const audit = { record: jest.fn(async () => undefined) };
  const service = new OrganizationsService(
    {} as PrismaService,
    audit as unknown as AuditService,
    {} as OutboxService,
    {} as AppConfigService,
    {} as Authorizer,
    {} as DemoSeedService,
    {} as AnalyticsService,
  );
  return { service, audit };
}

beforeEach(() => {
  row.retractionDeliveryMode = null;
  row.adminAdmitEnabled = null;
  row.chatQuestionGraceMs = null;
  updates.length = 0;
  jest.clearAllMocks();
});

describe('OrganizationsService governance settings — adminAdmitEnabled (T020)', () => {
  it('GET: a never-configured (NULL) column reads as ON, beside the retraction mode default', async () => {
    const { service } = makeService();
    await expect(service.getGovernanceSettings(SLUG)).resolves.toEqual({
      retractionDeliveryMode: 'urgency-routing',
      retractionDeliveryModes: ['urgency-routing', 'always-interrupt', 'next-interaction'],
      adminAdmitEnabled: true,
      chatQuestionGraceMs: null,
    });
  });

  it('GET: a stored false reads as false', async () => {
    row.adminAdmitEnabled = false;
    const { service } = makeService();
    await expect(service.getGovernanceSettings(SLUG)).resolves.toMatchObject({ adminAdmitEnabled: false });
  });

  it('PATCH false persists and writes governance.settings.changed { setting: adminAdmit, before: true, after: false }', async () => {
    const { service, audit } = makeService();

    const after = await service.setGovernanceSettings(SLUG, { adminAdmitEnabled: false }, ACTOR);

    expect(after.adminAdmitEnabled).toBe(false);
    expect(after.retractionDeliveryMode).toBe('urgency-routing');
    expect(updates).toEqual([{ retractionDeliveryMode: 'urgency-routing', adminAdmitEnabled: false, chatQuestionGraceMs: null }]);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        actorType: 'human',
        actorId: ACTOR,
        action: 'governance.settings.changed',
        targetType: 'organization',
        targetId: SLUG,
        outcome: 'allowed',
        metadata: { setting: 'adminAdmit', before: true, after: false },
      }),
    );
    // And it reads back.
    await expect(service.getGovernanceSettings(SLUG)).resolves.toMatchObject({ adminAdmitEnabled: false });
  });

  it('PATCH with the current value writes no update and no audit row', async () => {
    const { service, audit } = makeService();

    await service.setGovernanceSettings(SLUG, { adminAdmitEnabled: true }, ACTOR);
    await service.setGovernanceSettings(SLUG, {}, ACTOR);

    expect(updates).toEqual([]);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('PATCH changing both settings writes one audit row per setting, each with its own before/after', async () => {
    const { service, audit } = makeService();

    await service.setGovernanceSettings(SLUG, { adminAdmitEnabled: false, retractionDeliveryMode: 'always-interrupt' }, ACTOR);

    expect(updates).toEqual([{ retractionDeliveryMode: 'always-interrupt', adminAdmitEnabled: false, chatQuestionGraceMs: null }]);
    const metas = audit.record.mock.calls.map((c) => (c[0] as { metadata: unknown }).metadata);
    expect(metas).toEqual([
      { setting: 'retractionDeliveryMode', before: 'urgency-routing', after: 'always-interrupt' },
      { setting: 'adminAdmit', before: true, after: false },
    ]);
  });

  it('turning it back on is audited the same way, false → true', async () => {
    row.adminAdmitEnabled = false;
    const { service, audit } = makeService();

    await service.setGovernanceSettings(SLUG, { adminAdmitEnabled: true }, ACTOR);

    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ metadata: { setting: 'adminAdmit', before: false, after: true } }));
  });
});

// specs/20260921-101054-war-room-chat-context (T034, FR-021, research R7): the
// per-organization question grace, read and written beside the other two
// settings with the same one-audit-row-per-changed-setting contract.
describe('OrganizationsService governance settings — chatQuestionGraceMs (20260921-101054, T034)', () => {
  it('GET: a never-configured (NULL) column reads as null (the environment default applies)', async () => {
    const { service } = makeService();
    await expect(service.getGovernanceSettings(SLUG)).resolves.toMatchObject({ chatQuestionGraceMs: null });
  });

  it('GET: a stored value reads back as that number', async () => {
    row.chatQuestionGraceMs = 5000;
    const { service } = makeService();
    await expect(service.getGovernanceSettings(SLUG)).resolves.toMatchObject({ chatQuestionGraceMs: 5000 });
  });

  it('PATCH a number persists it and writes governance.settings.changed { setting: chatQuestionGraceMs, before: null, after: 5000 }', async () => {
    const { service, audit } = makeService();

    const after = await service.setGovernanceSettings(SLUG, { chatQuestionGraceMs: 5000 }, ACTOR);

    expect(after.chatQuestionGraceMs).toBe(5000);
    expect(updates).toEqual([{ retractionDeliveryMode: 'urgency-routing', adminAdmitEnabled: true, chatQuestionGraceMs: 5000 }]);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        actorId: ACTOR,
        action: 'governance.settings.changed',
        targetType: 'organization',
        targetId: SLUG,
        metadata: { setting: 'chatQuestionGraceMs', before: null, after: 5000 },
      }),
    );
  });

  it('PATCH null clears a stored value back to the environment default, audited 5000 → null', async () => {
    row.chatQuestionGraceMs = 5000;
    const { service, audit } = makeService();

    const after = await service.setGovernanceSettings(SLUG, { chatQuestionGraceMs: null }, ACTOR);

    expect(after.chatQuestionGraceMs).toBeNull();
    expect(row.chatQuestionGraceMs).toBeNull();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ metadata: { setting: 'chatQuestionGraceMs', before: 5000, after: null } }));
  });

  it('PATCH with the current value, or with the key absent, writes no update and no audit row', async () => {
    row.chatQuestionGraceMs = 5000;
    const { service, audit } = makeService();

    await service.setGovernanceSettings(SLUG, { chatQuestionGraceMs: 5000 }, ACTOR);
    await service.setGovernanceSettings(SLUG, { adminAdmitEnabled: true }, ACTOR);

    expect(updates).toEqual([]);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('getChatQuestionGraceMs(tenantId): the stored number, or null when never configured', async () => {
    const { service } = makeService();
    await expect(service.getChatQuestionGraceMs(TENANT)).resolves.toBeNull();
    row.chatQuestionGraceMs = 0;
    await expect(service.getChatQuestionGraceMs(TENANT)).resolves.toBe(0);
    row.chatQuestionGraceMs = 30_000;
    await expect(service.getChatQuestionGraceMs(TENANT)).resolves.toBe(30_000);
  });
});
