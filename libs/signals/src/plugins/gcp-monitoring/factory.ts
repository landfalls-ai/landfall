// gcp-monitoring/factory.ts — the GCP Cloud Monitoring source factory (story #279, epic #275).
//
// `sourceId` is `'gcp-monitoring'`, distinct from `integrationId`/`proxyKey` (`'gcp'`) — see
// azure-monitor/factory.ts's identical header note (research.md R0/S1).
//
// senior design review M2 (2026-09-11): this factory mints its OWN token, independently of
// `GcpIntegrationAdapter.verify()`'s — `verify()`'s `cloud-platform.read-only` scope does
// NOT authorize Cloud Monitoring reads (Google's per-method authorization tables accept only
// `cloud-platform`, `monitoring`, or `monitoring.read` for `timeSeries.list`/
// `metricDescriptors.list`). This factory requests `monitoring.read logging.read` instead —
// see `libs/integrations/src/gcp-adapter.ts`'s `SCOPE` constant for the cross-reference
// (research.md S6): the two scopes are DELIBERATELY different, not a bug.
import { createSign } from 'node:crypto';
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, parseStoredConfig, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { GcpMonitoringPlugin, type GcpMonitoringPluginConfig } from './gcp-monitoring.plugin';

const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
// senior design review M2 (fixed): NOT `cloud-platform.read-only` (libs/integrations'
// GcpIntegrationAdapter.SCOPE) — that scope does not authorize Cloud Monitoring reads.
const SCOPE = 'https://www.googleapis.com/auth/monitoring.read https://www.googleapis.com/auth/logging.read';

interface ServiceAccountKey {
  client_email?: string;
  private_key?: string;
  token_uri?: string;
  project_id?: string;
}

export const gcpMonitoringCredentialSchema = z
  .object({
    serviceAccountJson: z
      .string({ message: 'gcp connection has no serviceAccountJson' })
      .trim()
      .min(1, 'gcp connection has no serviceAccountJson'),
    monitoringBase: z.string().optional(),
    loggingBase: z.string().optional(),
  })
  .passthrough();

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Mirrors `GcpIntegrationAdapter`'s `signAssertion()` exactly, except for `SCOPE` (M2). */
function signAssertion(sa: ServiceAccountKey, aud: string, nowSec: number): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud, iat: nowSec, exp: nowSec + 3600 }));
  const signingInput = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  const sig = b64url(signer.sign(sa.private_key as string));
  return `${signingInput}.${sig}`;
}

export class GcpMonitoringSourceFactory implements SourcePluginFactory<GcpMonitoringPluginConfig> {
  readonly sourceId = 'gcp-monitoring';
  readonly integrationId = 'gcp';
  readonly proxyKey = 'gcp';
  readonly credentialSchema = gcpMonitoringCredentialSchema;

  create(pluginConfig: GcpMonitoringPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new GcpMonitoringPlugin(pluginConfig, deps.fetchImpl) : new GcpMonitoringPlugin(pluginConfig);
  }

  async buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): Promise<SourcePlugin> {
    const parsed = parseStoredConfig(gcpMonitoringCredentialSchema, config, secrets);
    let sa: ServiceAccountKey;
    try {
      sa = JSON.parse(parsed.serviceAccountJson) as ServiceAccountKey;
    } catch {
      throw new SourceConfigError('invalid-config', 'gcp: serviceAccountJson is not valid JSON');
    }
    if (!sa.client_email || !sa.private_key) {
      throw new SourceConfigError('invalid-config', 'gcp: service account key missing client_email or private_key');
    }
    if (!sa.project_id) {
      throw new SourceConfigError('invalid-config', 'gcp: service account key missing project_id');
    }
    const tokenUri = sa.token_uri || DEFAULT_TOKEN_URI;
    const f = deps.fetchImpl ?? fetch;
    const nowSec = Math.floor((deps.now?.() ?? Date.now()) / 1000);
    const assertion = signAssertion(sa, tokenUri, nowSec);
    const body = new URLSearchParams({ grant_type: JWT_BEARER, assertion });
    let res: Response;
    try {
      res = await f(tokenUri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    } catch (e) {
      throw new SourceConfigError('invalid-config', `gcp token exchange failed: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error_description?: string; error?: string };
      throw new SourceConfigError('invalid-config', `gcp token exchange HTTP ${res.status}: ${err.error_description ?? err.error ?? 'rejected'}`);
    }
    const tok = (await res.json()) as { access_token?: string };
    if (!tok.access_token) throw new SourceConfigError('invalid-config', 'gcp: no access_token returned');
    return this.create(
      {
        accessToken: tok.access_token,
        projectId: sa.project_id,
        ...(parsed.monitoringBase ? { monitoringBase: parsed.monitoringBase } : {}),
        ...(parsed.loggingBase ? { loggingBase: parsed.loggingBase } : {}),
      },
      deps,
    );
  }
}
