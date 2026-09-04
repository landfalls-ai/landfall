// types.ts — the closed widget type set and every per-type data contract.
// Feature 20260904-130050 (canvas widgets v3). Browser-safe, dependency-free.
//
// These are the shapes a card RENDERS. Every string is treated as text by the
// renderers (never markup); the validators in validate.ts are closed (unknown
// top-level keys rejected) so a producer cannot smuggle fields toward the DOM.

export const WIDGET_TYPES = ['stat', 'chart', 'table', 'logView', 'timeline', 'geo', 'codeFinding'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/** The four status tones (dataviz status palette) plus neutral. */
export const TONES = ['good', 'warning', 'serious', 'critical', 'neutral'] as const;
export type Tone = (typeof TONES)[number];

export interface StatData {
  value: number;
  unit?: string;
  decimals?: number;
  /** Change versus the baseline (same unit as value, or a ratio when deltaLabel says so). */
  delta?: number;
  /** Shown verbatim in the delta pill instead of the formatted number (e.g. "↑ 22×"). */
  deltaLabel?: string;
  trend?: 'up' | 'down' | 'flat';
  tone?: Tone;
  baseline?: number;
  baselineLabel?: string;
  /** A short recent series for the tile's sparkline (oldest first). */
  spark?: number[];
}

export interface ChartPoint {
  /** ISO-8601 timestamp. A legacy index string ("0", "1", …) renders on an index axis. */
  t: string;
  v: number;
}
export interface ChartSeries {
  label: string;
  unit?: string;
  decimals?: number;
  points: ChartPoint[];
}
export interface ChartData {
  series: ChartSeries[];
  yAxis?: { min?: number; max?: number; unit?: string; label?: string };
  thresholds?: Array<{ value: number; label?: string; tone?: Tone }>;
  markers?: Array<{ t: string; label: string; kind?: string }>;
  /** The window the points were fetched for; the axis spans it even when points are sparse. */
  window?: { from: string; to: string };
  /** How many series beyond the cap were folded into the last "other" series. */
  folded?: number;
}

export type TableCell = string | number | { v: string | number; tone?: Tone };
export interface TableColumn {
  key: string;
  label: string;
  /** `status` renders a pill; `share` renders a 0..100 bar with the percentage. */
  type: 'string' | 'number' | 'time' | 'status' | 'share';
}
export interface TableData {
  columns: TableColumn[];
  rows: Array<Record<string, TableCell>>;
  /** Column whose non-empty cells highlight the row (e.g. "correlated"). */
  highlightKey?: string;
}

export interface LogViewData {
  lines: Array<{ t?: string; level?: string; message: string; fields?: Record<string, unknown> }>;
  truncated?: boolean;
}

export interface TimelineData {
  events: Array<{ t: string; label: string; kind?: string; detail?: string; correlated?: number | boolean; tone?: Tone }>;
}

export interface GeoPoint {
  id?: string;
  /** What the provider called the place: an AWS region, an edge location code, a city, a country. */
  place: string;
  label?: string;
  lat?: number;
  lon?: number;
  value?: number;
  unit?: string;
  tone?: Tone;
  pulse?: boolean;
  detail?: string;
  /** The tone the place reached at its PEAK inside the window, when worse than `tone`
   * (drawn as a ring: "was affected", never "is affected"). */
  peakTone?: Tone;
}
export interface GeoData {
  points: GeoPoint[];
  unit?: string;
  legend?: string;
}

export interface CodeRef {
  provider?: 'github';
  owner: string;
  repo: string;
  ref: string;
  path?: string;
  lineStart?: number;
  lineEnd?: number;
  pullRequestNumber?: number;
  permalink: string;
}
export interface CodeFindingData {
  codeRef: CodeRef;
  snippet: { lines: string[]; startLine: number };
}

export type WidgetData = StatData | ChartData | TableData | LogViewData | TimelineData | GeoData | CodeFindingData;

export interface WidgetDataByType {
  stat: StatData;
  chart: ChartData;
  table: TableData;
  logView: LogViewData;
  timeline: TimelineData;
  geo: GeoData;
  codeFinding: CodeFindingData;
}
