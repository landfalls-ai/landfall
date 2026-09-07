// resolve-workflow-runner.ts — the WORKFLOW_RUNNER selector's resolver
// (pluggable-core T118, research R24): a plain function, unit-testable without
// the DI graph. `steps` (the default) is today's step runner, handed in by the
// module because it is a Nest service with its own injected dependencies;
// `memory` records calls (and refuses NODE_ENV=production); anything else
// throws naming the variable and its accepted values — never a silent fallback.
import type { AppConfigService } from '@landfall/config';
import { InMemoryWorkflowRunner } from './in-memory-workflow-runner';
import type { WorkflowRunner } from './runner.port';

export const WORKFLOW_RUNNER_VALUES = ['steps', 'memory'] as const;

export function resolveWorkflowRunner(
  config: Pick<AppConfigService, 'workflowRunner' | 'nodeEnv'>,
  steps: WorkflowRunner,
): WorkflowRunner {
  const selected: string = config.workflowRunner;
  switch (selected) {
    case 'steps':
      return steps;
    case 'memory':
      return new InMemoryWorkflowRunner(config.nodeEnv);
    default:
      throw new Error(
        `WORKFLOW_RUNNER=${JSON.stringify(selected)} is not a supported workflow runner; accepted values: ${WORKFLOW_RUNNER_VALUES.join(', ')}`,
      );
  }
}
