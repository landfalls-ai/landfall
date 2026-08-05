// Jest globalSetup for the core-api integration suite.
//
// ── WHAT THIS EXISTS TO FIX ──────────────────────────────────────────────────
// 53 of the 57 integration spec files call `startStack()`, and `startStack()`
// memoised nothing: it started five containers and shelled out to
// `prisma db push` EVERY TIME. Jest gives each test file a fresh module
// registry, so a module-level cache would not have helped — the work genuinely
// ran 53 times, serially (`maxWorkers: 1`).
//
// Measured on CI run #346: the job billed 10 minutes, of which ~9m22s was this
// setup cost and roughly 20 seconds was running assertions.
//
// globalSetup runs ONCE per Jest invocation, before any test file. So this is
// where the schema push belongs. Each spec then only has to empty the tables
// (see `resetSchema` in bootstrap.ts), which is a single round trip.
//
// ── WHY IT IS CONDITIONAL ────────────────────────────────────────────────────
// This only engages when the infrastructure is provided EXTERNALLY, i.e. when
// `TEST_POSTGRES_URL` is set — which in practice means CI, where the runner
// supplies Postgres as a GitHub Actions service container. A developer running
// `pnpm nx run core-api:test:integration` locally with no TEST_* variables gets
// exactly the old behaviour: Testcontainers per file, schema pushed per file.
//
// That is deliberate. Sharing one database across files is the part with real
// risk (state leaking between specs), and it should be possible to turn off
// without editing code. Unsetting TEST_POSTGRES_URL does that.

import { execFileSync, execSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
/** The only workspace package that depends on the `prisma` CLI. */
const PRISMA_DIR = join(REPO_ROOT, 'libs', 'persistence');

export default async function globalSetup(): Promise<void> {
  const databaseUrl = (process.env.TEST_POSTGRES_URL ?? '').trim();
  if (databaseUrl === '') {
    // No external Postgres — every spec will start its own container and push
    // its own schema, exactly as before this file existed.
    return;
  }

  // The schema uses `@db.Citext`, and pgvector for embeddings. Both extensions
  // must exist before `db push` materialises the tables that depend on them.
  // `cwd` is load-bearing: `prisma` is a dependency of libs/persistence ONLY,
  // not of the workspace root, so `pnpm exec prisma` from the repo root fails
  // with ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL / "Command \"prisma\" not found".
  // That is exactly how run #353 failed. The `db push` below has always had it.
  execFileSync(
    'pnpm',
    ['exec', 'prisma', 'db', 'execute', '--url', databaseUrl, '--stdin'],
    {
      cwd: PRISMA_DIR,
      input:
        'CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS vector;',
      stdio: ['pipe', 'inherit', 'inherit'],
    },
  );

  execSync(
    'pnpm exec prisma db push --schema prisma/schema.prisma --skip-generate --accept-data-loss',
    {
      cwd: PRISMA_DIR,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    },
  );

  // The signal `startStack()` reads to take the truncate path instead of
  // pushing the schema again. Set HERE rather than in the workflow so it can
  // only ever be true when the push above actually succeeded — a workflow-level
  // `env:` would claim the schema was ready even if this function had thrown.
  //
  // globalSetup runs in the main process before Jest forks its workers, so the
  // workers inherit it. If that ever stops holding, the failure mode is the
  // SAFE one: `sharedSchemaReady()` reads false and every spec falls back to
  // pushing its own schema — slow, exactly as it was before, but correct.
  process.env.TEST_SHARED_SCHEMA = '1';
}
