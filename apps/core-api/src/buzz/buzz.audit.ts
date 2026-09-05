// buzz.audit.ts — the audit vocabulary of the Buzz integration (feature
// 20260905-104436-buzz-acp-integration, T052). Every entry is recorded BY VALUE
// ONLY: a public key, a template version, a channel id — never a secret key and
// never the relay's raw response. The actor is the admin who clicked, so the
// record names the person who authorized each step (Principle IV).
export const BUZZ_AUDIT_ACTIONS = {
  connectionCreated: 'buzz.connection.created',
  connectionUpdated: 'buzz.connection.updated',
  connectionRemoved: 'buzz.connection.removed',
  attestationRecorded: 'buzz.attestation.recorded',
  attestationRemoved: 'buzz.attestation.removed',
  approvalRecorded: 'buzz.approval.recorded',
  keyRotated: 'buzz.key.rotated',
} as const;

/** The system actor every Buzz reactor/sweep write on the timeline is attributed to. */
export const BUZZ_ACTOR = 'buzz-bridge';
