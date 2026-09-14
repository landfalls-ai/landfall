// Maintenance / suppression windows (specs/20260910-222116-maintenance-suppression-windows, epic
// #201). Thin fetch wrappers mirroring `api/governanceSettings.ts`'s style (S2 — an earlier draft
// of this feature's contract cited `api/metrics.ts` instead, which is a single-read module with
// no write half; this feature, like governance settings, has an admin-write/member-read split).
import { fetchJson, fetchVoid, orgPath } from '@landfall/warroom-ui';
import type {
  ActiveWindowsResponse,
  MaintenanceWindowCreate,
  MaintenanceWindowUpdate,
  MaintenanceWindowView,
  SuppressedTriggerView,
  SuppressedTriggersPage,
} from '@landfall/contracts';

export type {
  ActiveWindowsResponse,
  MaintenanceWindowCreate,
  MaintenanceWindowUpdate,
  MaintenanceWindowView,
  SuppressedTriggerView,
  SuppressedTriggersPage,
};

function windowsError(status: number, message: string): string {
  return status === 403 && message.startsWith('Request failed')
    ? 'You must be an organization admin to manage maintenance windows.'
    : message;
}

export async function listMaintenanceWindows(slug: string): Promise<MaintenanceWindowView[]> {
  return fetchJson(`${orgPath(slug)}/maintenance-windows`, { mapError: windowsError });
}

export async function createMaintenanceWindow(slug: string, input: MaintenanceWindowCreate): Promise<MaintenanceWindowView> {
  return fetchJson(`${orgPath(slug)}/maintenance-windows`, { method: 'POST', body: input, mapError: windowsError });
}

export async function updateMaintenanceWindow(
  slug: string,
  id: string,
  patch: MaintenanceWindowUpdate,
): Promise<MaintenanceWindowView> {
  return fetchJson(`${orgPath(slug)}/maintenance-windows/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    mapError: windowsError,
  });
}

export async function deleteMaintenanceWindow(slug: string, id: string): Promise<void> {
  return fetchVoid(`${orgPath(slug)}/maintenance-windows/${encodeURIComponent(id)}`, { method: 'DELETE', mapError: windowsError });
}

/** FR-009/US3 — member-readable, drives the incidents-tab banner. */
export async function getActiveMaintenanceWindows(slug: string): Promise<ActiveWindowsResponse> {
  return fetchJson(`${orgPath(slug)}/maintenance-windows/active`);
}

/** FR-007/SC-003 — admin-only (S3, senior design review). */
export async function listSuppressedTriggers(
  slug: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<SuppressedTriggersPage> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.cursor !== undefined) params.set('cursor', options.cursor);
  const qs = params.toString();
  return fetchJson(`${orgPath(slug)}/maintenance-windows/suppressed${qs ? `?${qs}` : ''}`, { mapError: windowsError });
}
