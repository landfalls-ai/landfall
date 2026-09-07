// window.ts — feature 20260904-130050 (canvas widgets v3): how each provider
// names its time-range parameters, declared ONCE per (source, operation) so the
// dashboard engine can apply a viewer-chosen window to any windowable read
// without knowing a provider's vocabulary (the same principle feature 079 applied
// to operations). Static on purpose: the per-tenant registry's `list()` throws and
// `listFor()` resolves credentials, so a render-time lookup must not go near
// either (senior design review, finding 5). `operations()` on every plugin is a
// literal array with no `this` dependence; each plugin's `WINDOWS` static mirrors
// those literals and `window.spec.ts` asserts every entry names an operation the
// plugin advertises.

import type { WindowBounds } from './shapes';

export type WindowFormat = 'date' | 'iso' | 'epoch-s' | 'epoch-ms' | 'epoch-ns' | 'grafana';

export interface WindowSpec {
  /** Param name for the range start. */
  start: string;
  /** Param name for the range end. */
  end: string;
  /** Param name for the resolution step, when the provider takes one. */
  step?: string;
  /** How the provider wants the bounds encoded. */
  format: WindowFormat;
  /** How the step is encoded: seconds as a number, or a duration string like "30s". */
  stepFormat?: 'seconds' | 'duration';
  /** A floor for the step (CloudWatch: 60 s periods for anything older than 3 hours). */
  minStepSeconds?: number;
}

/**
 * 20260906-204144-data-source-sdk (research R1): the static table is no longer central.
 * Each plugin class exports `static readonly WINDOWS: Record<operation, WindowSpec>` and
 * registers it here at module load (`registerWindows(source, table)`), so
 * `windowDescriptorFor` stays a static, credential-free lookup for the dashboard engine's
 * render path while the vocabulary itself lives with the plugin that speaks it. The barrel
 * (`plugins/index.ts`) imports every plugin module, which is what guarantees registration
 * happened before any consumer of `@landfall/signals` can ask.
 */
const WINDOW_TABLES = new Map<string, Record<string, WindowSpec>>();

/** Register (or replace) a source's per-operation window table. Called at module load. */
export function registerWindows(source: string, table: Record<string, WindowSpec>): void {
  WINDOW_TABLES.set(source, table);
}

/** The sources that registered a window table (for tests and diagnostics). */
export function registeredWindowSources(): string[] {
  return [...WINDOW_TABLES.keys()];
}

export function windowDescriptorFor(source: string, operation: string): WindowSpec | undefined {
  return WINDOW_TABLES.get(source)?.[operation];
}

/** A step (seconds) that keeps a series to roughly 120-360 points across the window. */
export function stepSecondsFor(bounds: WindowBounds, minStep = 10): number {
  const span = Math.max(1, bounds.toMs - bounds.fromMs) / 1000;
  const candidates = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600];
  for (const c of candidates) if (c >= minStep && span / c <= 360) return c;
  return 21600;
}

function encode(ms: number, format: WindowFormat, edge: 'start' | 'end'): unknown {
  switch (format) {
    case 'date':
      return new Date(ms);
    case 'iso':
      return new Date(ms).toISOString();
    case 'epoch-s':
      return Math.floor(ms / 1000);
    case 'epoch-ms':
      return ms;
    case 'epoch-ns':
      return `${ms}000000`;
    case 'grafana':
      return edge === 'end' && Math.abs(Date.now() - ms) < 60_000 ? 'now' : String(ms);
  }
}

/**
 * Overwrite the provider's own time params with the window. The window is the
 * HOST's (bounded, viewer-chosen); whatever the caller put in those params is
 * replaced, never merged, so a module or an agent cannot widen a read past it.
 * Other params pass through untouched. Unknown operation → params unchanged.
 */
export function applyWindow(
  spec: WindowSpec | undefined,
  params: Record<string, unknown>,
  bounds: WindowBounds,
  existingParams?: Record<string, unknown>,
): Record<string, unknown> {
  if (!spec) return params;
  const out: Record<string, unknown> = { ...params };
  out[spec.start] = encode(bounds.fromMs, spec.format, 'start');
  out[spec.end] = encode(bounds.toMs, spec.format, 'end');
  if (spec.step) {
    const requested = existingParams?.[spec.step] ?? params[spec.step];
    const step = stepSecondsFor(bounds, spec.minStepSeconds ?? 10);
    if (requested === undefined) {
      out[spec.step] = spec.stepFormat === 'duration' ? `${step}s` : step;
    } else {
      out[spec.step] = requested;
    }
  }
  return out;
}
