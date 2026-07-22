// self-debug.ts — the bounded regenerate-on-error loop. (Feature 003, US2:
// T030/T031/T032.)
//
// Model-generated code frequently fails on the first try. This loop drives the
// injected CodeGenerator: on a failure (build error, runtime error, or — once
// US3 wires it — a data-contract violation) it feeds the structured error back
// and asks for a revision, retrying up to `maxAttempts` and within a total
// wall-clock budget across all attempts. It ALWAYS terminates: on exhaustion it
// gives up cleanly with the last error (never a hang / infinite loop). Every
// attempt is recorded for provenance.

import type { ExecutionResult } from '../execution/types';
import type { ModuleManifest } from '../manifest/manifest';
import type { CodeGenerator, GeneratedCode, WidgetIntent } from '../ports/ports';

export interface AttemptRecord {
  attempt: number;
  codeName: string;
  outcome: 'ok' | 'error';
  /** The structured error that will be fed back to the generator (build or runtime). */
  error?: string;
}

export interface SelfDebugSession {
  attempts: AttemptRecord[];
  finalOutcome: 'produced' | 'gave-up';
  result?: ExecutionResult;
  manifest?: ModuleManifest;
  lastError?: string;
}

export interface SelfDebugDeps {
  generator: CodeGenerator;
  /** Compile+validate+sign+publish; throws (e.g. BuildError) on a bad module. */
  build: (code: GeneratedCode) => Promise<ModuleManifest>;
  /** Run the published module in the sandbox; returns ok|error (never throws for a widget fault). */
  render: (moduleId: string) => Promise<ExecutionResult>;
  maxAttempts: number;
  /** Total wall-clock budget across ALL attempts for this one widget. */
  totalBudgetMs: number;
  /** Emitted once when the loop gives up (core-api maps this to a timeline event, US5). */
  onGaveUp?: (session: SelfDebugSession) => void;
  /** Injectable clock (tests). */
  now?: () => number;
}

export async function runSelfDebug(intent: WidgetIntent, deps: SelfDebugDeps): Promise<SelfDebugSession> {
  const now = deps.now ?? Date.now;
  const started = now();
  const attempts: AttemptRecord[] = [];
  let priorError: string | undefined;

  for (let attempt = 1; attempt <= deps.maxAttempts; attempt++) {
    // Total-budget guard (T031): never spend more than totalBudgetMs across attempts.
    if (now() - started > deps.totalBudgetMs) {
      priorError = priorError ?? 'self-debug budget exhausted before completion';
      break;
    }

    const code = await deps.generator.generate(intent, priorError);

    // Build (may throw BuildError etc.)
    let manifest: ModuleManifest;
    try {
      manifest = await deps.build(code);
    } catch (e) {
      priorError = (e as Error).message;
      attempts.push({ attempt, codeName: code.name, outcome: 'error', error: priorError });
      continue;
    }

    // Run in the sandbox
    const result = await deps.render(manifest.moduleId);
    if (result.outcome === 'ok') {
      attempts.push({ attempt, codeName: code.name, outcome: 'ok' });
      return { attempts, finalOutcome: 'produced', result, manifest };
    }
    priorError = result.error?.message ?? `${result.error?.kind ?? 'unknown'} error`;
    attempts.push({ attempt, codeName: code.name, outcome: 'error', error: priorError });
  }

  const session: SelfDebugSession = { attempts, finalOutcome: 'gave-up', lastError: priorError };
  deps.onGaveUp?.(session);
  return session;
}
