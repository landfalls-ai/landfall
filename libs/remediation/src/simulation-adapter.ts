// simulation-adapter.ts — the dry-run/simulation WriteAdapter (feature 007).
//
// The ONLY adapter registered in this feature. It performs NO real side effect: it
// returns a deterministic, clearly-labelled `simulated: true` result describing
// what WOULD run. This keeps the whole execution path exercisable (and its gate
// tested) without touching real infrastructure or requiring production
// credentials — which the autopilot must never wire unattended.

import type { AdapterContext, RemediationAction, WriteAdapter } from './adapter';
import type { AdapterResult } from './types';

export class SimulationWriteAdapter implements WriteAdapter {
  readonly id = 'simulation';

  supports(_actionType: string): boolean {
    return true; // simulates any action type (dry-run)
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async execute(action: RemediationAction, ctx: AdapterContext): Promise<AdapterResult> {
    const params = Object.keys(action.params ?? {}).length ? ` ${JSON.stringify(action.params)}` : '';
    return {
      ok: true,
      simulated: true,
      output: `[simulated] would execute ${action.actionType}${params} for incident ${ctx.incidentId} (no real change made)`,
    };
  }
}
