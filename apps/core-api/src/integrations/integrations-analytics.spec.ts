// integrations-analytics.spec.ts: 2026-08-17 activation instrumentation.
//
// `integration.connected` is THE activation signal for an incident-response
// product, and nothing fired anywhere before this. The rules under test:
//   - fired only after a successful save (a refused config emits nothing)
//   - attributed to the acting administrator when the caller supplies one
//   - suppressed for the platform's own demo-sandbox seed
//   - `auth_mode` normalized to the closed 'keys' | 'role' vocabulary
//
// Uses the registry's own 'mock' provider (not in VERIFY_BEFORE_SAVE), so no
// network is ever touched.
import { IntegrationsService } from './integrations.service';

// specs/335-mock-adapter-registry-decision (senior design review M11): this
// file was MISSED by the story's own consumer enumeration — it constructs a
// real `IntegrationsService` and calls `configure('landfall', 'mock', ...)`
// five times below, which fails "unknown integration \"mock\"" the moment
// `mock` is gated behind an opt-in flag (the shape of every real deployment
// and, without this, of CI too). Opts in exactly the way
// `marketplace.integration-spec.ts` already does for `LANDFALL_FAKE_SOURCE`.
const previousMockFlag = process.env.LANDFALL_MOCK_PROVIDER;
beforeAll(() => {
  process.env.LANDFALL_MOCK_PROVIDER = '1';
});
afterAll(() => {
  if (previousMockFlag === undefined) delete process.env.LANDFALL_MOCK_PROVIDER;
  else process.env.LANDFALL_MOCK_PROVIDER = previousMockFlag;
});

interface Captured {
  userId: string | null;
  event: string;
  props: Record<string, unknown>;
}

function build() {
  const captured: Captured[] = [];
  const analytics = {
    enabled: true,
    capture: (userId: string | null, event: string, props: Record<string, unknown>) =>
      captured.push({ userId, event, props }),
  };
  const saved: unknown[] = [];
  const store = {
    list: () => Promise.resolve([]),
    save: (tenantId: string, row: unknown) => {
      saved.push({ tenantId, row });
      return Promise.resolve(undefined);
    },
    remove: () => Promise.resolve(undefined),
  };
  // resolveTenantIdBySlug goes through $queryRaw (the SECURITY DEFINER
  // resolver), one fake answer is all it needs.
  const prisma = { $queryRaw: () => Promise.resolve([{ id: 'tenant-1' }]) };
  const mailer = {};
  const config = {};
  // The AWS/GitHub adapters only need to be registrable here; 'mock' is the
  // provider under test.
  const awsAdapter = { id: 'aws', name: 'AWS', capabilities: [], configSchema: { fields: [] } };
  const githubAdapter = { id: 'github', name: 'GitHub', capabilities: [], configSchema: { fields: [] } };
  // Feature 20260818 (T013): a bare stand-in — nothing in this file's test
  // cases touches the GitHub install-callback path.
  const githubAppAuth = {};
  const service = new IntegrationsService(
    prisma as never,
    store as never,
    mailer as never,
    config as never,
    awsAdapter as never,
    githubAdapter as never,
    githubAppAuth as never,
    analytics as never,
  );
  return { service, captured, saved };
}

describe('IntegrationsService activation analytics (2026-08-17)', () => {
  it('fires integration.connected, attributed, after a successful configure', async () => {
    const { service, captured, saved } = build();
    await service.configure(
      'landfall',
      'mock',
      { apiKey: 'k' },
      { actorUserId: 'admin-1' },
    );
    expect(saved).toHaveLength(1);
    expect(captured).toEqual([
      {
        userId: 'admin-1',
        event: 'integration.connected',
        props: { provider: 'mock', auth_mode: 'keys' },
      },
    ]);
  });

  it('normalizes auth_mode to role only when the config actually says role', async () => {
    const { service, captured } = build();
    await service.configure(
      'landfall',
      'mock',
      { apiKey: 'k', authMode: 'role' },
      { actorUserId: 'admin-1' },
    );
    expect(captured[0].props).toEqual({ provider: 'mock', auth_mode: 'role' });
  });

  it('emits anonymously when no actor was resolvable (a direct Keycloak bearer)', async () => {
    const { service, captured } = build();
    await service.configure('landfall', 'mock', { apiKey: 'k' }, { actorUserId: null });
    expect(captured[0].userId).toBeNull();
  });

  it('emits nothing for the platform-seeded demo sandbox', async () => {
    const { service, captured, saved } = build();
    await service.configure(
      'landfall',
      'mock',
      { apiKey: 'k' },
      { label: 'Starter sandbox', seededByPlatform: true },
    );
    expect(saved).toHaveLength(1); // the connection itself still persists
    expect(captured).toEqual([]); // but activation is not credited
  });

  it('emits nothing when validation refuses the config before any save', async () => {
    const { service, captured, saved } = build();
    await service
      .configure('landfall', 'mock', {}, { actorUserId: 'admin-1' })
      .catch(() => undefined);
    expect(saved).toEqual([]);
    expect(captured).toEqual([]);
  });
});
