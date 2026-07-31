// time-window.ts — turns a caller-declared time-range param key pair into a
// fresh [now-lookback, now] override on a copy of an SLO Definition's `params`
// (feature 032 follow-up fix, PR #114 review finding #2). Mirrors
// totalCountPath/badCountPath's design: the platform never guesses a
// provider's param naming or unit — the caller (admin/agent) declares it once
// at SLO-creation time, same as the good/bad field mapping. Pure: takes `nowMs`
// as an argument rather than reading the clock, matching burn-rate.ts's purity
// contract.
export type TimeParamEncoding = 'iso' | 'epoch_ms' | 'epoch_s';

export interface TimeWindowKeys {
  startParamKey: string;
  endParamKey: string;
  encoding: TimeParamEncoding;
}

function encode(ms: number, encoding: TimeParamEncoding): string | number {
  switch (encoding) {
    case 'iso':
      return new Date(ms).toISOString();
    case 'epoch_ms':
      return ms;
    case 'epoch_s':
      return Math.floor(ms / 1000);
  }
}

/**
 * Returns a copy of `params` with `keys.startParamKey`/`endParamKey` overridden
 * to span `[nowMs - lookbackMs, nowMs]`, encoded per `keys.encoding`. Every
 * other param (Namespace, MetricName, Dimensions, query, ...) passes through
 * untouched. Returns `params` unchanged when `keys` is `undefined` — an SLO
 * with no declared time-range keys (a point-in-time operation, or one created
 * before this fix) is treated as not time-windowed, matching its pre-fix
 * static-read behavior exactly.
 */
export function scopedParams(
  params: Record<string, unknown>,
  keys: TimeWindowKeys | undefined,
  nowMs: number,
  lookbackMs: number,
): Record<string, unknown> {
  if (!keys) return params;
  return {
    ...params,
    [keys.startParamKey]: encode(nowMs - lookbackMs, keys.encoding),
    [keys.endParamKey]: encode(nowMs, keys.encoding),
  };
}
