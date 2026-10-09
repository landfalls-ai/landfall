// sourceMeta.ts — #1045: a display label + short glyph for a diagnosis data
// source id (the SAME id `agent.query`'s `source` field and an agent-built
// widget's `provenance.source` already carry — libs/signals/src/plugins'
// directory names, e.g. `cloudwatch`, `datadog`).
//
// Deliberately a glyph/monogram, not a real provider logo: no icon/image
// asset pipeline exists anywhere in this app today (every existing "icon" —
// AppRail's glyphs, UserIcon's initials, the Integrations page's
// `provider.name.charAt(0)` — is a Unicode character or a text monogram), and
// bundling real third-party trademarked logos would be new licensing/asset
// weight the rest of the product has deliberately avoided (Principle I).
//
// Pure + exported so it is unit-testable without rendering anything.

export interface SourceMeta {
  id: string;
  label: string;
  glyph: string;
}

/** Known signals sources. Add an entry here when a new plugin ships under
 * libs/signals/src/plugins/ — an id NOT in this map still renders (honest
 * fallback below), so a newly-added source is never invisible, just plainer. */
const KNOWN_SOURCES: Record<string, { label: string; glyph: string }> = {
  cloudwatch: { label: 'AWS CloudWatch', glyph: 'AWS' },
  datadog: { label: 'Datadog', glyph: 'DD' },
  github: { label: 'GitHub', glyph: 'GH' }, // feature 20260818
  sentry: { label: 'Sentry', glyph: 'SEN' }, // feature 20260819-121117
  prometheus: { label: 'Prometheus', glyph: 'PROM' }, // 20260824-otel-collector
  loki: { label: 'Loki', glyph: 'LOKI' }, // 20260821-160438-loki
  grafana: { label: 'Grafana', glyph: 'GRAF' }, // 20260822-124217-grafana
  'azure-monitor': { label: 'Azure Monitor', glyph: 'AZ' }, // epic #275
  'gcp-monitoring': { label: 'Google Cloud Monitoring', glyph: 'GCP' }, // epic #275
  'cortex-xdr': { label: 'Cortex XDR', glyph: 'XDR' }, // 641-cortex-xdr-integration (epic #641)
};

/** `undefined`/empty ⇒ no source is known at all — the caller renders nothing
 * rather than a placeholder. A non-empty id NOT in KNOWN_SOURCES still
 * resolves (the raw id, capitalized, as its own 2-letter glyph) — never
 * fabricated, just unstyled. */
export function sourceMeta(sourceId: string | undefined | null): SourceMeta | null {
  const id = (sourceId ?? '').trim();
  if (!id) return null;
  const known = KNOWN_SOURCES[id];
  if (known) return { id, ...known };
  return { id, label: id, glyph: id.slice(0, 2).toUpperCase() };
}
