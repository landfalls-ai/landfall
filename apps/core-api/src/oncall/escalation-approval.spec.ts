// escalation-approval.spec.ts — feature 056/story #211. Unit tests for the
// standing-approval fold logic (valid/revoked/version-mismatch) and actor-name
// resolution, against a fake in-memory approval table. Real RLS/withTenant
// behavior is covered by oncall-escalation-approval.integration-spec.ts
// (Testcontainers).
import { EscalationApprovalService } from './escalation-approval.service';
import type { EscalationConfigService } from './escalation-config.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  withTenant: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

interface Row {
  id: string;
  tenantId: string;
  action: 'granted' | 'revoked';
  policyVersion: string;
  actorUserId: string;
  actorName: string;
  createdAt: Date;
}

function makeService(opts: { config?: { timeoutMinutes: number; fallbackResponders: unknown[] }; user?: { displayName?: string | null; email?: string } | null } = {}) {
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT_ID);

  const rows: Row[] = [];
  let seq = 0;
  const table = {
    findMany: jest.fn(async () => [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())),
    findFirst: jest.fn(async () => [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]),
    create: jest.fn(async ({ data }: { data: Omit<Row, 'id' | 'createdAt'> }) => {
      const row: Row = { ...data, id: `row-${seq++}`, createdAt: new Date(Date.now() + seq) };
      rows.push(row);
      return row;
    }),
  };
  persistence.withTenant.mockImplementation(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({ onCallEscalationApproval: table }),
  );

  const prisma = {
    user: { findUnique: jest.fn(async () => (opts.user === undefined ? { displayName: 'Priya Shah', email: 'priya@example.com' } : opts.user)) },
  } as never;

  const config = {
    getByTenantId: jest.fn(async () => opts.config ?? { timeoutMinutes: 5, fallbackResponders: [] }),
  } as unknown as EscalationConfigService;

  return { service: new EscalationApprovalService(prisma, config), config, rows };
}

describe('EscalationApprovalService — status fold (FR-002/FR-016)', () => {
  it('reports no-approval before anything is granted', async () => {
    const { service } = makeService();
    await expect(service.getStatus('acme')).resolves.toMatchObject({ valid: false, reason: 'no-approval' });
  });

  it('grant() records the approval bound to the CURRENT server-side config version', async () => {
    const { service } = makeService();
    const granted = await service.grant('acme', USER_ID);
    expect(granted.valid).toBe(true);
    if (granted.valid) {
      expect(granted.version).toMatch(/^v[0-9a-f]+$/);
      expect(granted.approvedByUserId).toBe(USER_ID);
      expect(granted.approvedByName).toBe('Priya Shah');
    }
  });

  it('a config change after granting flips status to approval-version-mismatch, no explicit revoke needed', async () => {
    const { service, config } = makeService({ config: { timeoutMinutes: 5, fallbackResponders: [] } });
    await service.grant('acme', USER_ID);
    (config.getByTenantId as jest.Mock).mockResolvedValue({ timeoutMinutes: 10, fallbackResponders: [] });

    await expect(service.getStatus('acme')).resolves.toMatchObject({ valid: false, reason: 'approval-version-mismatch' });
  });

  it('revoke() records a revocation and flips status to approval-revoked', async () => {
    const { service } = makeService();
    await service.grant('acme', USER_ID);
    const revoked = await service.revoke('acme', USER_ID);
    expect(revoked).toEqual({ valid: false, reason: 'approval-revoked' });
    await expect(service.getStatus('acme')).resolves.toMatchObject({ valid: false, reason: 'approval-revoked' });
  });

  it('revoke() is idempotent: revoking twice records exactly ONE revoked row', async () => {
    const { service, rows } = makeService();
    await service.grant('acme', USER_ID);
    await service.revoke('acme', USER_ID);
    await service.revoke('acme', USER_ID);
    expect(rows.filter((r) => r.action === 'revoked')).toHaveLength(1);
  });

  it('revoke() on a never-granted org is a safe no-op (no row created)', async () => {
    const { service, rows } = makeService();
    await service.revoke('acme', USER_ID);
    expect(rows).toHaveLength(0);
  });

  it('re-granting after revocation is valid again', async () => {
    const { service } = makeService();
    await service.grant('acme', USER_ID);
    await service.revoke('acme', USER_ID);
    const regranted = await service.grant('acme', USER_ID);
    expect(regranted.valid).toBe(true);
  });

  it('history is a complete, ordered append-only record', async () => {
    const { service } = makeService();
    await service.grant('acme', USER_ID);
    await service.revoke('acme', USER_ID);
    const status = await service.getStatus('acme');
    expect(status.history.map((h) => h.action)).toEqual(['granted', 'revoked']);
  });

  it('actor name resolution: displayName wins over email when both are present', async () => {
    const { service } = makeService({ user: { displayName: 'Priya Shah', email: 'priya@example.com' } });
    const granted = await service.grant('acme', USER_ID);
    expect(granted.valid && granted.approvedByName).toBe('Priya Shah');
  });

  it('actor name resolution: falls back to the email local part when no displayName (native session, research.md R10)', async () => {
    const { service } = makeService({ user: { displayName: null, email: 'no-name@example.com' } });
    const granted = await service.grant('acme', USER_ID);
    expect(granted.valid && granted.approvedByName).toBe('no-name');
  });

  it('actor name resolution never throws even if the user lookup fails', async () => {
    const { service } = makeService({ user: null });
    const granted = await service.grant('acme', USER_ID);
    expect(granted.valid).toBe(true);
  });
});
