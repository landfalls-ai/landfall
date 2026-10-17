// Load the ESM-only Strands agent lib from CommonJS core-api. Using `new Function`
// keeps a NATIVE dynamic import at runtime — ts-node (module:commonjs) would
// otherwise rewrite `import()` into `require()` and fail on an ESM package.
import type { ModelProviderConfig } from './model-provider.token';
import type { AgentContext, AgentPorts } from './agent-ports';

const nativeImport = new Function('s', 'return import(s)') as (s: string) => Promise<Record<string, unknown>>;

/**
 * specs/20260921-101054-war-room-chat-context (FR-024, research.md R8): the
 * room's pinned scope as `runInvestigation` receives it (contracts/brief.md
 * "Run options"), built by `DiagnosisService` from `projectAttachments` plus
 * the architecture-map and repo-mapping lookups. Mirrors the `RunScope` JSDoc
 * typedef in `libs/diagnosis-agent/src/system-prompt.mjs`.
 */
export interface RunScope {
  component?: { title: string; elementKey: string; dependencies: string[] };
  window?: { since: string; until: string };
  repos?: Array<{ owner: string; repo: string; service?: string }>;
  sources?: string[];
  artifacts?: string[];
  pastIncidents?: string[];
}

/** One runbook the host read for the run (FR-026): the URL it cites and the capped text. */
export interface RunbookText {
  url: string;
  text: string;
}

/**
 * specs/20261010-cost-guardrails: what one agent run used, and why the budget stopped it, if it did.
 * Mirrors `AgentBudgetStats` in `libs/diagnosis-agent/src/budget.mjs`.
 */
export interface AgentBudgetStats {
  modelCalls: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  cycleCount: number;
  stopped: { code: string; message: string } | null;
}

/**
 * The ceiling on one run (`libs/diagnosis-agent/src/budget.mjs`). Every field is optional: a missing
 * ceiling is no ceiling. `onFinish` is how the host settles its usage ledger, on success and failure.
 */
export interface AgentBudget {
  maxModelCalls?: number;
  maxToolCalls?: number;
  maxInputTokens?: number;
  beforeModelCall?: () => Promise<string | null | undefined>;
  onFinish?: (stats: AgentBudgetStats) => void | Promise<void>;
}

/** Everything `runInvestigation` takes beyond `ctx`/`ports`. */
export interface RunInvestigationOptions {
  model: unknown;
  /** specs/20261010-cost-guardrails: optional; omitting it is byte-identical to before. */
  budget?: AgentBudget;
  // 112-diagnosis-run-scope-fix (R1): optional so the fixture/eval path
  // (which never passes one) is byte-identical to before.
  cancelSignal?: AbortSignal;
  // Feature 20260819 (Beacon): optional and additive (FR-004).
  orgInstructions?: string;
  /** A person's suspicion line (FR-027), rendered as untrusted DATA. */
  focus?: string;
  /** The room's pinned scope (FR-024), rendered as DATA. */
  scope?: RunScope;
  /** The alert-linked runbooks already read (FR-026), one DATA block each. */
  runbooks?: RunbookText[];
}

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
    opts: RunInvestigationOptions,
  ) => Promise<{ result: unknown; wallMs: number; budget?: AgentBudgetStats }>;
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
    opts: { model: unknown; cancelSignal?: AbortSignal; question: string; knownSoFar?: string; budget?: AgentBudget },
  ) => Promise<{ text: string; result: unknown; wallMs: number; budget?: AgentBudgetStats }>;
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
    opts: { text: string; imageBytes?: Uint8Array; imageFormat?: string; budget?: AgentBudget },
  ) => Promise<{
    elements: Array<{ elementType: string; elementKey: string; title: string; summary: string; externalKind?: string }>;
    relationships: Array<{ fromElementKey: string; toElementKey: string }>;
  }>;
  // specs/20261017-business-process-impact: the same bounded, single-turn, no-tools call for a business
  // document. Its output is a CLAIM about the document; the host checks every name against the text.
  extractBusinessProcesses: (
    model: unknown,
    opts: { text: string; imageBytes?: Uint8Array; imageFormat?: string; budget?: AgentBudget },
  ) => Promise<{
    processes: Array<{
      title: string;
      summary?: string;
      owner?: string | null;
      criticalityTier?: number | null;
      rtoMinutes?: number | null;
      workaround?: string | null;
      affectedWho?: string | null;
      dependsOn?: string[];
    }>;
  }>;
  // specs/20261002-second-brain-learning-cycle: the learning pass's one model
  // call (single turn, no tools, structured output). `input` is the record
  // the host built and is passed to the model as one untrusted-data block.
  // The result is a DRAFT in the shape of contracts/rest.md section 6; it is
  // typed `unknown` on purpose, so no caller can use it before
  // `validateLearningDraft` has checked it against what was shown.
  synthesizeLearningReview: (
    model: unknown,
    input: Record<string, unknown>,
    opts?: { cancelSignal?: AbortSignal; budget?: AgentBudget },
  ) => Promise<unknown>;
}

let cached: Promise<DiagnosisEngine> | null = null;
export function loadDiagnosisEngine(): Promise<DiagnosisEngine> {
  if (!cached) cached = nativeImport('@landfall/diagnosis-agent') as unknown as Promise<DiagnosisEngine>;
  return cached;
}
