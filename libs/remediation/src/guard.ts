// guard.ts — THE execution gate (feature 007, Constitution V). Pure + total.
//
// Execution is allowed ONLY when the remediation has a human approval bound to its
// CURRENT version and has not already executed, and a registered adapter supports
// the action type. Every other case returns a specific reason and nothing runs.

import type { GuardDecision, RemediationState } from './types';

export function canExecute(state: RemediationState | undefined, hasAdapter: boolean): GuardDecision {
  if (!state) return { ok: false, reason: 'unknown-remediation' };
  if (state.executed) return { ok: false, reason: 'already-executed' };
  if (!state.approvedByHuman) return { ok: false, reason: state.approvedVersion ? 'approver-not-human' : 'not-approved' };
  if (state.approvedVersion !== state.version) return { ok: false, reason: 'version-mismatch' };
  if (state.status !== 'approved') return { ok: false, reason: 'not-approved' };
  if (!hasAdapter) return { ok: false, reason: 'no-adapter' };
  return { ok: true };
}
