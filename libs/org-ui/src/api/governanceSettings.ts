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
  /** specs/20260921-101054-war-room-chat-context (FR-021, T034): how long the
   * investigator waits for a human to answer a question nobody addressed to it
   * before it takes the turn itself. Milliseconds; `null` means the product
   * default (`CHAT_REACTION_QUESTION_GRACE_MS`, 20 s). Absent on a server that
   * predates the field, which the panel treats as `null`. */
  chatQuestionGraceMs?: number | null;
}

/** The product default the panel shows when the organization has not set one. */
export const DEFAULT_CHAT_QUESTION_GRACE_MS = 20_000;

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
  patch: {
    retractionDeliveryMode?: RetractionDeliveryMode;
    adminAdmitEnabled?: boolean;
    /** Milliseconds, or `null` to return to the product default. */
    chatQuestionGraceMs?: number | null;
  },
): Promise<GovernanceSettings> {
  return fetchJson(`${orgPath(slug)}/governance-settings`, {
    method: 'PATCH',
    body: patch,
    mapError: governanceError,
  });
}
