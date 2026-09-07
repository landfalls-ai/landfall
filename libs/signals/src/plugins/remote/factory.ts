// remote/factory.ts — the remote source factory (20260906-204144-data-source-sdk, research
// R6, rebased onto pluggable-core US4's SourcePluginFactory port). `buildFrom` is the
// `source === 'remote'` arm that used to live in core-api's `tenant-credential-resolver.ts`:
// the stored connection's facts are the URL, the transport, the credential and the
// capabilities document captured when the wizard's health check last ran. No captured
// capabilities means the catalog cannot be answered, so the connection is refused here
// rather than probed — resolution must never reach the network for a listing.
//
// The plaintext-endpoint gate (`insecure`) used to read `AppConfigService.nodeEnv` directly
// in the resolver; it now arrives as `deps.remoteInsecureAllowed`, the same shape as buzz's
// `deps.relayUrl` dev override.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { RemoteSourcePlugin, type RemotePluginConfig } from './remote.plugin';
import { CapabilitiesResponseSchema } from '../../protocol/schema';

export const remoteCredentialSchema = z
  .object({
    baseUrl: z.string(),
    transport: z.string(),
    bearerToken: z.string().optional(),
    clientCert: z.string().optional(),
    clientKey: z.string().optional(),
    sourceName: z.string().optional(),
    capabilities: z.unknown(),
  })
  .passthrough();

export class RemoteSourceFactory implements SourcePluginFactory<RemotePluginConfig> {
  readonly sourceId = 'remote';
  readonly integrationId = 'remote-source';
  readonly proxyKey = 'remote';
  readonly credentialSchema = remoteCredentialSchema;

  create(pluginConfig: RemotePluginConfig): SourcePlugin {
    return new RemoteSourcePlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const merged = { ...config, ...secrets };
    const baseUrl = typeof merged.baseUrl === 'string' ? merged.baseUrl.trim().replace(/\/+$/, '') : '';
    const transport = typeof merged.transport === 'string' ? merged.transport.trim().toLowerCase() : '';
    if (!baseUrl || (transport !== 'http' && transport !== 'grpc')) {
      throw new SourceConfigError('invalid-config', 'remote connection is unusable: baseUrl/transport missing or invalid');
    }
    const bearerToken = typeof merged.bearerToken === 'string' ? merged.bearerToken.trim() : '';
    const clientCert = typeof merged.clientCert === 'string' ? merged.clientCert.trim() : '';
    const clientKey = typeof merged.clientKey === 'string' ? merged.clientKey.trim() : '';
    const sourceName = typeof merged.sourceName === 'string' && merged.sourceName.trim() ? merged.sourceName.trim() : 'remote';
    const stored = merged.capabilities;
    if (typeof stored !== 'object' || stored === null) {
      throw new SourceConfigError('invalid-config', 'remote connection has no captured capabilities; run a health check');
    }
    const capabilities = CapabilitiesResponseSchema.safeParse({ source: sourceName, ...(stored as Record<string, unknown>) });
    if (!capabilities.success) {
      throw new SourceConfigError(
        'invalid-config',
        `remote connection's captured capabilities are unusable: ${capabilities.error.issues[0]?.message ?? 'invalid'}`,
      );
    }
    return this.create({
      baseUrl,
      transport: transport as 'http' | 'grpc',
      ...(bearerToken ? { bearerToken } : {}),
      ...(clientCert ? { clientCert } : {}),
      ...(clientKey ? { clientKey } : {}),
      capabilities: capabilities.data,
      // A plaintext endpoint is only acceptable outside production, the same gate the
      // integrations wizard applied when this connection was last verified.
      insecure: deps.remoteInsecureAllowed ?? false,
    });
  }
}
