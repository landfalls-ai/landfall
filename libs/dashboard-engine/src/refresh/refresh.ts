// refresh.ts — live widget refresh logic. (Feature 003, US4: T042, and the
// stale-with-error behavior FR-015.)
//
// A widget refreshes by re-running its module (under the same sandbox limits) on
// a cadence (poll) or a data signal (push); the produced data is published to
// all viewers. This module owns the REFRESH SEMANTICS (what to publish, how to
// degrade); the transport is feature-001's realtime bus, injected as a Publisher
// and wired in core-api (T043/T044). Keeping the semantics here makes them unit-
// testable without Redis/WebSocket infra.

import type { ExecutionResult, Provenance } from '../execution/types';

/** Where refreshed widget data/errors go (feature-001 realtime bus in production). */
export interface RefreshPublisher {
  onData(widgetId: string, data: { series: number[] }, provenance: Provenance): void;
  onError(widgetId: string, error: { kind: string; message: string }, stale: { series: number[] } | undefined): void;
}

/**
 * Refreshes a single widget, holding its last-good data so a failed refresh
 * degrades to stale-with-error (FR-015) instead of vanishing.
 */
export class WidgetRefresher {
  private lastGood: { series: number[] } | undefined;

  constructor(
    private readonly widgetId: string,
    private readonly run: () => Promise<ExecutionResult>,
    private readonly publisher: RefreshPublisher,
  ) {}

  /** Run one refresh cycle, publishing the result. Returns the execution result. */
  async tick(): Promise<ExecutionResult> {
    const result = await this.run();
    if (result.outcome === 'ok' && result.data) {
      this.lastGood = result.data;
      this.publisher.onData(this.widgetId, result.data, result.provenance);
    } else {
      // stale-with-error: keep the last good data, flag the error. The widget is
      // never removed and never breaks the dashboard.
      this.publisher.onError(
        this.widgetId,
        { kind: result.error?.kind ?? 'unknown', message: result.error?.message ?? 'refresh failed' },
        this.lastGood,
      );
    }
    return result;
  }

  hasLastGood(): boolean {
    return this.lastGood !== undefined;
  }
}

/**
 * A poll loop over a WidgetRefresher. Thin wrapper around setInterval, used by
 * core-api; the per-tick semantics (tested) live in WidgetRefresher.
 */
export function startPolling(refresher: WidgetRefresher, intervalMs: number): { stop: () => void } {
  const timer = setInterval(() => void refresher.tick(), intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return { stop: () => clearInterval(timer) };
}
