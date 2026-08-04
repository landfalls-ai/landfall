// Feature 043, task T012 — the `0018` backfill, asserted against REAL migrations.
//
// ── Why this spec does not use the shared `startStack()` ──────────────────
// `bootstrap.ts` builds the schema with `prisma db push`, which materialises the
// CURRENT shape and runs no migration SQL at all. That is the right choice for
// every other suite — integration databases are disposable and only the shape
// matters — but it means the migration files themselves are never exercised.
//
// The `0018` backfill is the one piece of SQL in this feature where being
// silently wrong is expensive: it must produce exactly one `user_identities`
// row per `users` row, with the provider derived from the prefix the codebase
// has been stuffing into `keycloak_sub`, and no unique-constraint collisions.
// Get it wrong and people cannot sign in — after the read flip, in production,
// with the old column already treated as non-authoritative.
//
// So this spec drives the migrations the way a deployment does:
//   1. bring up a clean Postgres,
//   2. apply `0001`..`0017` (the state before this feature),
//   3. seed users covering ALL FOUR legacy subject shapes,
//   4. apply `0018`..`0020`,
//   5. assert the three post-conditions from contracts/db-migrations.md, plus
//      the `0021` gate query that must return 0 before the contract migration
//      is ever applied.

import { execSync } from 'node:child_process';
import { mkdtempSync, cpSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// Via @landfall/persistence, which re-exports the generated client. `@prisma/client` is a
// dependency of libs/persistence, NOT of core-api, so importing it directly only resolved
// by accident of hoisting — and not at all under pnpm's strict layout.
import { PrismaClient } from '@landfall/persistence';
import { startPostgres, type StartedPostgres } from '@landfall/testing';

const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const PERSISTENCE = join(REPO_ROOT, 'libs', 'persistence');
const MIGRATIONS = join(PERSISTENCE, 'prisma', 'migrations');

/**
 * Pass 1 is "the world BEFORE this feature". That means everything up to and
 * including `0017` — and nothing after it.
 *
 * This used to be a hard-coded list of exactly `0018`..`0020`, which only
 * *looked* equivalent while those were the newest migrations. Every migration
 * added since (`0021`+) was left in pass 1, so pass 1 was applying LATER
 * migrations without the ones they were written on top of — an ordering that
 * exists in no real deployment. It went unnoticed because `0021`..`0023`
 * happen not to touch anything `0018`..`0020` adds; `0026` reads
 * `organizations.session_generation` (added by `0020`) and pass 1 failed with
 * `column o.session_generation does not exist`.
 *
 * Deriving the split from the directory listing instead means a migration
 * added tomorrow lands in pass 2 automatically, where it belongs.
 */
const LAST_PRE_FEATURE_MIGRATION = '0017';

/** Everything after `0017`, in application order — held back for pass 2. */
function postFeatureMigrations(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((name) => /^\d{4}_/.test(name) && name.slice(0, 4) > LAST_PRE_FEATURE_MIGRATION)
    .sort();
}

describe('identity migration 0018 (feature 043, T012)', () => {
  let pg: StartedPostgres;
  let prisma: PrismaClient;
  let stagingDir: string;

  beforeAll(async () => {
    // `dedicated: true` — this spec REPLAYS migrations from an empty schema, so
    // it must not join the shared database that globalSetup has already pushed
    // the current schema into. It is the one spec that still pays for its own
    // container, and that is correct rather than an oversight.
    pg = await startPostgres({ dedicated: true });
    await pg.execSql(
      'CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS vector;',
    );

    // A staging copy of the WHOLE `prisma` directory — schema and migrations
    // together. Prisma resolves `migrations/` relative to the `--schema` it is
    // given, and has no separate "migrations path" option: an earlier version
    // of this spec passed a `PRISMA_MIGRATIONS_PATH` env var that does not
    // exist, so both passes silently used the real directory, 0018 ran BEFORE
    // the seed, and the backfill had nothing to back-fill. The
    // "backfill actually ran" assertion in post-condition 1 is what caught it —
    // which is precisely why that assertion is there.
    stagingDir = mkdtempSync(join(tmpdir(), 'lf043-migrations-'));
    cpSync(join(PERSISTENCE, 'prisma'), join(stagingDir, 'prisma'), { recursive: true });
    const heldBack = postFeatureMigrations();
    for (const name of heldBack) {
      rmSync(join(stagingDir, 'prisma', 'migrations', name), { recursive: true, force: true });
    }

    // ── Pass 1: the world BEFORE this feature (0001..0017) ────────────────
    deploy(pg.databaseUrl);

    prisma = new PrismaClient({ datasources: { db: { url: pg.databaseUrl } } });

    // ── Seed all four legacy subject shapes ──────────────────────────────
    // `native:` and `scim:` are the prefixes the codebase writes today; a bare
    // uuid is a real Keycloak subject. The fourth case is a second `native:`
    // row, present so a collision in the backfill would actually show up.
    await prisma.$executeRawUnsafe(`
      INSERT INTO users (id, keycloak_sub, email, email_verified, created_at) VALUES
       (gen_random_uuid(), 'native:11111111-1111-1111-1111-111111111111', 'alice@acme.test',  true,  now()),
       (gen_random_uuid(), 'scim:22222222-2222-2222-2222-222222222222',   'bob@acme.test',    true,  now()),
       (gen_random_uuid(), 'a1b2c3d4-0000-0000-0000-000000000000',        'carol@staff.test', false, now()),
       (gen_random_uuid(), 'native:33333333-3333-3333-3333-333333333333', 'dave@other.test',  true,  now());
    `);

    // ── Pass 2: apply this feature's migrations OVER that data ────────────
    for (const name of heldBack) {
      cpSync(join(MIGRATIONS, name), join(stagingDir, 'prisma', 'migrations', name), {
        recursive: true,
      });
    }
    deploy(pg.databaseUrl);
  }, 300_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    rmSync(stagingDir, { recursive: true, force: true });
    await pg?.stop();
  }, 60_000);

  /** `prisma migrate deploy` against the STAGED schema + migrations. */
  function deploy(databaseUrl: string): void {
    execSync(`pnpm exec prisma migrate deploy --schema "${join(stagingDir, 'prisma', 'schema.prisma')}"`, {
      cwd: PERSISTENCE,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
  }

  async function count(sql: string): Promise<number> {
    const rows = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(sql);
    return Number(rows[0]?.n ?? 0);
  }

  // ── The three post-conditions from contracts/db-migrations.md ───────────

  it('post-condition 1: EVERY user has exactly one identity', async () => {
    expect(
      await count(`SELECT count(*)::bigint AS n FROM users u
                    WHERE (SELECT count(*) FROM user_identities i WHERE i.user_id = u.id) <> 1`),
    ).toBe(0);
    // And the backfill actually ran — distinguishing "correct" from "skipped".
    expect(await count(`SELECT count(*)::bigint AS n FROM user_identities`)).toBe(4);
  });

  it('post-condition 2: no NULL or empty subject', async () => {
    expect(
      await count(
        `SELECT count(*)::bigint AS n FROM user_identities WHERE subject IS NULL OR subject = ''`,
      ),
    ).toBe(0);
  });

  it('post-condition 3: the backfill introduced no duplicate triples', async () => {
    // Guaranteed by the unique index, but asserted so a FAILED migration is
    // distinguishable from a SKIPPED one.
    expect(
      await count(`SELECT count(*)::bigint AS n FROM (
                     SELECT provider, issuer, subject FROM user_identities
                     GROUP BY 1,2,3 HAVING count(*) > 1) x`),
    ).toBe(0);
  });

  it('derives the provider from the legacy prefix, and marks unrecoverable issuers as `:legacy`', async () => {
    const rows = await prisma.$queryRawUnsafe<
      Array<{ email: string; provider: string; issuer: string; subject: string }>
    >(`SELECT email::text, provider::text, issuer, subject FROM user_identities ORDER BY email`);

    expect(rows).toEqual([
      {
        email: 'alice@acme.test',
        provider: 'native',
        issuer: 'landfall-core',
        subject: 'native:11111111-1111-1111-1111-111111111111',
      },
      {
        email: 'bob@acme.test',
        provider: 'scim',
        // A placeholder: the TRUE issuer is not recoverable from the old
        // column, and is deliberately not guessed at migration time — a wrong
        // guess would be indistinguishable from a right one. It is rewritten
        // the first time that person authenticates.
        issuer: 'scim:legacy',
        subject: 'scim:22222222-2222-2222-2222-222222222222',
      },
      {
        email: 'carol@staff.test',
        provider: 'keycloak',
        issuer: 'keycloak:legacy',
        subject: 'a1b2c3d4-0000-0000-0000-000000000000',
      },
      {
        email: 'dave@other.test',
        provider: 'native',
        issuer: 'landfall-core',
        subject: 'native:33333333-3333-3333-3333-333333333333',
      },
    ]);
  });

  it('leaves `users.keycloak_sub` completely untouched — it is still the authority', async () => {
    // 0018 is the EXPAND half. The column stays through slices 1-2 and is
    // dropped only by 0021, in a LATER RELEASE, so a rollback of the read flip
    // has somewhere to land.
    expect(
      await count(`SELECT count(*)::bigint AS n FROM information_schema.columns
                    WHERE table_name = 'users' AND column_name = 'keycloak_sub'`),
    ).toBe(1);
    expect(await count(`SELECT count(*)::bigint AS n FROM users WHERE keycloak_sub IS NULL`)).toBe(0);
  });

  it('the 0021 gate query returns 0 — the contract migration would be safe to apply', async () => {
    expect(
      await count(`SELECT count(*)::bigint AS n FROM users u
                    WHERE NOT EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id)`),
    ).toBe(0);
  });

  it('has NO unique index on `subject` alone (INV-1)', async () => {
    // The crux of the model, asserted against the DATABASE rather than the
    // schema file: two customer-controlled providers may legitimately emit the
    // same subject, and a global unique constraint would let whichever
    // registered first block or capture the second.
    const indexes = await prisma.$queryRawUnsafe<Array<{ indexdef: string }>>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'user_identities'`,
    );
    const defs = indexes.map((i) => i.indexdef);
    expect(defs.some((d) => /UNIQUE.*\(subject\)/.test(d))).toBe(false);
    expect(defs.some((d) => /UNIQUE.*\(provider, issuer, subject\)/.test(d))).toBe(true);
    expect(defs.some((d) => /UNIQUE.*\(tenant_id, provider, subject\)/.test(d))).toBe(true);
  });

  it('applied every migration in order with no gap (0001..0020)', async () => {
    const applied = await prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
      `SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL
        ORDER BY migration_name`,
    );
    const names = applied.map((r) => r.migration_name);
    const onDisk = readdirSync(MIGRATIONS)
      .filter((n) => /^\d{4}_/.test(n))
      .sort();
    expect(names).toEqual(onDisk);
  });
});
