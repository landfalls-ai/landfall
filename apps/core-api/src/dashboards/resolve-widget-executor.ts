// resolve-widget-executor.ts — the WIDGET_EXECUTOR selector's resolver
// (pluggable-core T060, contracts/plugin-contract.md §3, research.md R13). A
// plain function, unit-testable without the DI graph, like every other
// `resolve-*.ts` in this app.
//
// Fails closed: the default `inprocess` reproduces today's PanelHost-in-core-api
// exactly (over the engine state the caller supplies, i.e. the same registry it
// compiles into); `sandbox-worker` requires BOTH companions and names them;
// `memory` binds the engine's in-memory executor (which itself refuses
// production); anything else throws naming the variable and its accepted values,
// never a silent fallback.
import type { AppConfigService } from '@landfall/config';
import { InMemoryWidgetExecutor, type WidgetExecutor } from '@landfall/dashboard-engine';
import { createInProcessWidgetExecutor, type InProcessExecutorDeps } from './in-process-widget-executor';
import { SandboxWorkerWidgetExecutor } from './sandbox-worker-widget-executor';

export const WIDGET_EXECUTOR_VALUES = ['inprocess', 'sandbox-worker', 'memory'] as const;

export type WidgetExecutorConfig = Pick<AppConfigService, 'widgetExecutor' | 'nodeEnv'>;

export function resolveWidgetExecutor(config: WidgetExecutorConfig, deps: InProcessExecutorDeps): WidgetExecutor {
  const { executor, workerUrl, workerToken } = config.widgetExecutor;
  const selected: string = executor;
  switch (selected) {
    case 'inprocess':
      return createInProcessWidgetExecutor(deps);
    case 'sandbox-worker': {
      if (!workerUrl.trim()) {
        throw new Error('WIDGET_EXECUTOR=sandbox-worker requires SANDBOX_WORKER_URL (e.g. http://sandbox-worker:3005)');
      }
      if (!workerToken.trim()) {
        throw new Error('WIDGET_EXECUTOR=sandbox-worker requires SANDBOX_WORKER_TOKEN (the bearer the worker checks on publish/render)');
      }
      return new SandboxWorkerWidgetExecutor({ baseUrl: workerUrl, token: workerToken, artifacts: deps.registry });
    }
    case 'memory':
      // The validated NODE_ENV, not a raw process.env read, so the production
      // refusal is decided by the same config every other selector uses. Its
      // proxy is the caller's (the real one in core-api), so a memory executor
      // still reads real data through the credential wall; only the registry
      // and signing key are its own.
      return new InMemoryWidgetExecutor({ proxy: deps.proxy, audit: deps.audit, nodeEnv: config.nodeEnv });
    default:
      throw new Error(
        `WIDGET_EXECUTOR=${JSON.stringify(selected)} is not a supported widget executor; ` +
          `accepted values: ${WIDGET_EXECUTOR_VALUES.join(', ')}`,
      );
  }
}
