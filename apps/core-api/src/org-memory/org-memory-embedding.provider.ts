// org-memory-embedding.provider.ts — 20260823-grandbo-memory-architecture
// (research.md R5/R8/R9). Two `EmbeddingProvider` (`@landfall/org-memory`)
// implementations, selected per `LANDFALL_AGENT_PROVIDER` — the SAME raw
// `process.env` read `libs/diagnosis-agent/src/model.mjs`'s `buildModel()`
// already does for the chat model, deliberately duplicated rather than
// shared (research.md R8: that library has no NestJS DI to plug into, and
// this codebase's established answer to needing the same branch logic in two
// places without a shared dependency is tested duplication — e.g.
// `diagnosis.service.ts`'s own `agentModelLabel()` + its drift-guard test).
import { Injectable, Logger, Optional } from '@nestjs/common';
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { AppConfigService } from '@landfall/config';
import { estimateTokens } from '@landfall/ai-guardrails';
import type { EmbeddingProvider } from '@landfall/org-memory';
import { errorMessage } from '../common/error-message';
// specs/20261010-cost-guardrails: counts each call against the organization's daily embedding cap.
import { AiGuardrailsService } from '../ai-guardrails/ai-guardrails.service';

/**
 * Production: Amazon Bedrock Titan Embed v2 (`BEDROCK_EMBEDDING_MODEL_ID`,
 * default `amazon.titan-embed-text-v2:0` — config.schema.ts). Titan Embed v2's
 * `InvokeModel` request/response shape is `{ inputText }` in, `{ embedding }`
 * out — distinct from the Converse API `model.mjs`'s chat model uses, since
 * embedding models are invoked directly rather than through Strands.
 *
 * research.md R9 (a real bug this codebase already root-caused once for the
 * CHAT model, `model.mjs`'s own header comment): the client is constructed
 * with `{ region }` ONLY, NEVER `config.awsClientConfig` — that getter also
 * carries `AWS_ENDPOINT_URL`/`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`,
 * which feature 002's SSM secrets populate with LocalStack's values in every
 * deployed container (for the CloudWatch/S3/Secrets Manager adapters that DO
 * want LocalStack in dev). A Bedrock client silently inheriting those would
 * target LocalStack instead of real Bedrock, exactly like the chat-model bug.
 *
 * Note (T007, completed 2026-08-21, operator-confirmed): an ARN in
 * `bedrock_model_arns` alone would not have been sufficient proof — verified
 * separately with a real `aws bedrock-runtime invoke-model` call against
 * `amazon.titan-embed-text-v2:0` in the dev account's actual deployed region
 * (`us-east-1`), which returned a genuine 1024-float embedding vector for
 * this exact request/response shape. Titan Embed v2 also needs no separate
 * EULA/access-request step (confirmed via `list-foundation-model-agreement-
 * offers`), unlike third-party Bedrock models.
 */
@Injectable()
export class BedrockEmbeddingProvider implements EmbeddingProvider {
  /** Titan Embed v2's default output width (verified live, see above). */
  readonly dimensions = 1024;
  private readonly logger = new Logger(BedrockEmbeddingProvider.name);
  private readonly client: BedrockRuntimeClient;

  constructor(
    private readonly config: AppConfigService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the provider without it.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {
    this.client = new BedrockRuntimeClient({ region: this.config.aws.region });
  }

  async embed(text: string, opts?: { tenantId?: string }): Promise<number[] | null> {
    // specs/20261010-cost-guardrails: with an organization named, this call counts against its daily
    // embedding cap and is written to the usage ledger. A refusal is `null`, which is this contract's
    // own "could not embed this" (the caller falls back to lexical matching and leaves the entry's
    // embedding NULL for the backfill), so a cap never fails a memory write or a lookup. A call with
    // no organization (a backfill script) is not metered here; the Bedrock alarms are what watch it.
    // `reserveEmbedding`, not `reserve` (finding 6): this runs on the retrieval hot path, so it uses the
    // cheap path (a cached gate and a Redis daily window, one ledger insert when the call ends).
    const reservation =
      opts?.tenantId && this.guardrails
        ? await this.guardrails.reserveEmbedding(opts.tenantId, this.config.bedrockEmbeddingModelId)
        : undefined;
    if (reservation === null) return null;
    try {
      const res = await this.client.send(
        new InvokeModelCommand({
          modelId: this.config.bedrockEmbeddingModelId,
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({ inputText: text }),
        }),
      );
      const parsed = JSON.parse(new TextDecoder().decode(res.body)) as { embedding?: number[]; inputTextTokenCount?: number };
      // Titan reports the tokens it read; if a response ever omits it, about four characters a token.
      void reservation?.settle({
        inputTokens: typeof parsed.inputTextTokenCount === 'number' ? parsed.inputTextTokenCount : estimateTokens(text),
        outputTokens: 0,
        modelCalls: 1,
        outcome: 'ok',
      });
      return Array.isArray(parsed.embedding) ? parsed.embedding : null;
    } catch (e) {
      // FR-007: never throw — the caller's own contract is "null means
      // degrade gracefully", exactly like a timeout.
      void reservation?.markFailed();
      this.logger.warn(`Bedrock embed failed, degrading to no embedding: ${errorMessage(e)}`);
      return null;
    }
  }
}

/**
 * Local dev: Ollama's OpenAI-compatible embeddings endpoint (research.md R5 —
 * verified live against the actual running local Ollama: `POST
 * ${OLLAMA_BASE_URL}/embeddings`, NOT `/api/embeddings`, which 404s; the
 * `/v1`-suffixed base URL and the OpenAI request shape `{model, input}` are
 * shared with `model.mjs`'s own `OpenAIModel` branch for the chat model).
 * `OLLAMA_MODEL` is deliberately NOT reused here — the chat model
 * (`qwen3-coder:30b`) and the embedding model (`mxbai-embed-large`) are
 * different models serving different purposes; quickstart.md documents the
 * local prerequisite to pull it.
 */
@Injectable()
export class OllamaEmbeddingProvider implements EmbeddingProvider {
  /** `mxbai-embed-large`'s output width, matching `vector(1024)`. */
  readonly dimensions = 1024;
  private readonly logger = new Logger(OllamaEmbeddingProvider.name);

  async embed(text: string): Promise<number[] | null> {
    const baseUrl = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434/v1';
    const model = process.env.OLLAMA_EMBEDDING_MODEL ?? 'mxbai-embed-large';
    try {
      const res = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: text }),
      });
      if (!res.ok) {
        this.logger.warn(`Ollama embed failed (${res.status}), degrading to no embedding`);
        return null;
      }
      const parsed = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
      const embedding = parsed.data?.[0]?.embedding;
      return Array.isArray(embedding) ? embedding : null;
    } catch (e) {
      this.logger.warn(`Ollama embed failed, degrading to no embedding: ${errorMessage(e)}`);
      return null;
    }
  }
}

/** Selected per `AppConfigService.modelProvider` (MODEL_PROVIDER, or its
 * legacy LANDFALL_AGENT_PROVIDER alias — pluggable-core R3), mirroring the
 * chat model's own selection (research.md R8). Only Bedrock has its own
 * embedding endpoint here; every other provider (ollama, anthropic,
 * openai-compatible, memory) falls back to Ollama, local dev's own default,
 * rather than throwing — an embedding failure must degrade gracefully
 * (FR-007), not crash the DI graph at boot. */
export function embeddingProviderFactory(config: AppConfigService, guardrails?: AiGuardrailsService): EmbeddingProvider {
  const provider = config.modelProvider.name;
  return provider === 'bedrock' ? new BedrockEmbeddingProvider(config, guardrails) : new OllamaEmbeddingProvider();
}

/**
 * The `inject` list of every module binding that uses {@link embeddingProviderFactory}: the config, and
 * the AI guard when the module graph has it. The factory builds the provider by hand, so Nest cannot
 * inject the guard into the class itself, and a binding that forgot this list would silently run
 * unmetered. Optional, so a module (or a unit test) that does not import the guard module still builds.
 * specs/20261010-cost-guardrails.
 */
export const EMBEDDING_PROVIDER_INJECT = [AppConfigService, { token: AiGuardrailsService, optional: true }] as const;
