// Vendor Status Watch (specs/20260825-vendor-status-watch, epic #2029) — contracts/http-api.md.
// GET /providers is reachable without the entitlement (US5 scenario 1: "visible and explained,
// not hidden"); the mutating routes 402 when the org's plan doesn't carry `vendor-status-watch`.
import { fetchJson, fetchVoid, orgPath } from '@landfall/warroom-ui';

export type VendorStatusProvider = 'cloudflare' | 'datadog' | 'github' | 'stripe';

export interface VendorStatusProviderView {
  provider: VendorStatusProvider;
  displayName: string;
  entitled: boolean;
  subscription: null | { responseLevel: 'notify' | 'auto-incident'; severityThreshold: string | null; enabled: boolean };
  health: { lastSuccessAt: string | null; blindSince: string | null; consecutiveFailures: number };
}

export interface VendorStatusMatchView {
  id: string;
  provider: VendorStatusProvider;
  advisoryTitle: string;
  advisoryUrl: string;
  impact: string;
  matchedElementTitle: string;
  elementConfidence: 'established' | 'unconfirmed';
  matchReasoning: string;
  outcome: 'notified' | 'incident-opened' | 'incident-attached' | 'incident-enriched' | 'ignored-recovery-no-open-match';
  incidentId: string | null;
  createdAt: string;
}

export async function listVendorStatusProviders(slug: string): Promise<VendorStatusProviderView[]> {
  const r = await fetchJson<{ providers?: VendorStatusProviderView[] }>(`${orgPath(slug)}/vendor-status/providers`);
  return r.providers ?? [];
}

export async function upsertVendorStatusProvider(
  slug: string,
  provider: VendorStatusProvider,
  input: { responseLevel: 'notify' | 'auto-incident'; severityThreshold?: string; enabled?: boolean },
): Promise<void> {
  await fetchVoid(`${orgPath(slug)}/vendor-status/providers/${encodeURIComponent(provider)}`, {
    method: 'PUT',
    body: input,
  });
}

export async function unsubscribeVendorStatusProvider(slug: string, provider: VendorStatusProvider): Promise<void> {
  await fetchVoid(`${orgPath(slug)}/vendor-status/providers/${encodeURIComponent(provider)}`, { method: 'DELETE' });
}

export async function listVendorStatusMatches(slug: string, outcome = 'notified'): Promise<VendorStatusMatchView[]> {
  const r = await fetchJson<{ matches?: VendorStatusMatchView[] }>(
    `${orgPath(slug)}/vendor-status/matches?outcome=${encodeURIComponent(outcome)}`,
  );
  return r.matches ?? [];
}

/** FR-012: the single action a `notify`-level match offers. */
export async function declareVendorStatusMatch(slug: string, matchId: string): Promise<{ outcome: string; incidentId: string; workspaceUrl: string }> {
  return fetchJson(`${orgPath(slug)}/vendor-status/matches/${encodeURIComponent(matchId)}/declare`, { method: 'POST' });
}
