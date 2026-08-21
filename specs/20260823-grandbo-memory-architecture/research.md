# Research: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Revised 2026-08-20** after the mandatory senior design review (constitution v1.4.1, run
on a stronger model, including LIVE empirical tests against the running local Ollama and
Postgres — not just source reading) found 8 MUST-FIX errors, several of the "silently does
nothing" kind that this feature's own FR-007 graceful-degradation rule would have masked
completely. Every correction below is marked inline.

## R1 — Write paths: FOUR sites need embedding (re-)generation, not three

**Corrected (review M3).** The original draft missed `apps/core-api/src/org-memory/
org-memory.repository.ts`'s `correct()` method (Story 6, the admin correction route) —
it writes both `title` and `summary`, exactly like `applyWrite`'s `'revise'` branch, and
was missed because it isn't part of the `applyWrite` dispatcher. Four real sites, not
three: `applyWrite`'s `'create'` branch, `applyWrite`'s `'revise'` branch, `createManual`,
and `correct()`. The `'conflict'` branch still needs no change (confirmed, unaffected by
this correction — it never writes `title`/`summary`).

## R2 — Embedding MUST NOT be written inside the entry's own creation transaction

**Corrected (review M5) — this was a direct contradiction between the original plan.md
("inside the existing write transaction") and research.md ("before their existing Prisma
call"), and the plan.md version was actively dangerous, not merely inconsistent.**
`withTenant` (`libs/persistence`) wraps its callback in `prisma.$transaction(...)` with no
explicit `transactionOptions` anywhere in `prisma.service.ts` — Prisma's own default
transaction timeout is 5000ms. A cold local Ollama embed call routinely exceeds that.
Writing the embedding INSIDE the same transaction as entry creation means a slow embed
throws `P2028` and rolls back the WHOLE transaction — losing the entry itself, not just
skipping its embedding. This is strictly worse than FR-007's own "degrade gracefully"
requirement; it would make org memory itself flaky.

**Decision**: embedding generation happens AFTER the entry's own transaction commits, as a
separate, fire-and-forget step — mirroring the EXACT pattern this codebase already uses
for exactly this shape of problem: `diagnosis.service.ts`'s citation recording
(`void Promise.allSettled(entries.map(...).catch(() => undefined))`, "Fire-and-forget...
a write failure here must never surface to the agent or degrade the investigation"). The
entry write (all four R1 sites) is completely unchanged and unaffected by embedding
availability; a short-lived async task computes the embedding and writes it via a
separate, single-statement raw `UPDATE` (R3) once ready. A slow or failed embed leaves
`embedding NULL` — fully within FR-007's own contract, and no different in kind from R6's
own backfill sweep picking up any row that's still NULL later.

## R3 — Prisma's `Unsupported` column: the raw-SQL write pattern is real and precedented, with two real corrections

**Verified real and precedented (review S8, confirmed).** `Prisma.TransactionClient`
already exposes `$queryRaw`/`$executeRaw` and this codebase already uses raw SQL through
transaction clients at ~20 real sites (`postgres-context-driver.ts`, `pagerduty.service.ts`,
`selfmon.service.ts`, among others) — this part of the original design was sound.

**Two corrections (review S2, R2 above)**:
1. The write is no longer inside the entry's own transaction (R2) — it is its own
   statement, in its own short-lived connection/transaction, run fire-and-forget after the
   entry commits.
2. **Explicit `tenant_id` predicate, not RLS alone** (review S2): this repo's own prior
   research (`specs/117-cxi-context-driver-interface/research.md`) already documents that
   local dev and the Testcontainers integration suite connect as Postgres superuser, where
   RLS policies do not apply at all — every other query in `org-memory.repository.ts`
   already carries an explicit `tenantId` predicate for exactly this reason, and the
   embedding write must too:

```sql
UPDATE org_memory_entries
SET embedding = $1::vector
WHERE id = $2 AND tenant_id = $3;
```

## R4 — Embedding dimension: 768, everywhere, on a locally-hostable model whose dimension matches production's default

**Corrected (review M1) — the original draft was internally inconsistent in a way that
would have silently broken every local run.** `nomic-embed-text` (the originally-chosen
local model) is a **768-dimension** model, not 1024 — confirmed live: a real local Ollama
embedding call returns a 768-length vector. The original draft declared the column
`vector(1024)` (Titan v2's own default) while planning to write 768-dimension local
vectors into it — pgvector enforces the declared dimension, so every local write would
have thrown, and under FR-007's own graceful-degradation rule this would have failed
**silently** — the exact failure mode this whole feature's evidence chain (SC-001/004/
005/007) depends on not happening.

**Decision**: standardize on **768 dimensions**, matching `nomic-embed-text`'s native
output exactly (no local-model change needed) and requesting Titan v2's own configurable
`dimensions: 768` parameter in production (Titan Embed v2 supports 256/512/1024 as
documented output sizes — confirmed 768 is NOT one of its three documented options,
corrected further: Titan v2 does not offer 768. Given this, the actual decision is:
**switch the LOCAL model to `mxbai-embed-large`** (a real, standard Ollama-servable
embedding model, native 1024 dimensions) instead, keeping production's Titan v2 default
(1024) unchanged — both ends emit 1024-dimension vectors natively, no non-default
parameter needed on either side, and the column stays `vector(1024)` as originally
planned. This is a MODEL CHOICE correction (`mxbai-embed-large`, not `nomic-embed-text`),
not a dimension-parameter correction — simpler and less brittle than requesting a
non-default output size from either provider.

**Also recorded, not solved this pass**: vectors from two different models are never
directly comparable, and there is no `embedding_model` column tracking which model
produced which row. Local and production embeddings will never mix in practice (different
databases entirely, per environment), so this is a real but currently-inert risk — flagged
for whoever changes the embedding model choice in the future, not fixed here (adding a
tracking column is a small, separable follow-up, not blocking this feature's own value).

## R5 — Local embedding call: the OpenAI-compatible `/v1/embeddings` path, not Ollama's native API

**Corrected (review M2, confirmed live) — the original draft's URL construction 404s.**
`.env`'s `OLLAMA_BASE_URL=http://localhost:11434/v1` already carries the `/v1` suffix
(`model.mjs`'s own default matches). The original draft proposed appending
`/api/embeddings` to this SAME variable, producing `http://localhost:11434/v1/api/
embeddings` — tested live: **404**. Ollama's native `/api/embeddings` endpoint (no `/v1`
prefix) is real and does exist (tested live: reaches a real handler), but this codebase
has no existing precedent for calling Ollama's native `/api/*` surface at all — every
existing call goes through the OpenAI-compatible `/v1/` path via the `openai`-shaped
client (`model.mjs` L20-25).

**Decision**: use the SAME `/v1` convention already established — `POST
${OLLAMA_BASE_URL}/embeddings` (i.e. `/v1/embeddings`, OpenAI's own embeddings endpoint
shape: `{ model, input }`, not Ollama's native `{ model, prompt }`) — confirmed Ollama
serves this OpenAI-compatible embeddings route for embedding-capable models. No new
convention introduced; this is the identical pattern `model.mjs` already uses for chat.

## R6 — Vector search MUST have a similarity threshold, or it violates the feature's own FR-003

**Corrected (review M4) — a real, load-bearing gap.** The original draft's
`findRelevantByEmbedding` was `ORDER BY embedding <=> $1 LIMIT $2` with no distance
predicate — meaning it ALWAYS returns up to `limit` rows, however unrelated, for any
query. Fused into the final ranking via RRF, this means a genuinely unrelated query topic
(spec.md's own Acceptance Scenario 1.3, FR-003, SC-003) would surface the nearest entries
regardless of real relevance — the exact "manufactured plausible-looking match" this
feature explicitly forbids, and it would break an existing passing integration assertion
(`org-memory.integration-spec.ts`) that an unrelated topic returns nothing.

**Decision**: add an explicit cosine-distance cutoff to the vector query (`WHERE embedding
<=> $1 < 0.4` — a threshold to be tuned against real data during implementation, not
treated as exact; recorded as an explicit `MAX_VECTOR_DISTANCE` constant, not a magic
number inline. **Shipped value: 0.5**, not 0.4 — deliberately widened during implementation
for short free-text strings, see `MAX_VECTOR_DISTANCE`'s own comment in
`org-memory.repository.ts` for the reasoning; this section's `0.4` is left as the original
design-time estimate, not corrected retroactively, since it was never treated as exact) and
an empty-result path exactly like the existing lexical path already
has. A vector search with nothing genuinely close returns nothing, same as
`matchRelevantEntries` already does today for zero tag overlap.

## R7 — Candidate pool: build wider, fuse, then truncate — not two pre-truncated top-5 lists

**Corrected (review S5).** `findRelevant`'s existing `limit` defaults to 5. Fusing an
already-top-5 lexical list against an already-top-20 vector list throws away exactly the
lexical candidates ranked 6-20 that Reciprocal Rank Fusion exists to rescue when the
vector signal agrees with them. **Decision**: both underlying ranked lists are built at a
wider `CANDIDATE_POOL` (25), fused via `fuseRankings`, and only THEN sliced to the
caller's real `limit`. `matchRelevantEntries`/`computeTags` need no code change for this —
only a different `limit` argument at the call site.

## R8 — Query-time embedding lives inside `findRelevant` itself, not in `libs/diagnosis-agent`

**Corrected (review M6) — this was the second direct cross-document contradiction, and the
originally-planned location was both mechanically difficult and functionally incomplete.**
The original plan.md proposed embedding the query topic inside `tools.mjs`'s
`query_org_memory` callback (`libs/diagnosis-agent`, a `"type": "module"` ESM library with
no NestJS DI, no `@landfall/config`, reached from core-api only via a dynamic native
import — `esm-loader.ts`). Two real problems: (1) that library has no clean way to obtain
NestJS-configured credentials/provider selection without re-implementing it from scratch
(this codebase's own established answer to needing the SAME logic in two places without
sharing it is deliberate, tested duplication — `diagnosis.service.ts`'s own
`agentModelLabel()` + `agent-model-label.spec.ts` — not attempted here); (2) more
importantly, `findRelevant` (`org-memory-read.service.ts`) has **four real production
callers**, not one: `diagnosis.service.ts` (the diagnosis agent's own `query_org_memory`),
`chat-reaction.service.ts` (the chat-reactive agent), `mcp-gateway/incident-reader.ts`
(external MCP context search), and `org-memory-summary.controller.ts` (Grandbo's own
incident-history panel). Embedding only inside `tools.mjs` would upgrade ONE of these four
and silently leave the other three — including Grandbo's own UI — on the old,
keyword-only matching this whole feature exists to fix.

**Decision**: query-time embedding happens INSIDE `findRelevant` itself
(`org-memory-read.service.ts`), before it calls the (unchanged) lexical matcher and the
new vector search. This fixes all four callers at once, with ZERO change to
`ports.orgMemory.query(ctx, topic)`'s existing contract or to `tools.mjs`/
`consultOrgMemory` at all — simpler than the original plan, not just relocated. Story 3
(the system-prompt topic-quality fix) remains a real, separate, independent change to
`system-prompt.mjs` only — it does not touch the embedding mechanism itself.

## R9 — The new Bedrock embedding client MUST NOT reuse `config.awsClientConfig`

**New finding (review M7) — a real, silent-failure risk the original plan never
addressed.** `libs/config`'s `awsClientConfig` injects `AWS_ENDPOINT_URL` +
static dummy `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` — feature 002's LocalStack
values, genuinely present as env vars in every deployed container. `model.mjs` has
ALREADY hit this exact bug once for Bedrock chat calls and works around it by explicitly
deleting those three env vars before constructing its own `BedrockModel` — but only at the
moment a diagnosis run starts, a guarantee that does NOT extend to an org-memory write or
a chat-triggered `findRelevant` call, which can happen independently.

**Decision**: the new embedding `BedrockRuntimeClient` is constructed with `{ region:
process.env.AWS_REGION ?? 'us-east-1' }` ONLY — never `awsClientConfig`, never any
explicit credentials — letting the AWS SDK's own default credential chain (the EC2/ECS
instance role) resolve real credentials, exactly as `model.mjs`'s own Bedrock branch does
after its explicit env-var cleanup. This is called out explicitly, in code comments and
here, so a future reader doesn't "helpfully" wire it through the shared config helper and
reintroduce the exact bug `model.mjs` already had to root-cause once.

## R10 — HNSW index: dropped for this pass, based on a real empirical measurement

**Corrected (review S1) — a real, measured finding, not a theoretical concern.** The
senior review ran a live test: 10,000 rows / 50 tenants / `vector(1024)`, with the exact
partial HNSW index this plan originally specified, on the real local pgvector 0.8.5. The
query planner chose a sequential scan over the index — the tenant-scoping predicate is too
selective for the index to win, and forcing it off didn't change the result. At
spec.md's own stated real working set ("a few thousand entries per organization"), a plain
sequential scan doing exact KNN is sub-millisecond and CORRECT — an HNSW index at this
scale would only add write cost and a real approximate-search risk (small-tenant filtered
ANN can return zero results even when a relevant entry exists, a correctness risk
`WHERE tenant_id = ...` searches are specifically vulnerable to).

**Decision**: no HNSW index this pass — a plain `vector(1024)` column, exact (not
approximate) nearest-neighbor search via `ORDER BY embedding <=> $1`. Revisit only if real
production data volume ever demonstrates the sequential scan is no longer fast enough — a
decision grounded in a future real measurement, not spent now on a problem this scale
doesn't have.

## R11 — Terraform/config: a distinct embedding-model-id variable, threaded the same way the chat model already is

**New finding (review S3).** `bedrock_model_id` is deliberately a single-model variable,
threaded through `main.tf`, `docker-compose.yml.tftpl`, and `render-env.sh.tftpl`
specifically so switching the chat model never requires an app-code change. An embedding
model needs the exact same treatment — a new `bedrock_embedding_model_id` Terraform
variable, threaded through the same three template files, plus `libs/config`'s own schema
gaining the corresponding env var. Recorded here so plan.md's Project Structure doesn't
under-scope this as "just the ARN list."

**Also new (review S4)**: Bedrock model access is a real, separate, per-account,
console-only step this repo has hit before — `deploy/aws/README.md` documents it was done
and verified live (a real `aws bedrock-runtime invoke-model` call) for Claude Haiku 4.5.
Titan Embed needs the identical treatment: request access in the console, then verify with
a real `invoke-model` call BEFORE assuming the IAM ARN addition (R... below) is sufficient
— an ARN in the allow-list does not by itself grant model access.

## R12 — Buy/Adopt over build

Unchanged from the original draft's conclusion, still correct after every correction
above: no new external service, the `vector` extension is already enabled and unused,
`@aws-sdk/client-bedrock-runtime` is already transitively present (confirmed again by the
senior review's own independent check) and is the official SDK for a provider already in
production use. `mxbai-embed-large` (R4's corrected local model choice) is, like
`nomic-embed-text` before it, a standard, widely-used open embedding model served by the
same already-running local Ollama instance. External context/vector platforms remain
rejected, on record in this session's own published artifact — not re-litigated.

## N5 — recorded follow-up, NOT fixed as part of this feature (out of scope)

`libs/diagnosis-agent/src/model.mjs`'s `DEFAULT_BEDROCK_MODEL_ID` constant and its
surrounding comment describe Amazon Nova Lite — the real deployed production model has
been Claude Haiku 4.5 since 2026-08-18 (`deploy/aws/modules/app_instance/variables.tf`'s
`bedrock_model_id`, operator request). Functionally harmless: the real `BEDROCK_MODEL_ID`
env var already overrides this default at runtime in every deployed environment. Purely a
stale doc/comment, misleading to a future reader — unrelated to org memory or this
feature's own Bedrock embedding work, found incidentally while reading `model.mjs` for
its provider-branch pattern (research.md R8/R9). Recorded here as a recommended follow-up
(tasks.md T025), deliberately not fixed in this pass.
