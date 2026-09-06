/**
 * One-off backfill: embed every `org_memory_entries` row that predates
 * 20260823-grandbo-memory-architecture (FR-006, tasks.md T019) — i.e. every
 * row where `embedding IS NULL`, regardless of how old. Idempotent and
 * re-runnable by construction (review S9): it only ever selects rows still
 * NULL, so running it twice — or after a partial failure midway through — is
 * always safe; it just re-embeds whatever hasn't been embedded yet.
 *
 * A deliberate, commented EXCEPTION to `libs/org-memory`'s own framework-free
 * "no DB, no network" discipline (this library's `src/index.ts` header) — a
 * standalone maintenance script, not part of the pure API surface under
 * `src/`, mirrors `libs/observability/scripts/verify-propagation.ts`'s own
 * precedent for the same reason (a real one-off tool needs real I/O). The
 * Bedrock/Ollama branch below duplicates `apps/core-api/src/org-memory/
 * org-memory-embedding.provider.ts`'s own logic rather than importing it —
 * that file is NestJS-provided and NOT importable from a plain script without
 * standing up the whole DI graph; research.md R8's own "duplicate rather than
 * reach into a framework-bound module" precedent applies identically here.
 *
 * Run: DATABASE_URL=... LANDFALL_AGENT_PROVIDER=ollama|bedrock \
 *      pnpm exec ts-node libs/org-memory/scripts/backfill-embeddings.ts
 *
 * Post-merge review fix (2026-08-21, real finding): `DATABASE_URL` here MUST
 * be a role that bypasses Row-Level Security (the bootstrap/migration
 * superuser — migration 0006's own precedent: "Migrations are still applied
 * by the owner/superuser"), NEVER the app's own constrained connection
 * string (`landfall_app` in every AWS environment, per that same migration).
 * This is a cross-tenant maintenance sweep by design — it has to see every
 * tenant's NULL-embedding rows in one pass, which only an RLS-bypassing role
 * can do. Under `landfall_app`, `org_memory_entries`'s `FORCE ROW LEVEL
 * SECURITY` policy denies every row (no `app.tenant_id` GUC is ever set
 * here), and the SELECT below would silently return zero rows — printing
 * "Found 0 entries" and exiting 0, looking exactly like a completed backfill
 * when nothing actually ran. `main()` checks this for real at startup and
 * refuses to proceed rather than risk that silent no-op.
 */
import { PrismaClient } from '@prisma/client';
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
// pluggable-core T010: the one selector rule (MODEL_PROVIDER, else the legacy
// LANDFALL_AGENT_PROVIDER alias, else ollama). A relative import, not
// `@landfall/config`: this script runs under plain ts-node with no path aliases,
// and model-provider-name.ts is framework-free.
import { resolveModelProviderName } from '../../config/src/model-provider-name';

/** Mirrors `org-memory-embedding.provider.ts`'s own two branches exactly —
 * see that file for the full rationale on each request/response shape and
 * on why the Bedrock client takes `{ region }` ONLY. */
async function embed(text: string): Promise<number[] | null> {
  const provider = resolveModelProviderName();
  if (provider === 'bedrock') {
    try {
      const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? 'us-east-1' });
      const res = await client.send(
        new InvokeModelCommand({
          modelId: process.env.BEDROCK_EMBEDDING_MODEL_ID ?? 'amazon.titan-embed-text-v2:0',
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({ inputText: text }),
        }),
      );
      const parsed = JSON.parse(new TextDecoder().decode(res.body)) as { embedding?: number[] };
      return Array.isArray(parsed.embedding) ? parsed.embedding : null;
    } catch (e) {
      console.warn(`Bedrock embed failed: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }
  try {
    const baseUrl = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434/v1';
    const model = process.env.OLLAMA_EMBEDDING_MODEL ?? 'mxbai-embed-large';
    const res = await fetch(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: text }),
    });
    if (!res.ok) return null;
    const parsed = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
    const vec = parsed.data?.[0]?.embedding;
    return Array.isArray(vec) ? vec : null;
  } catch (e) {
    console.warn(`Ollama embed failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

async function assertBypassesRls(prisma: PrismaClient): Promise<void> {
  const [row] = await prisma.$queryRaw<{ current_user: string; can_bypass: boolean }[]>`
    SELECT current_user, (rolsuper OR rolbypassrls) AS can_bypass
    FROM pg_roles WHERE rolname = current_user
  `;
  if (!row?.can_bypass) {
    console.error(
      `Refusing to run: connected as '${row?.current_user ?? 'unknown'}', which does NOT bypass ` +
        `Row-Level Security. This is a cross-tenant maintenance sweep — it must run with a role that ` +
        `bypasses RLS (the bootstrap/migration superuser), never the app's own constrained ` +
        `DATABASE_URL ('landfall_app' in every AWS environment). Under RLS this script would silently ` +
        `see zero rows and exit looking like a completed backfill, per the review that caught this.`,
    );
    process.exit(1);
  }
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  await prisma.$connect();
  await assertBypassesRls(prisma);

  const rows = await prisma.$queryRaw<{ id: string; tenant_id: string; title: string; summary: string }[]>`
    SELECT id, tenant_id, title, summary FROM org_memory_entries WHERE embedding IS NULL
  `;
  console.log(`Found ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} with no embedding.`);

  let embedded = 0;
  let skipped = 0;
  for (const row of rows) {
    const vec = await embed(`${row.title}\n${row.summary}`);
    if (!vec) {
      skipped++;
      console.warn(`  skipped ${row.id} — embed provider degraded, will retry on next run`);
      continue;
    }
    // `AND embedding IS NULL` (review nit, fixed while touching this file):
    // guards against reverting a concurrent live `correct()` that re-embedded
    // this same row between this script's SELECT and this UPDATE — without
    // it, a stale vector could silently overwrite a fresher one and, since
    // the column would no longer be NULL, no future backfill run would ever
    // re-pick the row up to fix it.
    await prisma.$executeRaw`
      UPDATE org_memory_entries SET embedding = ${JSON.stringify(vec)}::vector
      WHERE id = ${row.id}::uuid AND tenant_id = ${row.tenant_id}::uuid AND embedding IS NULL`;
    embedded++;
  }

  console.log(`Backfill complete: ${embedded} embedded, ${skipped} skipped (still NULL, safe to re-run).`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
