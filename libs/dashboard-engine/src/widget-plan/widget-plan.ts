// widget-plan.ts — raw-shape-driven widget planning (feature 013). The widget
// TYPE is chosen from a fixed POOL, but the data is derived from the ACTUAL raw
// provider payload — we do NOT assume a specific structure. Given a raw response
// (CloudWatch metric series, log events, ListMetrics list, CloudTrail events, a
// scalar, or something unknown), classify its shape, suggest a widget type, and
// extract the contract data for that type from whatever came back. Pure +
// jest-testable; the RAW is never normalized before the agent sees it — this only
// shapes it for RENDERING at the last step.

import { WIDGET_TYPES, type WidgetType } from '../contracts/widget-contracts';
import { TONES, WIDGET_LIMITS } from '@landfall/widget-catalog';
import { epochToIso, type LogEntry, type RawSeries } from '@landfall/signals';

/**
 * 20260906-204144-data-source-sdk (research R2/R3): the OPTIONAL shaped views a source's
 * own adapter (`toSeries`/`toEntries`) produced over the raw payload. When present they
 * win; when absent the planner only knows the structural shapes below (a bare number, a
 * numeric array, a numeric `series[]`, an `events[]` list). The per-vendor branches that
 * used to live here now sit in each plugin.
 */
export interface ShapedRaw {
  series?: RawSeries[];
  entries?: LogEntry[];
}

export type RawShape = 'metric-series' | 'scalar' | 'log-events' | 'trail-events' | 'metric-list' | 'unknown';

/** The pool of widget types the planner may choose from. */
export const WIDGET_POOL: readonly WidgetType[] = WIDGET_TYPES;

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
/**
 * Detect the shape of a raw provider payload by structure — no fixed assumption. This is
 * the RAW FALLBACK classifier (20260906-204144-data-source-sdk): a consumer that has a
 * source's shaped view (`ShapedRaw`) decides the shape from that first and only asks here
 * when the adapter answered nothing.
 */
export function classifyRaw(raw: unknown): RawShape {
  if (typeof raw === 'number') return 'scalar';
  if (Array.isArray(raw) && raw.every((v) => typeof v === 'number')) return 'metric-series';
  if (!isObj(raw)) return 'unknown';
  const r = raw;
  if (arr(r.MetricDataResults).length || arr(r.Datapoints).length || (Array.isArray(r.series) && (r.series as unknown[]).every((v) => typeof v === 'number'))) return 'metric-series'; // vendor-fallback: CloudWatch's metric envelopes are still RECOGNIZED as a metric shape when no adapter shaped them; nothing is parsed here.
  if (arr(r.events).some((e) => isObj(e) && ('message' in e || 'timestamp' in e))) return 'log-events';
  if (arr(r.Events).some((e) => isObj(e) && ('EventName' in e || 'CloudTrailEvent' in e))) return 'trail-events';
  if (arr(r.Metrics).length || arr(r.logGroups).length) return 'metric-list';
  // epic #275 (research.md R4): fallback only — AzureMonitorPlugin/GcpMonitoringPlugin's own
  // toSeries/toEntries adapters are the primary shape-detection mechanism (kinds.ts); these
  // two pairs of branches only matter for a caller that bypasses the capability object.
  if (arr(r.value).some((v) => isObj(v) && Array.isArray(v.timeseries))) return 'metric-series'; // Azure Monitor
  if (arr(r.tables).some((t) => isObj(t) && Array.isArray(t.columns) && Array.isArray(t.rows))) return 'log-events'; // Log Analytics
  if (arr(r.timeSeries).length) return 'metric-series'; // GCP Cloud Monitoring
  if (arr(r.entries).some((e) => isObj(e) && ('textPayload' in e || 'jsonPayload' in e || 'severity' in e))) return 'log-events'; // GCP Cloud Logging
  return 'unknown';
}


/**
 * CloudTrail nests the interesting half of an event in `CloudTrailEvent`, a JSON STRING.
 * Parsed defensively: a malformed blob yields nothing rather than throwing, and the
 * caller then simply omits the fields it would have carried.
 */
function parseMaybeJson(v: unknown): Record<string, unknown> | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  try {
    const parsed: unknown = JSON.parse(v);
    return isObj(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A provider's identity type mapped to the widget's actor vocabulary, which is NAMED but
 * OPEN: an unfamiliar value passes through as a lower-case token rather than collapsing
 * to `unknown`. CloudTrail alone distinguishes eleven of these, and a closed mapping
 * would silently throw most of that away.
 */
function actorKindFrom(v: unknown): string {
  if (typeof v !== 'string' || !v) return 'unknown';
  const known: Record<string, string> = {
    Root: 'account',
    IAMUser: 'user',
    AssumedRole: 'role',
    FederatedUser: 'federated',
    AWSAccount: 'account',
    AWSService: 'service',
    IdentityCenterUser: 'user',
    SAMLUser: 'federated',
    WebIdentityUser: 'federated',
    Directory: 'federated',
  };
  if (known[v]) return known[v];
  const token = v.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return /^[a-z][a-z0-9_]*$/.test(token) ? token.slice(0, 40) : 'unknown';
}

/**
 * An authorisation failure, which the contract distinguishes from an ordinary one
 * because during an incident "was this refused" is a different question from "did this
 * break". Matched on the provider's own code rather than a message.
 */
function deniedCode(code: string): boolean {
  return /^(AccessDenied|UnauthorizedAccess|UnauthorizedOperation|Client\.UnauthorizedOperation|AuthFailure|Forbidden)/i.test(code);
}

/** A CloudTrail `Resources[].ResourceType` ("AWS::S3::Bucket") as an entity kind. */
function entityKindFromResourceType(v: string): string | undefined {
  const tail = v.split('::').pop();
  if (!tail) return undefined;
  const token = tail.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return /^[a-z][a-z0-9_]*$/.test(token) ? token.slice(0, 40) : undefined;
}

/** Suggest a widget type from the pool for a detected shape. */
export function suggestWidgetType(shape: RawShape): WidgetType {
  switch (shape) {
    case 'metric-series': return 'chart';
    case 'scalar': return 'stat';
    case 'log-events': return 'logView';
    // 20260921-140000: a control-plane trail is an `events` card, not a `timeline`.
    // A DELIBERATE behaviour change — `timeline` kept only the time and the operation
    // name and dropped the principal, the target, the outcome and the source address,
    // all of which were already on the wire. `widget-plan.spec.ts` pins the new routing.
    case 'trail-events': return 'events';
    case 'metric-list': return 'table';
    default: return 'table';
  }
}

/**
 * Pull a numeric series out of a metric-shaped raw (for chart/stat): the first series of
 * {@link extractSeriesSet}, so the source's shaped view (when given) wins and the raw path
 * knows only the structural shapes.
 */
export function extractSeries(raw: unknown, shaped?: RawSeries[]): number[] {
  const set = extractSeriesSet(raw, shaped);
  return set.length ? set[0].points.map((p) => p.v) : [];
}

/**
 * Extract the render-ready data for `type` from the RAW payload, using the raw's
 * actual shape. Never assumes a structure: logs → their messages, trail → events,
 * lists → rows of whatever fields exist, metrics → the numeric series. A source's
 * shaped view (`shaped`, 20260906-204144-data-source-sdk) is used first when given.
 */
export function extractForWidget(raw: unknown, type: WidgetType, shaped?: ShapedRaw): Record<string, unknown> {
  switch (type) {
    case 'stat': {
      const s = extractSeries(raw, shaped?.series);
      return { value: s.length ? s[s.length - 1] : 0 };
    }
    case 'chart': {
      const set = extractSeriesSet(raw, shaped?.series);
      if (!set.length) return { series: [{ label: 'series', points: [] }] };
      return { series: set.map((s) => ({ label: s.label, ...(s.unit ? { unit: s.unit } : {}), points: s.points })) };
    }
    case 'logView': {
      const entries = extractEntries(raw, shaped?.entries);
      return { lines: entries.map((e) => ({ ...(e.t ? { t: e.t } : {}), message: e.line })) };
    }
    case 'timeline': {
      const trail = isObj(raw) ? arr(raw.Events) : [];
      if (trail.length) {
        return { events: trail.map((e, i) => ({ t: String(isObj(e) ? (e.EventTime ?? e.timestamp ?? i) : i), label: isObj(e) ? String(e.EventName ?? e.message ?? '') : String(e) })) };
      }
      const entries = extractEntries(raw, shaped?.entries);
      return { events: entries.map((e, i) => ({ t: e.t || String(i), label: e.line })) };
    }
    case 'events': {
      // The same `Events` array the `timeline` arm reads, but keeping what it discards.
      // Defensive in the house style: read what is present, omit what is not. There is
      // no captured CloudTrail body anywhere in this repository (the conformance fixture
      // is an empty array), so an absent field must render as absent, never as a guess.
      const trail = isObj(raw) ? arr(raw.Events) : [];
      const events = trail.map((e, i) => {
        const o = isObj(e) ? e : {};
        const nested = isObj(o.CloudTrailEvent) ? (o.CloudTrailEvent as Record<string, unknown>) : parseMaybeJson(o.CloudTrailEvent);
        const identity = isObj(nested?.userIdentity) ? (nested?.userIdentity as Record<string, unknown>) : undefined;
        const actorId = String(o.Username ?? identity?.userName ?? identity?.principalId ?? identity?.arn ?? 'unknown');
        const errorCode = nested?.errorCode !== undefined ? String(nested.errorCode) : undefined;
        // The outcome is the field a responder scans this card FOR, so it is the one
        // field that must never be guessed. CloudTrail records a failure as an
        // `errorCode` inside the `CloudTrailEvent` blob, so only a blob we actually
        // parsed can tell us a call succeeded. With no blob, or a malformed one, we do
        // not know — and `classifyRaw` accepts an event carrying nothing but an
        // `EventName`, so that case is reachable.
        //
        // Defaulting to 'success' here put a green badge on exactly the rows Landfall
        // knew least about: the event least certain to have succeeded was styled the
        // most confidently. Caught by the automated review on PR #2266.
        const outcome = !nested ? ('unknown' as const) : errorCode ? (deniedCode(errorCode) ? ('denied' as const) : ('failure' as const)) : ('success' as const);
        const resources = arr(o.Resources);
        const first = resources.length && isObj(resources[0]) ? (resources[0] as Record<string, unknown>) : undefined;
        const targetId = first?.ResourceName !== undefined ? String(first.ResourceName) : undefined;
        const targetKind = first?.ResourceType !== undefined ? entityKindFromResourceType(String(first.ResourceType)) : undefined;
        return {
          t: String(o.EventTime ?? o.timestamp ?? i),
          actor: { kind: actorKindFrom(identity?.type), id: actorId || 'unknown' },
          action: String(o.EventName ?? o.message ?? ''),
          ...(targetId && targetKind ? { target: { kind: targetKind, id: targetId } } : {}),
          outcome,
          ...(errorCode ? { errorCode } : {}),
          ...(nested?.sourceIPAddress !== undefined ? { sourceIp: String(nested.sourceIPAddress) } : {}),
          ...(o.EventSource !== undefined ? { detail: String(o.EventSource) } : {}),
        };
      });
      return { events };
    }
    case 'graph': {
      // No telemetry response is a graph. A `graph` widget is platform-built from the
      // architecture map (feature research R5a), so reaching here at all means something
      // asked the planner for one; the honest answer is an empty graph, not an invented
      // topology assembled out of a metrics response.
      return { nodes: [], edges: [] };
    }
    case 'table': {
      const rows = tableRows(raw);
      const columns = rows.length
        ? Object.keys(rows[0]).map((k) => ({ key: k, label: k, type: typeof rows[0][k] === 'number' ? 'number' : 'string' }))
        : [{ key: 'value', label: 'value', type: 'string' }];
      return { columns, rows: rows.map(cellsOnly) };
    }
    case 'geo': {
      // 20260904-130050: a non-metric payload (log events with a region field, a
      // list) becomes one point per distinct place, counted.
      const events = isObj(raw) ? (arr(raw.events).length ? arr(raw.events) : arr(raw.Events)) : [];
      const counts = new Map<string, number>();
      for (const e of events) {
        const place = placeOf(e);
        if (place) counts.set(place, (counts.get(place) ?? 0) + 1);
      }
      return { points: [...counts.entries()].map(([place, value]) => ({ place, value })) };
    }
    case 'codeFinding':
      // Never query-backed (contracts/codefinding-widget.md).
      return { codeRef: { owner: '', repo: '', ref: '', permalink: 'https://invalid.example' }, snippet: { lines: [], startLine: 1 } };
  }
}

/** Table cells must be string | number | {v, tone}; stringify anything else. */
function cellsOnly(row: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === 'number' ? v : String(v ?? '');
  return out;
}

const PLACE_KEYS = ['region', 'Region', 'edge', 'edgeLocation', 'x-edge-location', 'location', 'pop', 'az', 'availabilityZone', 'AvailabilityZone', 'country', 'city'];
function placeOf(e: unknown): string | undefined {
  if (!isObj(e)) return undefined;
  for (const k of PLACE_KEYS) if (typeof e[k] === 'string' && e[k]) return e[k] as string;
  const msg = typeof e.message === 'string' ? e.message : '';
  const m = /\b(?:region|edge|pop|az)[=:]\s*([a-z]{2}-[a-z]+-\d[a-z]?|[A-Z]{3}\d*(?:-[A-Z0-9]+)?)/i.exec(msg);
  return m ? m[1] : undefined;
}

// ---------------------------------------------------------------------------
// Feature 20260904-130050 (canvas widgets v3): timestamped, multi-series extraction.
// `extractSeries` above (feature 013) returns bare numbers and only the FIRST
// MetricDataResult — that is why charts had an index axis and a getMetricData
// widget rendered empty (review.md finding 2). `extractSeriesSet` keeps every
// series a provider returned, with its label and real timestamps, for the shapes
// the connected providers actually emit. Nothing here is normalized before the
// agent sees it — this only shapes the RAW for rendering.
// ---------------------------------------------------------------------------

// 20260906-204144-data-source-sdk (research R2): `RawSeries` and the epoch helper now live in
// `@landfall/signals` (`model/shapes.ts`) so a plugin's own `toSeries` can share them; both
// are re-exported here unchanged for this module's importers (`host.ts`).
export type { RawSeries };

const MAX_SERIES = WIDGET_LIMITS.MAX_SERIES;

function sortPoints(points: Array<{ t: string; v: number }>): Array<{ t: string; v: number }> {
  return points.slice().sort((a, b) => a.t.localeCompare(b.t));
}

/**
 * Every timestamped series a raw payload carries. 20260906-204144-data-source-sdk
 * (research R3): the source's own `toSeries` result (`shaped`) wins when it produced
 * anything; otherwise only the STRUCTURAL fallbacks remain (a bare number, a numeric
 * array, the legacy numeric `series[]` envelope). The CloudWatch, Datadog and
 * Prometheus branches that used to live here are those plugins' `toSeries` now, so a
 * vendor payload no adapter shaped yields `[]` here, never a guess.
 */
export function extractSeriesSet(raw: unknown, shaped?: RawSeries[]): RawSeries[] {
  if (shaped?.length) return shaped;
  if (typeof raw === 'number') return [{ label: 'value', points: [{ t: new Date().toISOString(), v: raw }] }];
  if (Array.isArray(raw) && raw.every((v) => typeof v === 'number')) {
    return [{ label: 'series', points: raw.map((v, i) => ({ t: String(i), v })) }];
  }
  if (!isObj(raw)) return [];
  const r = raw;
  // Legacy numeric envelope
  if (Array.isArray(r.series) && (r.series as unknown[]).every((v) => typeof v === 'number')) {
    return [{ label: 'series', points: (r.series as number[]).map((v, i) => ({ t: String(i), v })) }];
  }
  return [];
}

/**
 * Every log line a raw payload carries (20260906-204144-data-source-sdk, research R3). The
 * source's own `toEntries` result (`shaped`) wins when it produced anything; the one
 * structural fallback is an `events[].{timestamp,message}` list (an event without a
 * message is kept as its JSON, an event without a timestamp keeps an empty `t`, and the
 * provider's order is preserved). Anything else yields `[]`.
 */
export function extractEntries(raw: unknown, shaped?: LogEntry[]): LogEntry[] {
  if (shaped?.length) return shaped;
  if (!isObj(raw)) return [];
  return arr(raw.events).map((e): LogEntry => {
    if (!isObj(e)) return { t: '', line: String(e) };
    return { t: epochToIso(e.timestamp) ?? '', line: typeof e.message === 'string' ? e.message : JSON.stringify(e) };
  });
}

const MAX_GEO_SERIES = 60;
const MAX_ROW_SERIES = 500;

/** Keep the first `cap`; fold the rest into one summed "other" series (charts only). */
export function foldSeries(all: RawSeries[], cap: number = MAX_SERIES): { series: RawSeries[]; folded: number } {
  if (all.length <= cap) return { series: all, folded: 0 };
  const keep = all.slice(0, cap - 1);
  const rest = all.slice(cap - 1);
  const sums = new Map<string, number>();
  for (const s of rest) for (const p of s.points) sums.set(p.t, (sums.get(p.t) ?? 0) + p.v);
  keep.push({ label: `other (${rest.length})`, points: sortPoints([...sums.entries()].map(([t, v]) => ({ t, v }))) });
  return { series: keep, folded: rest.length };
}

function last(points: Array<{ v: number }>): number | undefined {
  return points.length ? points[points.length - 1].v : undefined;
}

/**
 * Tone by how far a value sits above the set's smallest (a relative, honest
 * heuristic for a split whose members share a unit). Positive sets compare
 * ratios to the minimum; a set that reaches zero or below (a rate, an anomaly
 * band) compares position within the range instead, so a negative minimum
 * cannot make every positive member "critical" (senior review of PR #2180).
 * A single-member set is always "good": there is nothing to rank against.
 */
export function toneByRank(value: number, values: number[]): 'good' | 'warning' | 'critical' {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length < 2 || !Number.isFinite(value)) return 'good';
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (min > 0) {
    if (value >= min * 5 && value - min > 0.5) return 'critical';
    if (value >= min * 2 && value - min > 0.1) return 'warning';
    return 'good';
  }
  const range = max - min;
  if (range <= 0) return 'good';
  const pos = (value - min) / range;
  if (pos >= 0.8 && range > 0.5) return 'critical';
  if (pos >= 0.5 && range > 0.1) return 'warning';
  return 'good';
}

export interface ShapeOptions {
  window?: { from: string; to: string };
  unit?: string;
  groupBy?: string;
}

/**
 * Render-ready data for `type` from a timestamped series set. Chart keeps every
 * series; stat takes the first series' last value and a sparkline; table lists one
 * row per series (last/min/max/avg); geo makes one point per series, named by
 * its label (a region split arrives as one series per region); timeline/logView
 * fall back to a per-point listing.
 */
export function shapeSeriesSet(type: WidgetType, all: RawSeries[], opts: ShapeOptions = {}): Record<string, unknown> | undefined {
  if (!all.length) return undefined;
  // The fold is a CHART rule (eight fixed-order colors). A map keeps up to 60
  // places (largest last value first, the rest dropped and counted); rows keep
  // up to 500 series (senior review of PR #2180: one cap for every type folded
  // real edge locations into an unplaceable "other").
  const byLast = (a: RawSeries, b: RawSeries): number => (last(b.points) ?? -Infinity) - (last(a.points) ?? -Infinity);
  const { series, folded } =
    type === 'chart'
      ? foldSeries(all)
      : type === 'geo'
        ? { series: all.length > MAX_GEO_SERIES ? [...all].sort(byLast).slice(0, MAX_GEO_SERIES) : all, folded: Math.max(0, all.length - MAX_GEO_SERIES) }
        : { series: all.slice(0, MAX_ROW_SERIES), folded: Math.max(0, all.length - MAX_ROW_SERIES) };
  switch (type) {
    case 'chart':
      return {
        series: series.map((s) => ({ label: s.label, ...(s.unit ?? opts.unit ? { unit: s.unit ?? opts.unit } : {}), points: s.points })),
        ...(opts.window ? { window: opts.window } : {}),
        ...(folded ? { folded } : {}),
      };
    case 'stat': {
      const first = series[0];
      const value = last(first.points) ?? 0;
      const baseline = first.points.length > 1 ? first.points[0].v : undefined;
      const out: Record<string, unknown> = { value, spark: first.points.slice(-24).map((p) => p.v) };
      if (first.unit ?? opts.unit) out.unit = first.unit ?? opts.unit;
      if (baseline !== undefined) {
        out.baseline = baseline;
        out.delta = value - baseline;
        out.trend = value > baseline ? 'up' : value < baseline ? 'down' : 'flat';
      }
      return out;
    }
    case 'table':
      return {
        columns: [
          { key: 'series', label: opts.groupBy ?? 'series', type: 'string' },
          { key: 'last', label: 'last', type: 'number' },
          { key: 'min', label: 'min', type: 'number' },
          { key: 'max', label: 'max', type: 'number' },
          { key: 'avg', label: 'avg', type: 'number' },
        ],
        rows: series.map((s) => {
          const vs = s.points.map((p) => p.v);
          const avg = vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
          return { series: s.label, last: last(s.points) ?? 0, min: vs.length ? Math.min(...vs) : 0, max: vs.length ? Math.max(...vs) : 0, avg: Math.round(avg * 1000) / 1000 };
        }),
      };
    case 'geo': {
      const lasts = series.map((s) => last(s.points) ?? 0);
      const unit = series[0]?.unit ?? opts.unit;
      const fmt = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(2));
      const peaks = series.map((s) => s.points.reduce((m, p) => (p.v > m.v ? p : m), { t: '', v: -Infinity }));
      // Peaks are ranked against the window's BASELINE (the smallest last value), so
      // a place that was elevated during the window keeps a "was affected" ring after
      // it recovers, ranked the same way its current value would be.
      const baseline = Math.min(...lasts.filter((v) => Number.isFinite(v)));
      const points = series.map((s, i) => {
        const tone = toneByRank(lasts[i], lasts);
        const peak = peaks[i];
        const detail = Number.isFinite(peak.v) && peak.v > lasts[i] * 1.5 ? `peak ${fmt(peak.v)}${unit ?? ''} at ${peak.t.slice(11, 16)} UTC` : undefined;
        const peakTone = detail ? toneByRank(peak.v, [baseline, peak.v, ...lasts]) : 'good';
        // Severity rank is the catalog's own TONES order (good < warning < serious < critical; neutral last).
        const rank = (t: string): number => (t === 'neutral' ? -1 : (TONES as readonly string[]).indexOf(t));
        const worseThanNow = rank(peakTone) > rank(tone);
        return {
          place: s.label,
          value: lasts[i],
          tone,
          ...(detail ? { detail } : {}),
          ...(worseThanNow ? { peakTone } : {}),
          ...(tone === 'critical' ? { pulse: true, label: `${s.label} · ${fmt(lasts[i])}${unit ?? ''}` } : {}),
        };
      });
      return { points, ...(unit ? { unit } : {}), ...(folded ? { legend: `${folded} more place${folded === 1 ? '' : 's'} not shown` } : {}) };
    }
    case 'timeline':
      return { events: series.flatMap((s) => s.points.slice(-50).map((p) => ({ t: p.t, label: `${s.label}: ${p.v}` }))) };
    case 'logView':
      return { lines: series.flatMap((s) => s.points.slice(-100).map((p) => ({ t: p.t, message: `${s.label} ${p.v}` }))) };
    case 'codeFinding':
      return undefined;
    // 20260921-140000. These two arms are EXPLICIT rather than left to fall through,
    // and the reason is worth stating: this function's return type includes
    // `undefined`, so a missing case is NOT a compile error. It silently returns
    // nothing and the caller falls through to `shapeWidgetData`. That is how a new
    // widget type ships with quietly wrong behaviour and a green build.
    case 'events':
      // A metric series has no actor and no action. Returning nothing here is correct:
      // an `events` widget is built from a raw trail by `extractForWidget`, not from a
      // numeric series, and inventing rows would put a fabricated principal on a card.
      return undefined;
    case 'graph':
      // Numbers are not a topology, and a `graph` widget is platform-built anyway.
      return undefined;
  }
}

function tableRows(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw.map((v, i) => ({ i, v: String(v) }));
  if (!isObj(raw)) return [];
  const r = raw;
  const list = arr(r.Metrics).length ? arr(r.Metrics) : arr(r.logGroups).length ? arr(r.logGroups) : arr(r.events);
  return list.slice(0, 200).map((item) => (isObj(item) ? flatten(item) : { value: String(item) }));
}

function flatten(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = isObj(v) || Array.isArray(v) ? JSON.stringify(v) : v;
  return out;
}

/**
 * One-shot: classify → suggest (unless a type is forced) → extract. A source's shaped
 * view (`shaped`) decides the shape when it produced anything; `classifyRaw` is the raw
 * fallback.
 */
export function planWidget(raw: unknown, forcedType?: WidgetType, shaped?: ShapedRaw): { shape: RawShape; type: WidgetType; data: Record<string, unknown> } {
  const shape: RawShape = shaped?.series?.length ? 'metric-series' : shaped?.entries?.length ? 'log-events' : classifyRaw(raw);
  const type = forcedType && WIDGET_POOL.includes(forcedType) ? forcedType : suggestWidgetType(shape);
  return { shape, type, data: extractForWidget(raw, type, shaped) };
}
