// Per-org governance settings (Main-Context Governance, feature
// 20260903-101046, FR-021): how an agent is told that a main-context item it
// had pulled was voted out. The admission gate's own mode keeps its existing
// client (`./admission`); this file carries only what is new.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export type RetractionDeliveryMode = 'urgency-routing' | 'always-interrupt' | 'next-interaction';

export interface GovernanceSettings {
  retractionDeliveryMode: RetractionDeliveryMode;
  retractionDeliveryModes: RetractionDeliveryMode[];
  /** Feature 20260904-095747 (D2, FR-009): "Admins may admit items directly".
   * Default on; a change is audited as `governance.settings.changed` with
   * `setting: 'adminAdmit'` (FR-010). */
  adminAdmitEnabled: boolean;
}

function governanceError(status: number, message: string): string {
  return status === 403 && message.startsWith('Request failed')
    ? 'You must be an organization admin to change governance settings.'
    : message;
}

export async function getGovernanceSettings(slug: string): Promise<GovernanceSettings> {
  return fetchJson(`${orgPath(slug)}/governance-settings`, { mapError: governanceError });
}

export async function setGovernanceSettings(
  slug: string,
  patch: { retractionDeliveryMode?: RetractionDeliveryMode; adminAdmitEnabled?: boolean },
): Promise<GovernanceSettings> {
  return fetchJson(`${orgPath(slug)}/governance-settings`, {
    method: 'PATCH',
    body: patch,
    mapError: governanceError,
  });
}
