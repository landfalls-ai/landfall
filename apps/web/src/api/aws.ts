// AWS IAM role-setup wizard API client (604-aws-iam-onboarding). Wire
// contracts: specs/604-aws-iam-onboarding/contracts/{aws-role-draft,
// aws-trust-policy,aws-permission-policy,aws-resource-access-diagnostic}.md.
//
// Follows this app's existing conventions rather than inventing a new fetch
// layer: `fetchJson` for the plain-success cases (demo.ts/marketplace.ts's
// pattern), a raw `fetch` + explicit status check when a particular
// non-2xx status is DATA rather than a generic failure — `404` meaning "no
// draft has ever been started" (demo.ts's `getDemoStatus`/slo.ts's pattern)
// and `409` meaning "this draft was regenerated since you loaded this page"
// or "this connection does not currently authenticate", each surfaced as a
// typed Error subclass so a caller can render a specific message instead of
// `fetchJson`'s generic "Request failed (409)" (marketplace.ts's
// `UninstallRefusedError` pattern).
import { authHeaders, fetchJson, orgPath, parseError, refreshSession } from './client';

export interface AwsRoleDraft {
  connectionId: string;
  externalId: string;
}

export type AwsTrustPolicyResponse =
  | {
      available: true;
      principalArn: string;
      document: Record<string, unknown>;
      /** Not yet in the documented wire contract (research.md R8 nit) — read
       * defensively; a caller pre-fills the region field with it when present
       * and leaves the field blank otherwise. */
      suggestedRegion?: string;
    }
  | { available: false; reason: string };

export type AwsAddonId = 'architecture-map' | 'optional-capabilities';

export interface AwsPermissionPolicyResponse {
  document: { Version: string; Statement: Array<Record<string, unknown>> };
  notes: string[];
}

export interface AwsRoleSetupCompleteRequest {
  roleArn: string;
  /** The externalId THIS browser tab actually displayed — round-tripped for
   * the server's mismatch check, never re-typed by the administrator
   * (research.md R6/S6, data-model.md §6). */
  externalId: string;
  region: string;
  logGroupArns?: string[];
  addons?: AwsAddonId[];
  label?: string;
}

export interface AwsRoleSetupCompleteResponse {
  integrationId: 'aws';
  connectionId: string;
  label?: string;
  configured: true;
  secretKeys: string[];
}

/** POST/DELETE .../role-setup/complete's 409 — the draft was regenerated (a
 * second tab, or an explicit "start over") since this tab loaded its own copy
 * of the external id. Thrown instead of attempting `AssumeRole` with a stale
 * value and surfacing AWS's own opaque denial (research.md R6/S6). */
export class AwsRoleSetupStaleError extends Error {
  readonly reason = 'stale-draft' as const;
  constructor(message?: string) {
    super(message ?? 'This draft was regenerated since you loaded this page — reload and try again.');
    this.name = 'AwsRoleSetupStaleError';
  }
}

export function isAwsRoleSetupStale(error: unknown): error is AwsRoleSetupStaleError {
  return error instanceof AwsRoleSetupStaleError;
}

/** The resource-access-check route's 409 — the connection does not currently
 * authenticate at all, so the diagnostic could not run (spec Edge Cases: this
 * must never be reported as both capabilities "blocked"). */
export class AwsResourceAccessUnauthenticatedError extends Error {
  readonly reason = 'not-authenticated' as const;
}

export function isAwsResourceAccessUnauthenticated(error: unknown): error is AwsResourceAccessUnauthenticatedError {
  return error instanceof AwsResourceAccessUnauthenticatedError;
}

export interface AwsResourceAccessResult {
  checkedAt: string;
  metrics: { reachable: boolean; error?: string };
  logs: { reachable: boolean; error?: string };
}

const roleSetupBase = (slug: string): string => `${orgPath(slug)}/integrations/aws/role-setup`;

/**
 * GET .../role-setup — `null` on 404, which (per the M1-revised contract)
 * means "this tenant's AWS provider has never had a role-setup draft started
 * at all", not merely "no draft is in progress" — a draft, once ever started,
 * lives forever at this fixed id, just perpetually overwritten. The wizard
 * calls this on mount and starts a fresh draft only when this resolves to
 * `null` — never unconditionally (research.md R6/S6).
 */
export async function getAwsRoleDraft(slug: string): Promise<AwsRoleDraft | null> {
  const res = await fetch(roleSetupBase(slug), { headers: authHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as AwsRoleDraft;
}

/** POST .../role-setup — always generates a fresh external id, overwriting
 * any existing draft for this tenant (research.md R1/R2). */
export function startAwsRoleDraft(slug: string): Promise<AwsRoleDraft> {
  return fetchJson(roleSetupBase(slug), { method: 'POST', body: {} });
}

/** DELETE .../role-setup — the wizard's "start over" affordance. Per the M1
 * fix this performs the identical overwrite `POST` does, never a real
 * removal; the response shape is kept for backward compatibility. */
export function abandonAwsRoleDraft(slug: string): Promise<{ removed: true }> {
  return fetchJson(roleSetupBase(slug), { method: 'DELETE' });
}

/** GET .../role-setup/trust-policy — `null` on 404 (no draft exists yet; the
 * caller should start one first). */
export async function getAwsTrustPolicy(slug: string): Promise<AwsTrustPolicyResponse | null> {
  const res = await fetch(`${roleSetupBase(slug)}/trust-policy`, { headers: authHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as AwsTrustPolicyResponse;
}

/** GET .../role-setup/permission-policy — a pure function of its query
 * params; no draft or tenant state required (contracts/aws-permission-policy.md). */
export function getAwsPermissionPolicy(
  slug: string,
  opts: { logGroupArns?: string[]; addons?: AwsAddonId[] } = {},
): Promise<AwsPermissionPolicyResponse> {
  const params = new URLSearchParams();
  if (opts.logGroupArns?.length) params.set('logGroupArns', opts.logGroupArns.join(','));
  if (opts.addons?.length) params.set('addons', opts.addons.join(','));
  const qs = params.toString();
  return fetchJson(`${roleSetupBase(slug)}/permission-policy${qs ? `?${qs}` : ''}`);
}

/**
 * POST .../role-setup/complete. A 409 (stale draft) is read as data and
 * thrown as `AwsRoleSetupStaleError`; every other non-2xx falls through to
 * `fetchJson`'s generic message handling (404 no-draft, 400 validation/
 * verification-failure — both already carry an actionable AWS/validation
 * message per contracts/aws-role-draft.md).
 */
export async function completeAwsRoleSetup(
  slug: string,
  body: AwsRoleSetupCompleteRequest,
): Promise<AwsRoleSetupCompleteResponse> {
  const url = `${roleSetupBase(slug)}/complete`;
  const request = (): Promise<Response> =>
    fetch(url, { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) });
  let res = await request();
  if (res.status === 401 && (await refreshSession())) {
    res = await request();
  }
  if (res.status === 409) {
    throw new AwsRoleSetupStaleError(await parseError(res));
  }
  if (!res.ok) {
    // Delegate the message shape to the shared client rather than duplicating
    // `parseError`'s handling here (marketplace.ts's `uninstallSource` pattern).
    return fetchJson(url, { method: 'POST', body });
  }
  return (await res.json()) as AwsRoleSetupCompleteResponse;
}

/**
 * POST .../connections/:connectionId/resource-access-check (Story 5). A 409
 * (the connection does not currently authenticate) is read as data and
 * thrown as `AwsResourceAccessUnauthenticatedError`.
 */
export async function checkAwsResourceAccess(slug: string, connectionId: string): Promise<AwsResourceAccessResult> {
  const url = `${orgPath(slug)}/integrations/aws/connections/${encodeURIComponent(connectionId)}/resource-access-check`;
  const request = (): Promise<Response> => fetch(url, { method: 'POST', headers: authHeaders(), body: JSON.stringify({}) });
  let res = await request();
  if (res.status === 401 && (await refreshSession())) {
    res = await request();
  }
  if (res.status === 409) {
    throw new AwsResourceAccessUnauthenticatedError(await parseError(res));
  }
  if (!res.ok) {
    return fetchJson(url, { method: 'POST', body: {} });
  }
  return (await res.json()) as AwsResourceAccessResult;
}
