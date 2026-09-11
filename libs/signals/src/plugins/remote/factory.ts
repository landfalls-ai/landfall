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

/**
 * specs/107-url-read-time-revalidation (M7 scoping note): `deps.fetchImpl`
 * (core-api's `guardedFetch`) only guards the `http` transport — `createSourceClient`
 * hands it to `HttpSourceClient`, which is the only client that is fetch-shaped.
 * The `grpc` transport (`GrpcSourceClient`, `@grpc/grpc-js`) has NO fetch call
 * anywhere: it is a native gRPC channel (its own TLS/credentials handling), so a
 * fetch-based guard cannot apply to it directly and passing `fetchImpl` through
 * is a harmless no-op for it. Guarding gRPC's address needs a DIFFERENT
 * mechanism (validating the target address before opening the channel, the
 * same shape #334's AWS guard uses via a custom `channelCredentials`/resolver)
 * — deliberately OUT OF SCOPE for this story, tracked as a follow-up rather
 * than left silently unguarded without a record: a gRPC remote-source
 * connection today gets the write-time `checkUrlFields` guard (#332, since its
 * schema's `baseUrl` field is `type: 'url'` regardless of transport) but NOT
 * this story's read-time re-validation.
 */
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
      // specs/107-url-read-time-revalidation (senior design review M7,
      // SECURITY-CRITICAL): this was previously dropped on the floor here —
      // `RemoteSourcePlugin`'s constructor and `HttpSourceClient` both already
      // accept `fetchImpl` (used correctly by this factory's own `create()`
      // callers in tests), but the PRODUCTION path through `buildFrom` never
      // forwarded it, so every real read against an admin-supplied,
      // marketplace-installed `baseUrl` fell back to raw, unguarded global
      // `fetch` — the highest-risk unguarded path in this story. `deps.fetchImpl`
      // is core-api's `guardedFetch`, tuned for this source (`'allow-private'`
      // tier — the same E1 policy #332 applies at configure-time — plus a
      // generous byte cap so it never becomes stricter than
      // `HttpSourceClient`'s own `REMOTE_SOURCE_MAX_RESPONSE_BYTES` cap).
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });
  }
}
