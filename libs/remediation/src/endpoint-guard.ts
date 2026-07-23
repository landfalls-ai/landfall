// endpoint-guard.ts — production-endpoint safety guard for remediation writes
// (feature 017). A real write adapter must FAIL CLOSED against a non-local
// (production-looking) endpoint unless an operator EXPLICITLY opts in. This means
// a misconfigured prod AWS_ENDPOINT_URL cannot silently cause real changes — and
// the autopilot (which only ever uses LocalStack) can never reach prod. Pure +
// jest-testable.

/** A local/dev endpoint (LocalStack) — safe to write to freely. */
export function isLocalEndpoint(endpoint: string): boolean {
  return /localhost|127\.0\.0\.1|localstack|:4566/.test(endpoint ?? '');
}

/**
 * Decide whether a remediation write against `endpoint` is permitted. Local
 * endpoints are always allowed; a non-local (production) endpoint is REFUSED
 * unless `allowProd` is explicitly true (from REMEDIATION_ALLOW_PROD).
 */
export function endpointGuard(endpoint: string, allowProd: boolean): { ok: boolean; reason?: string } {
  if (isLocalEndpoint(endpoint)) return { ok: true };
  if (allowProd) return { ok: true };
  return {
    ok: false,
    reason: `refusing a non-local remediation endpoint ("${endpoint}") — set REMEDIATION_ALLOW_PROD=true to permit real production writes`,
  };
}
