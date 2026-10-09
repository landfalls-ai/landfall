// adapter.ts — the RemediationAdapter port (pluggable-core T109, research R20,
// contracts/phase-3-ports.md).
//
// Landfall never approves or runs a remediation (constitution v2.0.0, Principle
// V). This port therefore has EXACTLY four members: `name`, `capabilities`,
// `describe` and `dryRun` — and nothing that changes state. The member set is
// pinned by a type-level test (`test/adapter-shape.spec.ts`) and a source scan
// (`test/no-execute-members.spec.ts`) so that an `execute`, `apply`, `rollback`
// or `run` member cannot be added without failing CI. Nothing in the product
// calls `dryRun` today; the port exists so a future spec can preview what a
// suggestion would touch, still without Landfall applying it.
import type { AdapterResult, ProposalInput } from './types';

/** What an adapter is handed to preview: the suggestion as proposed, plus its id. */
export interface RemediationProposal extends ProposalInput {
  remediationId: string;
}

/**
 * The outcome of a preview. Overlaps `AdapterResult` (`ok`, `simulated`,
 * `output`, `error`) on purpose so a recorded preview reads the same way the
 * historical execution results do in old timelines; `simulated` is always true
 * for a dry run — no adapter may claim otherwise.
 */
export interface DryRunResult extends AdapterResult {
  simulated: true;
  /** The proposal the preview was computed for, echoed back for the record. */
  proposal: RemediationProposal;
  /** What the change would touch, as the adapter understands it. */
  wouldTouch: string;
}

export interface RemediationAdapterCapabilities {
  dryRun: boolean;
}

export interface RemediationAdapterDescription {
  name: string;
  summary: string;
}

export interface RemediationAdapter {
  readonly name: string;
  capabilities(): RemediationAdapterCapabilities;
  describe(): RemediationAdapterDescription;
  dryRun(proposal: RemediationProposal): Promise<DryRunResult>;
}

/** Nest injection token for the one bound adapter per process. */
export const REMEDIATION_ADAPTER = Symbol('REMEDIATION_ADAPTER');

/** Thrown by an adapter that cannot preview (the default null adapter). */
export class RemediationAdapterUnavailableError extends Error {
  constructor(adapterName: string) {
    super(
      `remediation adapter "${adapterName}" cannot dry-run: no remediation adapter is configured (REMEDIATION_ADAPTER unset)`,
    );
    this.name = 'RemediationAdapterUnavailableError';
  }
}
