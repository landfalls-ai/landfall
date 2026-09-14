// Buzz connection (feature 20260905-104436-buzz-acp-integration): the org's one
// Buzz connection, its Buzz-side admission steps, the standing approval and key
// rotation. Every route is admin-only server-side; nothing here ever carries a
// secret — the bot's key is generated and kept server-side.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export interface BuzzStatus {
  state: 'unconfigured' | 'needsMembership' | 'active' | 'paused';
  relayUrl: string | null;
  channelId: string | null;
  pubkey: string | null;
  npub: string | null;
  membershipVerifiedAt: string | null;
  rotatedAt: string | null;
  attestation: { present: boolean; ownerPubkey: string | null };
  approval: {
    templateVersion: string | null;
    currentTemplateVersion: string;
    approvedAt: string | null;
    approvedByName: string | null;
    valid: boolean;
  };
  egress: { realEgressEnabled: boolean; effective: 'real' | 'simulated' };
  commands: { addMember: string | null; attest: string | null };
  trigger: { secretIssued: boolean; webhookPath: string };
}

const base = (slug: string) => `${orgPath(slug)}/buzz`;

export function getBuzz(slug: string): Promise<BuzzStatus> {
  return fetchJson(base(slug));
}

export function connectBuzz(slug: string, body: { relayUrl: string; channelId: string }): Promise<BuzzStatus> {
  return fetchJson(base(slug), { method: 'POST', body });
}

export function verifyBuzz(slug: string): Promise<{ ok: boolean; status: 'connected' | 'failed'; message: string }> {
  return fetchJson(`${base(slug)}/verify`, { method: 'POST' });
}

export function approveBuzz(slug: string, templateVersion: string): Promise<BuzzStatus> {
  return fetchJson(`${base(slug)}/approve`, { method: 'POST', body: { templateVersion } });
}

export function setBuzzAttestation(slug: string, authTag: unknown): Promise<BuzzStatus> {
  return fetchJson(`${base(slug)}/attestation`, { method: 'POST', body: { authTag } });
}

export function clearBuzzAttestation(slug: string): Promise<BuzzStatus> {
  return fetchJson(`${base(slug)}/attestation`, { method: 'DELETE' });
}

export function rotateBuzz(slug: string): Promise<BuzzStatus> {
  return fetchJson(`${base(slug)}/rotate`, { method: 'POST' });
}

export function disconnectBuzz(slug: string): Promise<{ ok: true }> {
  return fetchJson(base(slug), { method: 'DELETE' });
}

export function issueBuzzTriggerSecret(slug: string): Promise<{ secret: string }> {
  return fetchJson(`${orgPath(slug)}/triggers/buzz-secret`, { method: 'POST' });
}
