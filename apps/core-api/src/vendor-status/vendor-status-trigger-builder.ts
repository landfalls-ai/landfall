// vendor-status-trigger-builder.ts — specs/20260825-vendor-status-watch.
//
// The ONE place a `vendor_advisories` row + a matched `architecture_element_id` become the
// `NormalizedTrigger` `TriggersService.ingestVendorStatus` (M2) consumes — shared by
// `VendorStatusPollJob` (auto-incident) and `VendorStatusService.declare` (a human's "Declare
// incident" action, T033/FR-012), so the two paths cannot disagree about the externalRef/
// deliveryId shape (M3) or the entity/severity hints `resolve.ts`'s vendor-status branch reads.
import type { VendorAdvisory } from '@landfall/persistence';
import type { VendorStatusProvider } from '@landfall/contracts';
import type { VendorAdvisoryRow } from '@landfall/signals';
import type { NormalizedTrigger } from '../triggers/triggers.types';

export function toAdvisoryRow(advisory: VendorAdvisory): VendorAdvisoryRow {
  return {
    provider: advisory.provider as VendorStatusProvider,
    providerAdvisoryId: advisory.providerAdvisoryId,
    title: advisory.title,
    impact: advisory.impact,
    providerStatus: advisory.providerStatus ?? '',
    affectedComponents: (advisory.affectedComponents as unknown as Array<{ id: string; name: string; status: string }>) ?? [],
    url: advisory.url,
    publishedAt: advisory.publishedAt.toISOString(),
    providerUpdatedAt: advisory.providerUpdatedAt.toISOString(),
    resolvedAt: advisory.resolvedAt ? advisory.resolvedAt.toISOString() : null,
  };
}

/**
 * Build the `NormalizedTrigger` for one (advisory, matched element) pair.
 *
 * M3: `externalRef.deliveryId` folds in the advisory's own `providerUpdatedAt` — an unchanged
 * re-poll (or a repeated "Declare incident" click on the same still-open advisory) hashes
 * identically, so `decideForExternalRef`'s replay check is a true no-op; a genuine vendor update
 * is a new delivery, correctly recorded as a repeat/recovery rather than silently swallowed.
 *
 * FR-013 requires the incident to NAME THE AFFECTED DEPENDENCY, not merely repeat the vendor's
 * own advisory title verbatim — `elementTitle` (the matched `architecture_elements.title`) is
 * what makes "External dependency disruption: Cloudflare CDN" (the org's own name for the thing
 * that broke) distinguishable from "External dependency disruption: Elevated error rates in the
 * CDN" (the vendor's own advisory headline, which says nothing about which of the org's
 * dependencies is affected). Both appear in the title; the advisory's own headline stays in
 * `rawSummary` and the `url` on `externalRef`.
 */
export function buildNormalizedTrigger(
  advisory: VendorAdvisory,
  architectureElementId: string,
  elementTitle: string,
  kind: 'trigger' | 'recovery',
): NormalizedTrigger {
  const id = `${advisory.provider}:${advisory.providerAdvisoryId}`;
  const deliveryId = `${id}:${advisory.providerUpdatedAt.toISOString()}`;
  return {
    source: 'vendor-status',
    // FR-013: names the dependency and states the cause is external.
    title: `External dependency disruption: ${elementTitle} (${advisory.provider}: ${advisory.title})`,
    occurredAt: advisory.providerUpdatedAt.toISOString(),
    entityHints: [architectureElementId],
    severityHints: { priority: advisory.impact },
    rawSummary: `${advisory.provider}: ${advisory.title}`,
    rawPayload: {},
    externalRef: { system: 'vendor-status', id, deliveryId, url: advisory.url },
    deliveryIdSource: 'provider',
    kind,
  };
}
