// in-memory-workflow-runner.ts — the recording WorkflowRunner for unit specs and
// local runs (pluggable-core T118, research R24). Records every `runStage` call
// and runs nothing; refuses to construct under NODE_ENV=production through the
// shared `assertNotProduction` guard (contracts/plugin-contract.md §5).
import { assertNotProduction } from '@landfall/config';
import type { WorkflowRunner, WorkflowRunnerCapabilities } from './runner.port';
import type { LifecycleStage } from './workflow-config.types';

export interface RecordedStageRun {
  slug: string;
  incidentId: string;
  stage: LifecycleStage;
}

export class InMemoryWorkflowRunner implements WorkflowRunner {
  readonly name = 'memory';
  /** Every `runStage` call, in order. */
  readonly calls: RecordedStageRun[] = [];

  constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
    assertNotProduction('InMemoryWorkflowRunner', nodeEnv);
  }

  capabilities(): WorkflowRunnerCapabilities {
    return { durable: false };
  }

  async runStage(slug: string, incidentId: string, stage: LifecycleStage): Promise<void> {
    this.calls.push({ slug, incidentId, stage });
  }
}
