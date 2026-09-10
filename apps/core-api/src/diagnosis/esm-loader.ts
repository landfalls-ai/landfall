// Load the ESM-only Strands agent lib from CommonJS core-api. Using `new Function`
// keeps a NATIVE dynamic import at runtime — ts-node (module:commonjs) would
// otherwise rewrite `import()` into `require()` and fail on an ESM package.
import type { ModelProviderConfig } from './model-provider.token';
import type { AgentContext, AgentPorts } from './agent-ports';

const nativeImport = new Function('s', 'return import(s)') as (s: string) => Promise<Record<string, unknown>>;

export interface DiagnosisEngine {
  // pluggable-core T021: takes the resolved ModelProviderConfig (from the
  // MODEL_PROVIDER token's `config`) and reads no environment of its own. The
  // type is the CJS re-declaration in model-provider.token.ts of the lib's
  // src/model-provider.d.mts (see that file for why it is not imported).
  buildModel: (config: ModelProviderConfig) => unknown;
  // 112-diagnosis-run-scope-fix (R1): cancelSignal is optional so the
  // fixture/eval path (which never passes one) is byte-identical to before.
  // Feature 20260819 (Beacon): orgInstructions is likewise optional and
  // additive — omitting it is byte-identical to before this feature (FR-004).
  // pluggable-core T063 (research.md R14): `ctx`/`ports` are the CJS mirror of
  // the lib's ports.d.mts (agent-ports.ts), so every construction of the ports
  // object is checked against what tools.mjs actually consumes.
  runInvestigation: (
    ctx: AgentContext,
    ports: AgentPorts,
    opts: { model: unknown; cancelSignal?: AbortSignal; orgInstructions?: string },
  ) => Promise<{ result: unknown; wallMs: number }>;
  // Feature 20260819 (Beacon): the real default instructions/security rules,
  // re-exported verbatim from the lib so the NestJS controller never re-types
  // them (FR-001's "not a paraphrase" requirement holds at the API layer).
  BASE_INSTRUCTIONS: string;
  HARD_RULES: string;
  // Feature 20260818-202035 (T004): the bounded, single-turn Q&A entry point
  // ChatReactionService.react() calls instead of runInvestigation's full,
  // withRunStartLock-guarded multi-phase run. `text` is the model's own final
  // answer (may be empty — see answer.mjs's own docblock on the FR-007
  // honest-failure obligation this places on the caller).
  answerDirectedMessage: (
    ctx: AgentContext,
    ports: AgentPorts,
    opts: { model: unknown; cancelSignal?: AbortSignal; question: string; knownSoFar?: string },
  ) => Promise<{ text: string; result: unknown; wallMs: number }>;
  // 079: the scope is a per-source capability catalog (see live-data.ts's
  // ScopeCapability) — the fixture scenario carries the same AgentContext
  // shape the live path builds, minus the live-only fields.
  SCENARIO: {
    ctx: AgentContext;
    data: Record<string, unknown>;
  };
  // specs/20260825-architecture-map (senior design review M7): a bounded,
  // single-turn, no-tools, structured-output extraction call — text and/or an
  // image content block in, candidate elements/relationships out. Confirmed
  // against the installed @strands-agents/sdk@1.10.0 that `structuredOutputSchema`
  // + `ImageBlock` are real, already-present capabilities (research.md R18).
  extractArchitecture: (
    model: unknown,
    opts: { text: string; imageBytes?: Uint8Array; imageFormat?: string },
  ) => Promise<{
    elements: Array<{ elementType: string; elementKey: string; title: string; summary: string; externalKind?: string }>;
    relationships: Array<{ fromElementKey: string; toElementKey: string }>;
  }>;
}

let cached: Promise<DiagnosisEngine> | null = null;
export function loadDiagnosisEngine(): Promise<DiagnosisEngine> {
  if (!cached) cached = nativeImport('@landfall/diagnosis-agent') as unknown as Promise<DiagnosisEngine>;
  return cached;
}
