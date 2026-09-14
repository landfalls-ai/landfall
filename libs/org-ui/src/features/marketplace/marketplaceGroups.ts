// marketplaceGroups.ts — groups marketplace listings by the kind of signal
// they answer for (metrics / logs / changes / chat). Pure and derived from the
// listing the API already returned; a listing with several kinds appears once
// per kind, a kind with no listing is omitted, and the group order is fixed so
// it never depends on the response order.
import type { MarketplaceListing } from '../../api';

export type SourceKind = MarketplaceListing['kinds'][number];

export interface MarketplaceGroup {
  kind: SourceKind;
  label: string;
  listings: MarketplaceListing[];
}

export const KIND_LABELS: Record<SourceKind, string> = {
  metrics: 'Metrics',
  logs: 'Logs',
  changes: 'Changes',
  chat: 'Chat',
};

const KIND_ORDER: SourceKind[] = ['metrics', 'logs', 'changes', 'chat'];

export function kindLabel(kind: SourceKind): string {
  return KIND_LABELS[kind] ?? kind;
}

export function groupListings(listings: MarketplaceListing[]): MarketplaceGroup[] {
  const buckets = new Map<SourceKind, MarketplaceListing[]>();
  for (const listing of listings) {
    for (const kind of new Set(listing.kinds)) {
      const bucket = buckets.get(kind) ?? [];
      bucket.push(listing);
      buckets.set(kind, bucket);
    }
  }
  return KIND_ORDER.filter((kind) => buckets.has(kind)).map((kind) => ({
    kind,
    label: kindLabel(kind),
    listings: buckets.get(kind)!,
  }));
}
