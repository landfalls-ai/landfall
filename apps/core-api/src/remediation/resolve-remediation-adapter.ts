// resolve-remediation-adapter.ts — the REMEDIATION_ADAPTER binding's resolver
// (pluggable-core T109, research R20). A plain function, unit-testable without
// the DI graph.
//
// DEVIATION from the other selectors (recorded, deliberate): there is no
// `REMEDIATION_ADAPTER` key in `libs/config`'s schema and no `AppConfigService`
// accessor for it. The DEFAULT is NO adapter at all — `NullRemediationAdapter`,
// whose `capabilities().dryRun` is false and whose `dryRun` rejects — because
// Landfall never approves or runs a remediation (constitution v2.0.0, Principle
// V) and nothing in the product calls `dryRun` yet. The only selectable
// implementation is the in-memory echo, and it is reachable ONLY through an
// explicit `REMEDIATION_ADAPTER=memory` read straight off `process.env` here
// and guarded by `assertNotProduction` (so a production box cannot select it).
// Adding the key to `config.schema.ts` would advertise a selector whose only
// value is a test double; the schema stays untouched until a real adapter
// exists, and that adapter's spec adds the key.
import { assertNotProduction } from '@landfall/config';
import {
  InMemoryRemediationAdapter,
  RemediationAdapterUnavailableError,
  type DryRunResult,
  type RemediationAdapter,
  type RemediationAdapterCapabilities,
  type RemediationAdapterDescription,
} from '@landfall/remediation';

export const REMEDIATION_ADAPTER_VALUES = ['memory'] as const;

/** The default: no adapter is configured, so no preview is possible. */
export class NullRemediationAdapter implements RemediationAdapter {
  readonly name = 'none';

  capabilities(): RemediationAdapterCapabilities {
    return { dryRun: false };
  }

  describe(): RemediationAdapterDescription {
    return { name: 'none', summary: 'No remediation adapter is configured; previews are unavailable.' };
  }

  async dryRun(): Promise<DryRunResult> {
    throw new RemediationAdapterUnavailableError(this.name);
  }
}

export interface RemediationAdapterEnv {
  REMEDIATION_ADAPTER?: string;
  NODE_ENV?: string;
}

export function resolveRemediationAdapter(env: RemediationAdapterEnv = process.env): RemediationAdapter {
  const selected = (env.REMEDIATION_ADAPTER ?? '').trim();
  if (selected === '') return new NullRemediationAdapter();
  switch (selected) {
    case 'memory':
      assertNotProduction('InMemoryRemediationAdapter', env.NODE_ENV);
      return new InMemoryRemediationAdapter(env.NODE_ENV);
    default:
      throw new Error(
        `REMEDIATION_ADAPTER=${JSON.stringify(selected)} is not a supported remediation adapter; accepted values: ${REMEDIATION_ADAPTER_VALUES.join(', ')} (unset for none)`,
      );
  }
}
