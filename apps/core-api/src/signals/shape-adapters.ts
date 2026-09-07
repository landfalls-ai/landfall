// shape-adapters.ts, 20260906-204144-data-source-sdk (research R2/R3, T045-T047): the one
// place core-api turns "which source answered" into "how that source shapes its own raw".
// The dashboard engine's host, the timeline watcher and live metrics all resolve the
// organization's plugin for the source through `SignalsService.pluginFor` and call its
// capability adapter (`metrics.toSeries` / `logs.toEntries`). Every adapter is best
// effort by contract: an unknown source, a plugin without the capability, an adapter
// that answers nothing, or one that throws all mean "use the raw path".

import { isLogsSource, isMetricsSource, type LogEntry, type RawSeries, type TenantContext } from '@landfall/signals';
import type { SignalsService } from './signals.service';

/** The shape adapters one source offers; either may be absent. */
export interface ShapeAdapters {
  toSeries?: (raw: unknown) => RawSeries[] | undefined;
  toEntries?: (raw: unknown) => LogEntry[] | undefined;
}

/** The source's adapters, resolved for this organization; `{}` when it has none or is unknown. */
export async function shapeAdaptersFor(signals: SignalsService, ctx: TenantContext, source: string): Promise<ShapeAdapters> {
  let resolved: Awaited<ReturnType<SignalsService['pluginFor']>>;
  try {
    resolved = await signals.pluginFor(ctx, source);
  } catch {
    return {};
  }
  if (!('plugin' in resolved)) return {};
  const plugin = resolved.plugin;
  const adapters: ShapeAdapters = {};
  if (isMetricsSource(plugin) && typeof plugin.metrics.toSeries === 'function') {
    adapters.toSeries = (raw) => plugin.metrics.toSeries?.(raw);
  }
  if (isLogsSource(plugin) && typeof plugin.logs.toEntries === 'function') {
    adapters.toEntries = (raw) => plugin.logs.toEntries?.(raw);
  }
  return adapters;
}

/** `toSeries` over a raw payload; `undefined` on no adapter, an empty answer, or a throw. */
export function seriesOf(adapters: ShapeAdapters | undefined, raw: unknown): RawSeries[] | undefined {
  try {
    const series = adapters?.toSeries?.(raw);
    return series?.length ? series : undefined;
  } catch {
    return undefined;
  }
}

/** `toEntries` over a raw payload; `undefined` on no adapter, an empty answer, or a throw. */
export function entriesOf(adapters: ShapeAdapters | undefined, raw: unknown): LogEntry[] | undefined {
  try {
    const entries = adapters?.toEntries?.(raw);
    return entries?.length ? entries : undefined;
  } catch {
    return undefined;
  }
}

/** Both views at once, the shape the dashboard host's `shape` dep expects; `undefined` when neither answered. */
export function shapeRaw(adapters: ShapeAdapters | undefined, raw: unknown): { series?: RawSeries[]; entries?: LogEntry[] } | undefined {
  const series = seriesOf(adapters, raw);
  const entries = series ? undefined : entriesOf(adapters, raw);
  if (!series && !entries) return undefined;
  return { ...(series ? { series } : {}), ...(entries ? { entries } : {}) };
}
