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
 */
import { PrismaClient } from '@prisma/client';
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';

/** Mirrors `org-memory-embedding.provider.ts`'s own two branches exactly —
 * see that file for the full rationale on each request/response shape and
 * on why the Bedrock client takes `{ region }` ONLY. */
async function embed(text: string): Promise<number[] | null> {
  const provider = process.env.LANDFALL_AGENT_PROVIDER ?? 'ollama';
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

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  await prisma.$connect();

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
    await prisma.$executeRaw`
      UPDATE org_memory_entries SET embedding = ${JSON.stringify(vec)}::vector
      WHERE id = ${row.id}::uuid AND tenant_id = ${row.tenant_id}::uuid`;
    embedded++;
  }

  console.log(`Backfill complete: ${embedded} embedded, ${skipped} skipped (still NULL, safe to re-run).`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
