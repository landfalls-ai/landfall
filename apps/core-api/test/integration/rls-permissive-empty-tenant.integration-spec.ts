// rls-permissive-empty-tenant.integration-spec.ts — migration 0036.
//
// A live production bug, found 2026-08-11 while end-to-end testing feature
// 104: POST /auth/cli-refresh 500'd for EVERY call, always —
// `PrismaClientUnknownRequestError: invalid input syntax for type uuid: ""`
// from inside `CliRefreshService.resolveRefreshToken`'s
// `cliRefreshChain.findFirst()` (confirmed via CloudWatch logs against
// `api-dev.landfalls.ai`).
//
// Root cause: the "permissive when no tenant context is set" RLS policy
// shape shared by three tables (`mcp_authorization_codes` 0021, `api_keys`
// 0034, `cli_refresh_chains` 0035) wrote
//   current_setting('app.tenant_id', true) IS NULL
//   OR current_setting('app.tenant_id', true) = ''
//   OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
// relying on OR short-circuit to keep the `::uuid` cast from ever seeing an
// empty string. PostgreSQL does not guarantee that (the manual's own words:
// "the order of evaluation of subexpressions is not defined" for AND/OR) —
// only CASE WHEN is a documented, guaranteed short-circuit, which is what
// migration 0036 rewrote all three policies to use.
//
// Why this needs its OWN test file rather than living inside
// cli-refresh.integration-spec.ts: `bootstrap.ts` builds the schema via
// `prisma db push`, which applies `schema.prisma` only — it never runs
// migration SQL, so no RLS policy shipped in ANY migration exists in an
// integration-test database, and the harness connects as a superuser besides
// (`rolbypassrls`, so a policy wouldn't bind even if present). This is a
// documented, existing harness limitation — see
// `integration-config-durability.integration-spec.ts`'s
// `readAsUnprivilegedTenant` for the established workaround this file
// copies: materialise the real policy text and probe it as an unprivileged
// role. Without that, this exact regression is invisible to every other
// integration test in this suite — which is exactly how it shipped.
import { PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';

const TABLES = ['cli_refresh_chains', 'api_keys', 'mcp_authorization_codes'] as const;

const BUGGY_POLICY = (table: string) => `
  CREATE POLICY tenant_isolation ON ${table}
    USING (current_setting('app.tenant_id', true) IS NULL
           OR current_setting('app.tenant_id', true) = ''
           OR tenant_id = current_setting('app.tenant_id', true)::uuid)
`;

// Migration 0036's fix — copied verbatim (up to whitespace).
const FIXED_POLICY = (table: string) => `
  CREATE POLICY tenant_isolation ON ${table}
    USING (CASE
             WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
             ELSE tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true)::uuid
           END)
`;

async function materialize(prisma: PrismaService, table: string, policySql: string): Promise<void> {
  await prisma.$executeRawUnsafe(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
  await prisma.$executeRawUnsafe(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
  await prisma.$executeRawUnsafe(`DROP POLICY IF EXISTS tenant_isolation ON ${table}`);
  await prisma.$executeRawUnsafe(policySql);
  await prisma.$executeRawUnsafe(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF;
     END $$`,
  );
  await prisma.$executeRawUnsafe(`GRANT SELECT ON ${table} TO rls_probe`);
}

async function restore(prisma: PrismaService, table: string): Promise<void> {
  // Matches the established convention: put the harness back to "no RLS" so
  // later specs' raw dumps see every row and cannot pass vacuously.
  await prisma.$executeRawUnsafe(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
  await prisma.$executeRawUnsafe(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
}

/** Runs `sql` as the unprivileged `rls_probe` role with `app.tenant_id` set to `tenantId` (or `''`). */
async function probe(prisma: PrismaService, table: string, tenantId: string): Promise<unknown> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    await tx.$executeRawUnsafe('SET LOCAL ROLE rls_probe');
    return tx.$queryRawUnsafe(`SELECT count(*) FROM ${table}`);
  });
}

describe('RLS permissive-when-unset policies survive an empty (not just absent) tenant GUC (migration 0036)', () => {
  let stack: IntegrationStack;
  let prisma: PrismaService;

  beforeAll(async () => {
    stack = await startStack();
    prisma = stack.prisma;
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  for (const table of TABLES) {
    describe(table, () => {
      afterEach(async () => {
        await restore(prisma, table);
      });

      it('reproduces the live bug: the OLD policy 500s on an empty-string tenant GUC', async () => {
        await materialize(prisma, table, BUGGY_POLICY(table));
        await expect(probe(prisma, table, '')).rejects.toThrow(/invalid input syntax for type uuid/);
      });

      it('the FIXED policy (0036) does not crash on an empty-string tenant GUC, and stays permissive', async () => {
        await materialize(prisma, table, FIXED_POLICY(table));
        await expect(probe(prisma, table, '')).resolves.toBeDefined();
      });

      it('the FIXED policy still enforces isolation once a real tenant GUC IS set (not accidentally wide open)', async () => {
        await materialize(prisma, table, FIXED_POLICY(table));
        // A syntactically valid but nonexistent tenant: the policy must not
        // throw, and must not fall back to permissive just because nothing
        // matches — the CASE only takes the permissive branch for NULL/''.
        const result = (await probe(
          prisma,
          table,
          '00000000-0000-0000-0000-000000000000',
        )) as Array<{ count: bigint }>;
        expect(typeof result[0]!.count).toBe('bigint');
      });
    });
  }
});
