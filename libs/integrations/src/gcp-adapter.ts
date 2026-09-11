// gcp-adapter.ts — Google Cloud (service account) integration (feature 018i). API
// investigation (Google identity docs + RFC 7523, 2026-07): server-to-server access
// uses the service-account JWT-bearer flow — sign an RS256 JWT with the SA private
// key, then POST it to the token URI:
//   grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer & assertion=<signed JWT>
// The returned Bearer access token calls Google APIs (no user-consent step). verify()
// signs the assertion, exchanges it, and runs a read-only probe
//   GET https://cloudresourcemanager.googleapis.com/v1/projects
// (200 = the SA can read projects). The user pastes their SA JSON key at runtime; the
// key never leaves the credential wall and the gate test signs with an ephemeral
// keypair against injected-fetch fixtures (no real Google call).
import { createSign } from 'node:crypto';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const CRM_PROBE = 'https://cloudresourcemanager.googleapis.com/v1/projects?pageSize=1';
// Read-only scope — least privilege for a health probe.
// epic #275 (senior design review S6): `libs/signals/src/plugins/gcp-monitoring/factory.ts`'s
// GcpMonitoringSourceFactory mints its OWN token for its OWN, narrower scope pair
// (`monitoring.read logging.read`), independent of this constant — `cloud-platform.read-only`
// does NOT authorize Cloud Monitoring reads (`projects.timeSeries.list` requires
// `cloud-platform`, `monitoring`, or `monitoring.read`). The two scopes are deliberately
// different; a green verify() here does not guarantee the factory's reads will authenticate.
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

interface ServiceAccountKey { client_email?: string; private_key?: string; token_uri?: string; project_id?: string }

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Build + RS256-sign the assertion JWT. `nowSec` is injectable for deterministic tests.
function signAssertion(sa: ServiceAccountKey, aud: string, nowSec: number): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud, iat: nowSec, exp: nowSec + 3600 }));
  const signingInput = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  const sig = b64url(signer.sign(sa.private_key as string));
  return `${signingInput}.${sig}`;
}

export class GcpIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'gcp';
  readonly name = 'Google Cloud';
  // epic #275 (story #279): flipped to include 'telemetry' alongside the read-only
  // GcpMonitoringPlugin/GcpMonitoringSourceFactory landing in the same change
  // (libs/signals/src/plugins/gcp-monitoring/) — research.md R6.
  readonly capabilities = ['telemetry', 'cloud'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Gcp.tsx.
  readonly docsPath = 'integrations/gcp';
  readonly configSchema = {
    fields: [
      { key: 'serviceAccountJson', label: 'Service account key (JSON)', type: 'secret' as const, required: true, help: 'Paste the full service-account JSON key (contains client_email + private_key)' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const raw = String(config.serviceAccountJson ?? '');
    if (!raw) return { ok: false, status: 'failed', detail: 'serviceAccountJson required' };
    let sa: ServiceAccountKey;
    try {
      sa = JSON.parse(raw) as ServiceAccountKey;
    } catch {
      return { ok: false, status: 'failed', detail: 'serviceAccountJson is not valid JSON' };
    }
    if (!sa.client_email || !sa.private_key) return { ok: false, status: 'failed', detail: 'service account key missing client_email or private_key' };
    const tokenUri = sa.token_uri || DEFAULT_TOKEN_URI;
    const f = ctx.fetchImpl ?? globalThis.fetch;
    const nowSec = Math.floor((ctx.nowMs ?? Date.now()) / 1000);
    try {
      const assertion = signAssertion(sa, tokenUri, nowSec);
      const body = new URLSearchParams({ grant_type: JWT_BEARER, assertion });
      const tokRes = await f(tokenUri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
      if (!tokRes.ok) {
        const err = (await tokRes.json().catch(() => ({}))) as { error_description?: string; error?: string };
        return { ok: false, status: 'failed', detail: `GCP token exchange HTTP ${tokRes.status}: ${err.error_description ?? err.error ?? 'rejected'}` };
      }
      const tok = (await tokRes.json()) as { access_token?: string };
      if (!tok.access_token) return { ok: false, status: 'failed', detail: 'GCP: no access_token returned' };
      const probe = await f(CRM_PROBE, { headers: { Authorization: `Bearer ${tok.access_token}` } });
      if (probe.status === 401 || probe.status === 403) return { ok: false, status: 'failed', detail: 'GCP: token has no Resource Manager access (401/403) — grant the SA a viewer role' };
      if (!probe.ok) return { ok: false, status: 'failed', detail: `GCP Resource Manager probe HTTP ${probe.status}` };
      return { ok: true, status: 'connected', detail: `Google Cloud service account authenticated (${sa.client_email})` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
