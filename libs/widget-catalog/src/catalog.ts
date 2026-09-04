// catalog.ts — what each widget type is FOR. The one description every surface
// (engine contract, agent tools, web renderer, edge contributions, MCP) reads.
import { WIDGET_TYPES, type WidgetType } from './types';
import { validateWidgetData } from './validate';

export interface WidgetCatalogOptions {
  /** The widget re-queries against the canvas time window. */
  window: boolean;
  /** Series cap for multi-series shapes (extra series fold into "other"). */
  maxSeries?: number;
  /** A grouping/labeling hint (e.g. Region) is meaningful. */
  groupBy?: boolean;
  /** Can be backed by a signed query that re-resolves live. */
  queryBacked: boolean;
  /** Can be posted as data only (edge agents, status widgets). */
  dataOnly: boolean;
}

export interface WidgetCatalogEntry {
  type: WidgetType;
  label: string;
  purpose: string;
  bestFor: string[];
  dataShape: string;
  example: Record<string, unknown>;
  options: WidgetCatalogOptions;
  layout: { wide: boolean; defaultHeight: number };
}

export const WIDGET_CATALOG: Record<WidgetType, WidgetCatalogEntry> = {
  stat: {
    type: 'stat',
    label: 'Stat tile',
    purpose: 'One current number with its direction and baseline, for a headline metric.',
    bestFor: ['current error rate', 'p99 latency now', 'healthy host count', 'requests per second', 'any single KPI'],
    dataShape:
      '{ value: number, unit?, decimals?, delta?: number, deltaLabel?, trend?: "up"|"down"|"flat", tone?: "good"|"warning"|"serious"|"critical"|"neutral", baseline?: number, baselineLabel?, spark?: number[] }',
    example: { value: 6.7, unit: '%', decimals: 1, delta: 6.4, deltaLabel: '↑ 22×', trend: 'up', tone: 'critical', baseline: 0.3, baselineLabel: 'baseline 0.3%', spark: [0.3, 0.3, 0.4, 0.3, 2.1, 5.8, 6.4, 6.7] },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 150 },
  },
  chart: {
    type: 'chart',
    label: 'Time series',
    purpose: 'One or more metrics over time on a shared clock axis, with optional thresholds and deploy markers.',
    bestFor: ['error rate over the incident', 'latency trend', 'traffic volume', 'one metric split by region, zone or service', 'comparing a metric before and after a change'],
    dataShape:
      '{ series: [{ label, unit?, decimals?, points: [{ t: ISO-8601, v: number }] }] (max 8), yAxis?: { min?, max?, unit?, label? }, thresholds?: [{ value, label?, tone? }], markers?: [{ t: ISO-8601, label, kind? }] }',
    example: {
      series: [
        { label: 'eu-west-1', unit: '%', points: [{ t: '2026-09-04T14:00:00Z', v: 0.3 }, { t: '2026-09-04T14:15:00Z', v: 0.3 }, { t: '2026-09-04T14:30:00Z', v: 0.4 }, { t: '2026-09-04T14:35:00Z', v: 9.8 }, { t: '2026-09-04T14:45:00Z', v: 12.4 }] },
        { label: 'us-east-1', unit: '%', points: [{ t: '2026-09-04T14:00:00Z', v: 0.3 }, { t: '2026-09-04T14:15:00Z', v: 0.3 }, { t: '2026-09-04T14:30:00Z', v: 0.4 }, { t: '2026-09-04T14:35:00Z', v: 0.4 }, { t: '2026-09-04T14:45:00Z', v: 0.4 }] },
      ],
      thresholds: [{ value: 5, label: 'alert · 5%', tone: 'warning' }],
      markers: [{ t: '2026-09-04T14:32:00Z', label: 'deploy #4127', kind: 'deploy' }],
    },
    options: { window: true, maxSeries: 8, groupBy: true, queryBacked: true, dataOnly: true },
    layout: { wide: true, defaultHeight: 300 },
  },
  table: {
    type: 'table',
    label: 'Table',
    purpose: 'Ranked rows with typed columns: status codes as pills, shares as bars, numbers aligned.',
    bestFor: ['top error URLs', 'slowest endpoints', 'hosts by error count', 'targets and their health', 'anything ranked'],
    dataShape:
      '{ columns: [{ key, label, type: "string"|"number"|"time"|"status"|"share" }], rows: [{ [key]: string | number | { v, tone? } }], highlightKey? }',
    example: {
      columns: [
        { key: 'path', label: 'Path', type: 'string' },
        { key: 'code', label: 'Code', type: 'status' },
        { key: 'count', label: 'Count 5m', type: 'number' },
        { key: 'share', label: 'Share', type: 'share' },
      ],
      rows: [
        { path: '/api/checkout/session', code: 502, count: 4812, share: 18.2 },
        { path: '/api/cart', code: 502, count: 3109, share: 14.7 },
      ],
    },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 260 },
  },
  logView: {
    type: 'logView',
    label: 'Log view',
    purpose: 'Raw log lines in the window, colored by level, with timestamps.',
    bestFor: ['origin error lines', 'the first errors after a deploy', 'a filtered stream from one service'],
    dataShape: '{ lines: [{ t?: ISO-8601, level?: "error"|"warn"|"info"|"debug", message, fields? }], truncated?: boolean }',
    example: {
      lines: [
        { t: '2026-09-04T14:33:02Z', level: 'error', message: 'CloudFront origin 502 Bad Gateway path=/api/checkout edge=eu-west-1' },
        { t: '2026-09-04T14:33:05Z', level: 'warn', message: 'target i-0a1 draining (2/6 healthy)' },
      ],
    },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 240 },
  },
  timeline: {
    type: 'timeline',
    label: 'Timeline',
    purpose: 'Discrete events in time order, each with a kind badge; a correlated one is highlighted.',
    bestFor: ['recent deploys and config changes', 'feature-flag flips', 'alarms as they fired', 'what changed before the incident'],
    dataShape: '{ events: [{ t: ISO-8601, label, kind?: "deploy"|"config"|"flag"|"alarm"|string, detail?, correlated?: number|boolean, tone? }] }',
    example: {
      events: [
        { t: '2026-09-04T14:32:00Z', label: 'web-edge #4127 · task def :47', kind: 'deploy', correlated: 0.94 },
        { t: '2026-09-04T14:18:00Z', label: 'checkout-v2 rollout 25% → 50%', kind: 'flag' },
      ],
    },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 240 },
  },
  geo: {
    type: 'geo',
    label: 'World map',
    purpose: 'Regions or points of presence on a world map: affected places stand out in their status color, healthy ones stay quiet, to show WHERE an incident is.',
    bestFor: ['error rate by region', 'edge locations affected', 'latency by point of presence', 'which regions are healthy', 'any value keyed by a place'],
    dataShape:
      '{ points: [{ place: "eu-west-1"|"DUB"|"Frankfurt"|"Brazil"|…, label?, lat?, lon?, value?, unit?, tone?, pulse?, detail?, peakTone? }], unit?, legend? } — coordinates are filled from the place name when omitted; only warning/serious/critical places are highlighted, peakTone draws a ring for a place that WAS affected in the window',
    example: {
      unit: '%',
      points: [
        { place: 'eu-west-1', value: 12.4, tone: 'critical', pulse: true, label: 'eu-west-1 · 12.4% 5xx' },
        { place: 'eu-central-1', value: 3.2, tone: 'warning' },
        { place: 'us-east-1', value: 0.4, tone: 'good', label: 'us-east-1 · 0.4%' },
        { place: 'ap-southeast-1', value: 0.3, tone: 'good' },
      ],
    },
    options: { window: true, maxSeries: 60, groupBy: true, queryBacked: true, dataOnly: true },
    layout: { wide: true, defaultHeight: 300 },
  },
  codeFinding: {
    type: 'codeFinding',
    label: 'Code finding',
    purpose: 'A code snippet pinned to a commit, with a permalink, captured when the finding was made.',
    bestFor: ['the exact lines a deploy changed', 'a suspicious configuration value in source', 'evidence read from a repository'],
    dataShape: '{ codeRef: { owner, repo, ref, path?, lineStart?, lineEnd?, pullRequestNumber?, permalink }, snippet: { lines: string[], startLine } }',
    example: {
      codeRef: { provider: 'github', owner: 'acme', repo: 'web-edge', ref: '9f3c1e2a', path: 'src/origin.ts', lineStart: 41, lineEnd: 44, permalink: 'https://github.com/acme/web-edge/blob/9f3c1e2a/src/origin.ts#L41-L44' },
      snippet: { startLine: 41, lines: ['const ttl = 120;', 'export const origin = alb("web-edge-tg", { ttl });'] },
    },
    // Produced ONLY by the finding path (a real finding seq, a server-built permalink;
    // contracts/codefinding-widget.md): never posted as data by an agent.
    options: { window: false, queryBacked: false, dataOnly: false },
    layout: { wide: false, defaultHeight: 260 },
  },
};

/** What an agent needs to choose a type: no example payload, no layout. */
export interface AgentCatalogEntry {
  type: WidgetType;
  label: string;
  purpose: string;
  bestFor: string[];
  dataShape: string;
  options: WidgetCatalogOptions;
}

export function catalogForAgents(): AgentCatalogEntry[] {
  return WIDGET_TYPES.map((t) => {
    const e = WIDGET_CATALOG[t];
    return { type: e.type, label: e.label, purpose: e.purpose, bestFor: e.bestFor, dataShape: e.dataShape, options: e.options };
  });
}

/** The types an agent may build from a query (the codeFinding path is separate by design). */
export function queryBackedTypes(): WidgetType[] {
  return WIDGET_TYPES.filter((t) => WIDGET_CATALOG[t].options.queryBacked);
}

/** The types a data-only contributor (edge agent, status widget) may post — never codeFinding. */
export function dataOnlyTypes(): WidgetType[] {
  return WIDGET_TYPES.filter((t) => WIDGET_CATALOG[t].options.dataOnly);
}

export function isWidgetType(type: unknown): type is WidgetType {
  return typeof type === 'string' && (WIDGET_TYPES as readonly string[]).includes(type);
}

/** One line per type, for an agent's opening guidance. */
export function renderCatalogSummary(): string {
  return WIDGET_TYPES.map((t) => {
    const e = WIDGET_CATALOG[t];
    return `- ${t} (${e.label}): ${e.purpose} Best for: ${e.bestFor.slice(0, 3).join('; ')}.`;
  }).join('\n');
}

/** Every example must validate against its own type (asserted by the catalog test). */
export function catalogSelfCheck(): string[] {
  const errors: string[] = [];
  for (const t of WIDGET_TYPES) {
    const r = validateWidgetData(t, WIDGET_CATALOG[t].example);
    if (!r.ok) errors.push(`${t}: ${r.errors.join('; ')}`);
  }
  return errors;
}
