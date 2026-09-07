// github/factory.ts — the GitHub source factory (pluggable-core US4, R16). `buildFrom` is
// the `source === 'github'` arm moved from core-api's `tenant-credential-resolver.ts`
// (feature 20260818). Its "credential" is the connection's installationId resolved
// against the platform-level GitHub App (research D2), which arrives through
// `FactoryDeps.githubAppAuth`; the plugin only ever receives the ability to mint a
// token, never credential material. `contextHint` is the service→repository mapping
// hint that used to live in `TenantPluginRegistry.contextHintFor` (20260818-202035 T035).
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, SourceConfigError, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { GithubPlugin, type GithubPluginConfig } from './github.plugin';

export const githubCredentialSchema = z
  .object({
    installationId: z
      .string({ message: 'github connection has no installationId' })
      .trim()
      .min(1, 'github connection has no installationId'),
    orgLogin: z.string().optional(),
    repoMappings: z.array(z.object({ service: z.string(), owner: z.string(), repo: z.string() })).optional(),
  })
  .passthrough();

export class GithubSourceFactory implements SourcePluginFactory<GithubPluginConfig> {
  readonly sourceId = 'github';
  readonly integrationId = 'github';
  readonly proxyKey = 'github';
  readonly credentialSchema = githubCredentialSchema;

  create(pluginConfig: GithubPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new GithubPlugin(pluginConfig, deps.fetchImpl) : new GithubPlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(githubCredentialSchema, config, secrets);
    const auth = deps.githubAppAuth;
    if (!auth) {
      // The platform App itself isn't wired into this host — never crash the caller for
      // a deployment-level gap; refuse the same way an unconfigured connection refuses.
      throw new SourceConfigError('invalid-config', 'platform GitHub App auth is not available');
    }
    const installationId = parsed.installationId;
    return this.create({ getInstallationToken: () => auth.installationToken(installationId) }, deps);
  }

  contextHint(config: Record<string, unknown>): string | undefined {
    const mappings = (config as { repoMappings?: Array<{ service: string; owner: string; repo: string }> }).repoMappings;
    if (!Array.isArray(mappings) || !mappings.length) return undefined;
    const pairs = mappings.map((m) => `${m.service} → ${m.owner}/${m.repo}`).join(', ');
    return `Known service→repository mappings for this organization's connected GitHub: ${pairs}.`;
  }
}
