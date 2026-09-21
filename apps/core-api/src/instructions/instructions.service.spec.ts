// instructions.service.spec.ts — specs/20260921-101054-war-room-chat-context
// (FR-025, research.md R9, data-model.md `org_instruction_versions`). Proves the
// append-only versioning (max + 1), the seed from the legacy column on the
// first save, the one retry on a unique-violation race, the audit row, the
// bounds, and what the diagnosis run receives.
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  InstructionsService,
  LEGACY_SEED_ACTOR,
  composeForRun,
  sanitizeSections,
} from './instructions.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  withTenant: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const TENANT = '11111111-1111-4111-8111-111111111111';

interface Row {
  tenantId: string;
  version: number;
  body: string;
  componentSections: unknown;
  actorId: string;
  createdAt: Date;
}

/** An in-memory stand-in for the two tables the service touches, honouring
 * the `(tenantId, version)` unique index the way Postgres would. */
function fakeDb(legacyColumn: string | null = null, opts: { failFirstCreate?: boolean } = {}) {
  const rows: Row[] = [];
  const org = { agentInstructions: legacyColumn };
  let createsSeen = 0;
  const tx = {
    orgInstructionVersion: {
      findFirst: jest.fn(async ({ select }: { select: Record<string, boolean> }) => {
        const head = [...rows].sort((a, b) => b.version - a.version)[0];
        if (!head) return null;
        return Object.fromEntries(Object.keys(select).map((k) => [k, (head as never)[k]]));
      }),
      findMany: jest.fn(async () => [...rows].sort((a, b) => b.version - a.version)),
      create: jest.fn(async ({ data }: { data: Omit<Row, 'createdAt'> }) => {
        createsSeen += 1;
        if (opts.failFirstCreate && createsSeen === 1) {
          // Simulate a concurrent winner: it already took this version number.
          rows.push({ ...data, actorId: 'racer', createdAt: new Date() });
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        if (rows.some((r) => r.version === data.version)) {
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        const row = { ...data, createdAt: new Date() };
        rows.push(row);
        return row;
      }),
    },
    organization: {
      findUnique: jest.fn(async () => ({ ...org })),
      update: jest.fn(async ({ data }: { data: { agentInstructions: string | null } }) => {
        org.agentInstructions = data.agentInstructions;
        return org;
      }),
    },
  };
  persistence.withTenant.mockImplementation(async (_p: unknown, _t: string, fn: (t: unknown) => unknown) => fn(tx));
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT);
  return { rows, org, tx };
}

function makeService() {
  const audit = { record: jest.fn(async () => {}) };
  const service = new InstructionsService({} as never, audit as never);
  return { service, audit };
}

describe('InstructionsService.current / versions', () => {
  it('returns the empty document when nothing was saved', async () => {
    fakeDb();
    const { service } = makeService();
    await expect(service.current(TENANT)).resolves.toEqual({ version: 0, body: '', componentSections: {} });
    await expect(service.versions(TENANT)).resolves.toEqual([]);
  });

  it('requireTenantId is the RLS-safe resolver and 404s an unknown slug', async () => {
    fakeDb();
    const { service } = makeService();
    await expect(service.requireTenantId('acme')).resolves.toBe(TENANT);
    persistence.resolveTenantIdBySlug.mockResolvedValueOnce(null);
    await expect(service.requireTenantId('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('InstructionsService.save (append-only, FR-025)', () => {
  it('appends version 1 with no legacy column and audits instructions.changed', async () => {
    const db = fakeDb(null);
    const { service, audit } = makeService();
    const view = await service.save(TENANT, 'user-1', { body: 'Check payments first.', componentSections: { el1: 'Owned by team A' } });
    expect(view).toMatchObject({ version: 1, body: 'Check payments first.', componentSections: { el1: 'Owned by team A' }, updatedBy: 'user-1' });
    expect(view.updatedAt).toEqual(expect.any(String));
    expect(db.rows).toHaveLength(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        actorId: 'user-1',
        action: 'instructions.changed',
        targetType: 'organization',
        metadata: { version: 1, bodyLength: 'Check payments first.'.length, sections: 1 },
      }),
    );
  });

  it('the first save seeds version 1 from the legacy column, then writes version 2', async () => {
    const db = fakeDb('Legacy guidance.');
    const { service } = makeService();
    const view = await service.save(TENANT, 'user-1', { body: 'New guidance.', componentSections: {} });
    expect(view.version).toBe(2);
    expect(db.rows.map((r) => [r.version, r.body, r.actorId])).toEqual([
      [1, 'Legacy guidance.', LEGACY_SEED_ACTOR],
      [2, 'New guidance.', 'user-1'],
    ]);
    await expect(service.versions(TENANT)).resolves.toEqual([
      expect.objectContaining({ version: 2, actorId: 'user-1', bodyLength: 13 }),
      expect.objectContaining({ version: 1, actorId: LEGACY_SEED_ACTOR, bodyLength: 16 }),
    ]);
  });

  it('every later save is max + 1 and current() is the highest version', async () => {
    fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: 'one', componentSections: {} });
    await service.save(TENANT, 'b', { body: 'two', componentSections: {} });
    const third = await service.save(TENANT, 'c', { body: 'three', componentSections: {} });
    expect(third.version).toBe(3);
    await expect(service.current(TENANT)).resolves.toMatchObject({ version: 3, body: 'three', updatedBy: 'c' });
  });

  it('mirrors the body into the legacy column (null when empty)', async () => {
    const db = fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: '  Focus on payments.  ', componentSections: {} });
    expect(db.org.agentInstructions).toBe('Focus on payments.');
    await service.save(TENANT, 'a', { body: '', componentSections: {} });
    expect(db.org.agentInstructions).toBeNull();
  });

  it('retries once when a concurrent save took the same version number', async () => {
    const db = fakeDb(null, { failFirstCreate: true });
    const { service } = makeService();
    const view = await service.save(TENANT, 'me', { body: 'mine', componentSections: {} });
    expect(view.version).toBe(2);
    expect(db.rows.map((r) => r.actorId)).toEqual(['racer', 'me']);
    expect(db.tx.orgInstructionVersion.create).toHaveBeenCalledTimes(2);
  });

  it('rejects an over-long body, an over-long section, and too many sections', async () => {
    fakeDb(null);
    const { service } = makeService();
    await expect(service.save(TENANT, 'a', { body: 'x'.repeat(20_001), componentSections: {} })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save(TENANT, 'a', { body: '', componentSections: { el: 'y'.repeat(4_001) } })).rejects.toBeInstanceOf(BadRequestException);
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`el${i}`, 'ok']));
    await expect(service.save(TENANT, 'a', { body: '', componentSections: many })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a failed audit write never fails the save', async () => {
    fakeDb(null);
    const { service, audit } = makeService();
    audit.record.mockRejectedValueOnce(new Error('sink down'));
    await expect(service.save(TENANT, 'a', { body: 'ok', componentSections: {} })).resolves.toMatchObject({ version: 1 });
  });
});

describe('InstructionsService.orgInstructionsForRun (research.md R9)', () => {
  it('composes body + a section per pinned component that has one', async () => {
    fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', {
      body: 'Always check the CDN first.',
      componentSections: { 'el-api': 'The API is owned by team Blue.', 'el-db': 'Never restart the DB.' },
    });
    await expect(service.orgInstructionsForRun(TENANT, ['el-db', 'el-unknown'])).resolves.toBe(
      'Always check the CDN first.\n\n## Component el-db\nNever restart the DB.',
    );
    await expect(service.orgInstructionsForRun(TENANT, [])).resolves.toBe('Always check the CDN first.');
  });

  it('falls back to the legacy column when no version exists, null when both are empty', async () => {
    fakeDb('Legacy only.');
    const { service } = makeService();
    await expect(service.orgInstructionsForRun(TENANT, ['el-x'])).resolves.toBe('Legacy only.');
    fakeDb(null);
    await expect(service.orgInstructionsForRun(TENANT, ['el-x'])).resolves.toBeNull();
  });

  it('a version with an empty body and no matching section yields null, not an empty string', async () => {
    fakeDb('Legacy.');
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: '', componentSections: { other: 'x' } });
    await expect(service.orgInstructionsForRun(TENANT, ['el'])).resolves.toBeNull();
  });
});

describe('pure helpers', () => {
  it('composeForRun dedupes ids and skips blank sections', () => {
    expect(composeForRun('b', { a: '  ', c: 'C' }, ['a', 'c', 'c'])).toBe('b\n\n## Component c\nC');
    expect(composeForRun('', {}, [])).toBeNull();
  });

  it('sanitizeSections keeps only string values', () => {
    expect(sanitizeSections({ a: 'x', b: 2, c: null })).toEqual({ a: 'x' });
    expect(sanitizeSections(['x'])).toEqual({});
    expect(sanitizeSections(null)).toEqual({});
  });
});
