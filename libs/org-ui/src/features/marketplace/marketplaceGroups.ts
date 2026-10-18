// marketplaceGroups.ts — the names of the kinds of signal a source answers for
// (metrics / logs / changes / chat). The Marketplace tab that grouped listings
// by kind is gone (specs/20261018-ui-overhaul, T057: each vendor appears once,
// in the catalog); the kinds survive as small text under "Use in investigations".
import type { MarketplaceListing } from '../../api';

export type SourceKind = MarketplaceListing['kinds'][number];

export const KIND_LABELS: Record<SourceKind, string> = {
  metrics: 'Metrics',
  logs: 'Logs',
  changes: 'Changes',
  chat: 'Chat',
};

export function kindLabel(kind: SourceKind): string {
  return KIND_LABELS[kind] ?? kind;
}
