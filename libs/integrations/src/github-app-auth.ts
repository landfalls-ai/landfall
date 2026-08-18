// github-app-auth.ts — feature 20260818 (GitHub source-control integration).
//
// THE platform-level GitHub App credential: one App ID + private key
// (AppConfigService.githubApp), shared across every tenant's installation —
// deliberately NOT a per-tenant secret the way every other provider in this
// package works (specs/20260818-github-repo-integration/research.md D2). A
// GitHub App authenticates structurally differently: the App itself signs a
// JWT and exchanges it for a short-lived (~1h) access token scoped to one
// `installationId`. This component owns that exchange and its cache; neither
// the `IntegrationAdapter` (github-adapter.ts) nor the `SourcePlugin`
// (@landfall/signals's github.plugin.ts) hold credential material of their
// own — both receive this injected and call it by `installationId`.
//
// JWT SIGNING IS HAND-ROLLED (`node:crypto`'s RS256, not `@octokit/auth-app`):
// the `@octokit/*` family ships pure ESM, which this monorepo's ts-jest
// toolchain cannot transform out of the box (confirmed during implementation
// — every `@octokit/*` package failed with `SyntaxError: Cannot use import
// statement outside a module` under the existing jest config, and every
// other provider adapter in this codebase already reaches its API over plain
// `fetch` rather than a heavyweight SDK). A GitHub App JWT is an ordinary
// RS256-signed JWT with three claims (`iat`/`exp`/`iss`) — implementing that
// directly is less code and less risk than making the build toolchain
// support ESM interop for one dependency family.
//
// No installation token is ever persisted to `ConfigStore` or
// `SecretsBackend` — it is minted on demand and held only in process memory,
// evicted on disconnect/uninstall (data-model.md §1) and naturally stale
// otherwise (a process restart drops the whole cache, same as
// `TenantCredentialResolver`'s credential cache).

import { createSign } from 'node:crypto';
import type { AppConfigService } from '@landfall/config';

interface CachedToken {
  token: string;
  expiresAtMs: number;
}

/** Base64url — JWTs use this alphabet, not the padded standard base64. */
function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Signs the RS256 JWT a GitHub App presents to mint an installation token.
 * GitHub caps `exp` at 10 minutes from `iat`; this uses a conservative 9,
 * with `iat` backdated 60s to tolerate clock skew between this process and
 * GitHub's, exactly as GitHub's own docs recommend.
 */
export function signAppJwt(appId: string, privateKeyPem: string, nowMs: number): string {
  const nowSec = Math.floor(nowMs / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = { iat: nowSec - 60, exp: nowSec + 9 * 60, iss: appId };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKeyPem);
  return `${signingInput}.${base64url(signature)}`;
}

/**
 * Minted a little before GitHub's own expiry so a call already in flight
 * never races a token that just went stale. Mirrors the margin
 * `TenantCredentialResolver` documents for its own cache (feature 046).
 */
export const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

/** The GitHub REST response shape this file reads from the token-exchange call. */
interface InstallationAccessTokenResponse {
  token: string;
  expires_at: string;
}

/** Injectable so tests never sign a real JWT or reach GitHub — default is the
 * real `fetch` against the real GitHub API. */
export type GithubFetch = typeof fetch;

/**
 * Mints and caches GitHub App installation access tokens. In-process only —
 * see `TenantCredentialResolver`'s own comment on why that is FR-010-shaped
 * safe: what is cached is a short-lived derived token, not the App's own
 * long-lived private key, so an instance restart or cache eviction is never a
 * correctness problem, only an extra token-mint round-trip.
 *
 * Deliberately undecorated (no `@Injectable()`) — this package stays
 * framework-agnostic, matching `AwsIntegrationAdapter`'s own plain-class
 * shape in this same file's neighborhood. `apps/core-api/src/integrations/
 * integrations.module.ts` wires this into Nest's DI with an explicit
 * `useFactory` provider rather than relying on decorator metadata reflection.
 */
export class GithubAppAuth {
  private readonly cache = new Map<string, CachedToken>();

  constructor(
    private readonly config: AppConfigService,
    private readonly now: () => number = Date.now,
    private readonly fetchImpl: GithubFetch = globalThis.fetch,
  ) {}

  /**
   * True only when the platform App is fully configured (App ID, private
   * key, AND webhook secret all present — `AppConfigService.githubApp`'s own
   * fail-closed definition). Callers MUST refuse rather than silently no-op
   * when this is false; `IntegrationsService`/`GithubModule` are expected to
   * check it before registering the adapter/plugin/webhook route at all.
   */
  get enabled(): boolean {
    return this.config.githubApp.enabled;
  }

  /**
   * An installation access token for `installationId` — minted fresh via the
   * App's JWT → installation-token exchange, or served from the in-memory
   * cache when still valid. Throws if the platform App is not configured, or
   * if GitHub refuses the exchange (revoked/uninstalled/never existed);
   * callers must not catch either into a silent "no credential" state.
   */
  async installationToken(installationId: string): Promise<string> {
    if (!this.enabled) {
      throw new Error(
        'GitHub App is not configured (GITHUB_APP_ID/GITHUB_APP_PRIVATE_KEY/GITHUB_APP_WEBHOOK_SECRET)',
      );
    }
    const hit = this.cache.get(installationId);
    if (hit && hit.expiresAtMs > this.now()) return hit.token;

    const app = this.config.githubApp;
    const jwt = signAppJwt(app.appId, app.privateKey, this.now());
    const r = await this.fetchImpl(
      `https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    );
    if (!r.ok) {
      throw new Error(`GitHub installation-token exchange failed: HTTP ${r.status}`);
    }
    const body = (await r.json()) as InstallationAccessTokenResponse;
    const expiresAtMs = new Date(body.expires_at).getTime() - EXPIRY_MARGIN_MS;
    this.cache.set(installationId, { token: body.token, expiresAtMs });
    return body.token;
  }

  /**
   * The GitHub account (org or user) an installation belongs to — used ONLY by
   * the install-callback flow (`GithubInstallationController`, T013) to learn
   * `orgLogin` for a freshly-created `installationId` before anything is
   * persisted. Authenticated with the App's own JWT (`GET
   * /app/installations/{id}` is an App-level endpoint, not an
   * installation-scoped one) rather than an installation token — there is no
   * installation token yet to reuse at this point in the flow, and minting
   * one just to immediately discard it would be wasted work.
   */
  async installationAccount(installationId: string): Promise<{ login: string }> {
    if (!this.enabled) {
      throw new Error(
        'GitHub App is not configured (GITHUB_APP_ID/GITHUB_APP_PRIVATE_KEY/GITHUB_APP_WEBHOOK_SECRET)',
      );
    }
    const app = this.config.githubApp;
    const jwt = signAppJwt(app.appId, app.privateKey, this.now());
    const r = await this.fetchImpl(
      `https://api.github.com/app/installations/${encodeURIComponent(installationId)}`,
      {
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    );
    if (!r.ok) {
      throw new Error(`GitHub installation lookup failed: HTTP ${r.status}`);
    }
    const body = (await r.json()) as { account?: { login?: string } };
    const login = body.account?.login;
    if (!login) {
      throw new Error('GitHub installation lookup returned no account login');
    }
    return { login };
  }

  /**
   * Drop a cached token for one installation — called on disconnect/uninstall
   * (research D8's `installation.deleted` handling) so nothing continues
   * serving a token GitHub may have already invalidated. GitHub would reject
   * a stale token itself regardless; this only avoids the wasted round-trip
   * and makes the "access revoked" property observable immediately rather
   * than on next natural expiry.
   */
  evict(installationId: string): void {
    this.cache.delete(installationId);
  }

  /** Test/operational hook: drop everything (a restart does the same). */
  clearCache(): void {
    this.cache.clear();
  }
}
