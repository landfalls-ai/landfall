// github-adapter.ts — GitHub source-control integration (feature 20260818).
//
// Unlike every other adapter in this file's neighborhood, `configSchema`
// collects NO secret: `orgLogin` and `installationId` are both non-secret,
// tenant-identifying values populated by the GitHub App install callback
// (`github-installation.controller.ts` in apps/core-api), never typed into a
// wizard form. The actual credential — the App's private key — is a single
// platform-level value (`GithubAppAuth`, injected here) shared across every
// tenant (research D2). `verify()` uses it to mint a short-lived installation
// token and confirm GitHub actually honors it, exactly like every other
// adapter's verify() proves its (differently-shaped) credential works before
// the connection is persisted.
import type { HealthResult, IntegrationAdapter, IntegrationConfigSchema, IntegrationConfigValues, VerifyContext } from './types';
import type { GithubAppAuth } from './github-app-auth';

/**
 * Deliberately undecorated — see `GithubAppAuth`'s own note on why. Nest
 * wires this via an explicit `useFactory` provider in
 * `integrations.module.ts` rather than decorator-metadata reflection.
 */
export class GithubIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'github';
  readonly name = 'GitHub';
  readonly capabilities = ['source-control'] as const;
  // Explicitly typed as IntegrationConfigSchema (unlike most adapters in this
  // file's neighborhood, which get away with inference) because BOTH fields
  // here are 'text' — with no other literal in the array, TS would otherwise
  // infer `type: 'text'` rather than the interface's real
  // `'text'|'secret'|'url'|'select'` union at every call site, including in
  // tests asserting "no secret field" (github-adapter.spec.ts).
  readonly configSchema: IntegrationConfigSchema = {
    fields: [
      {
        key: 'orgLogin',
        label: 'GitHub organization',
        type: 'text' as const,
        required: true,
        help: 'Set automatically by the "Connect to GitHub" install flow, not typed in by hand.',
      },
      {
        key: 'installationId',
        label: 'App installation',
        type: 'text' as const,
        required: true,
        help: 'Set automatically by the "Connect to GitHub" install flow, not typed in by hand.',
      },
    ],
  };
  readonly docsPath = 'integrations/github';

  constructor(private readonly auth: GithubAppAuth) {}

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const installationId = String(config.installationId ?? '').trim();
    if (!installationId) {
      return { ok: false, status: 'failed', detail: 'installationId required' };
    }
    if (!this.auth.enabled) {
      // A deployment-level misconfiguration (no platform App registered at
      // all), not a per-tenant one — refused the same way every other
      // adapter refuses an unusable credential, per VERIFY_BEFORE_SAVE.
      return { ok: false, status: 'failed', detail: 'GitHub App is not configured on this platform' };
    }

    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const token = await this.auth.installationToken(installationId);
      const r = await f('https://api.github.com/installation/repositories?per_page=1', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      if (!r.ok) {
        return { ok: false, status: 'failed', detail: `GitHub installation check HTTP ${r.status}` };
      }
      const body = (await r.json()) as { total_count?: number };
      return {
        ok: true,
        status: 'connected',
        detail: `GitHub App installation verified (${body.total_count ?? 0} repositories granted)`,
      };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
