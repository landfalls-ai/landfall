// Demo API client (feature 036) — the first-run guided demo's wizard endpoints.
// contracts/demo-api.md.
import { authHeaders, fetchJson, fetchVoid, orgPath, parseError } from '@landfall/warroom-ui';

export interface DemoConnectionStatus {
  localstackConfirmed: boolean;
  agentConnected: boolean;
  investigationStarted: boolean;
}

export interface DemoStatus {
  incidentId: string;
  status: 'active' | 'archived';
  connection: DemoConnectionStatus;
}

/** GET /o/:slug/demo — `null` when there is no first-run guided demo for this
 * org: an empty 200 since 2026-09-27, a 404 from a server older than that. */
export async function getDemoStatus(slug: string): Promise<DemoStatus | null> {
  const res = await fetch(`${orgPath(slug)}/demo`, { headers: authHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseError(res));
  const body = await res.text();
  return body ? (JSON.parse(body) as DemoStatus) : null;
}

/**
 * POST /o/:slug/demo/start — a member-initiated replay of the guided demo, for
 * showing a teammate the dual-connection join flow outside the org's one-time
 * automatic first-run seed. Reuses the live demo incident if one is already in
 * progress; the caller should just refetch `getDemoStatus` afterwards (the
 * `DemoWizard` overlay picks it up from there).
 */
export async function startDemo(slug: string): Promise<{ incidentId: string }> {
  return fetchJson(`${orgPath(slug)}/demo/start`, { method: 'POST', body: {} });
}

/** Reports the wizard's own client-side `/_localstack/health` success (FR-010). */
export async function confirmDemoLocalstack(slug: string, incidentId: string): Promise<DemoConnectionStatus> {
  const res = await fetch(
    `${orgPath(slug)}/demo/${encodeURIComponent(incidentId)}/localstack-confirmed`,
    { method: 'POST', headers: authHeaders(), body: JSON.stringify({}) },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as DemoConnectionStatus;
}

/** Archives the demo incident on wizard completion or explicit skip (FR-012). */
export async function finishDemo(
  slug: string,
  incidentId: string,
  reason: 'completed' | 'skipped',
): Promise<void> {
  await fetchVoid(`${orgPath(slug)}/demo/${encodeURIComponent(incidentId)}/finish`, {
    method: 'POST',
    body: { reason },
  });
}
