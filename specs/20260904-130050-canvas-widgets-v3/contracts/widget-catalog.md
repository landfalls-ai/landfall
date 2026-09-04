# Contract: the widget catalog (`@landfall/widget-catalog`)

Exports (all pure, browser-safe, dependency-free):

```ts
export const WIDGET_TYPES: readonly WidgetType[];             // stat, chart, table, logView, timeline, geo, codeFinding
export const WIDGET_CATALOG: Record<WidgetType, WidgetCatalogEntry>;
export function catalogForAgents(): AgentCatalogEntry[];      // type, label, purpose, bestFor, dataShape, options (no example)
export function validateWidgetData(type: string, data: unknown): { ok: boolean; errors: string[] };
export function resolveGeoPlaces(data: GeoData): GeoData;     // fills lat/lon from the gazetteer
export function resolvePlace(name: string): GazetteerHit | undefined;
export type TimeWindow; export function parseWindow(w: unknown, now?: number): ResolvedWindow | { error: string };
export const WINDOW_PRESETS; export const MAX_WINDOW_MS;      // 7 days
export const VIZ_PALETTE: { light: Palette; dark: Palette };  // series[8], status{good,warning,serious,critical}, sequential[5]
export function seriesColorVar(index: number): string;         // 'var(--viz-1)' ... fixed order
export const WORLD_POLYGONS; export function landDots(w, h, step): Array<[x, y]>; export function project(lon, lat, w, h): [x, y];
```

Rules:
- Adding a type = one entry in `WIDGET_CATALOG` + one validator + one renderer body. The
  completeness test fails if a type lacks any of the three or an example that does not validate.
- The catalog carries no per-provider knowledge.
