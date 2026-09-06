// in-memory-adapter.ts — the only RemediationAdapter that ships (pluggable-core
// T109, research R20). A describe/dryRun echo for tests and local runs: it
// touches nothing, and it refuses to construct under NODE_ENV=production
// through the shared `assertNotProduction` guard every in-memory port
// implementation follows (contracts/plugin-contract.md §5).
import { assertNotProduction } from '@landfall/config';
import type {
  DryRunResult,
  RemediationAdapter,
  RemediationAdapterCapabilities,
  RemediationAdapterDescription,
  RemediationProposal,
} from './adapter';

export class InMemoryRemediationAdapter implements RemediationAdapter {
  readonly name = 'memory';

  constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
    assertNotProduction('InMemoryRemediationAdapter', nodeEnv);
  }

  capabilities(): RemediationAdapterCapabilities {
    return { dryRun: true };
  }

  describe(): RemediationAdapterDescription {
    return {
      name: 'memory',
      summary:
        'In-memory preview adapter: echoes a proposal back as a simulated dry run and never touches any system.',
    };
  }

  async dryRun(proposal: RemediationProposal): Promise<DryRunResult> {
    return {
      ok: true,
      simulated: true,
      proposal: { ...proposal, params: proposal.params ? { ...proposal.params } : undefined },
      wouldTouch: proposal.dryRunPreview,
      output: `simulated ${proposal.actionType}: ${proposal.dryRunPreview}`,
    };
  }
}
