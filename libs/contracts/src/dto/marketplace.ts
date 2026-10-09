// marketplace.ts — the data source marketplace (20260906-204144-data-source-sdk,
// US5; research.md R8, data-model.md §3, contracts/platform-api.md).
//
// A listing is COMPUTED, never stored: every registered adapter with the
// `telemetry` capability plus `remote-source`, joined with the organization's
// `source_installs` row (if any) and its configured-connection count. The one
// stored fact is the install flag, and its read rule lives here in
// `resolveInstalled()` so core-api, the web and the resolver all agree that an
// organization which never chose has every source installed.
import { z } from 'zod';

/** What a source can answer for. Mirrors the SDK's `SourceKind`. */
export const SourceKindSchema = z.enum(['metrics', 'logs', 'changes', 'chat']);
export type SourceKind = z.infer<typeof SourceKindSchema>;

/** `hosted`: the organization runs the source itself and Landfall connects to
 * it (`remote-source`). `bundled`: the plugin ships inside Landfall. */
export const SourceTransportSchema = z.enum(['hosted', 'bundled']);
export type SourceTransport = z.infer<typeof SourceTransportSchema>;

export const MarketplaceListingSchema = z.object({
  /** The integration id (`datadog`, `remote-source`, …). */
  id: z.string().min(1),
  name: z.string().min(1),
  kinds: z.array(SourceKindSchema),
  transport: SourceTransportSchema,
  /** Path (no leading slash) into the public docs site; absent when no guide exists. */
  docsPath: z.string().optional(),
  installed: z.boolean(),
  /** Configured connections of this source in the organization; an uninstall
   * is refused while this is above zero. */
  connectionCount: z.number().int().nonnegative(),
  /** Set only once an admin has explicitly installed or uninstalled it. */
  changedAt: z.string().optional(),
  changedBy: z.string().optional(),
});
export type MarketplaceListing = z.infer<typeof MarketplaceListingSchema>;

export const MarketplaceListingsResponseSchema = z.object({
  listings: z.array(MarketplaceListingSchema),
});
export type MarketplaceListingsResponse = z.infer<typeof MarketplaceListingsResponseSchema>;

/** Body of `POST /o/:slug/marketplace/:id/install` and `.../uninstall` on success. */
export const InstallResultSchema = z.object({ installed: z.boolean() });
export type InstallResult = z.infer<typeof InstallResultSchema>;

/** The 409 body of an uninstall refused because connections still exist. */
export const UninstallRefusedSchema = z.object({
  reason: z.literal('has-connections'),
  connectionCount: z.number().int().positive(),
});
export type UninstallRefused = z.infer<typeof UninstallRefusedSchema>;

/**
 * The install-state read rule: absence of a `source_installs` row means
 * installed (the 0055 convention: never configured resolves to the default,
 * and the default is on). Every reader goes through this so that no caller
 * ever treats a missing row as "off".
 */
export function resolveInstalled(row: { installed: boolean } | null | undefined): boolean {
  return row ? row.installed : true;
}

/** Audit actions recorded on every install-state write, metadata `{ sourceId, before, after }`. */
export const MARKETPLACE_INSTALLED = 'marketplace.source.installed';
export const MARKETPLACE_UNINSTALLED = 'marketplace.source.uninstalled';
