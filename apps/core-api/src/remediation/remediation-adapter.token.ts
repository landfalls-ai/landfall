// remediation-adapter.token.ts — the injection token core-api binds the one
// RemediationAdapter to (pluggable-core T109, research R20). A re-export so a
// consumer in this app injects `@Inject(REMEDIATION_ADAPTER)` without reaching
// into the lib's module layout, the same shape the other ports use.
export {
  REMEDIATION_ADAPTER,
  RemediationAdapterUnavailableError,
  type DryRunResult,
  type RemediationAdapter,
  type RemediationProposal,
} from '@landfall/remediation';
