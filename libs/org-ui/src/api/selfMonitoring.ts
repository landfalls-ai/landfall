// Self-monitoring coverage API client (feature 040) — contracts/coverage-api.md.
// Read-only, member-scoped: "is Landfall able to tell us when it alerts on
// itself?" — deliberately NOT a health check (see `SelfMonitoringCoverage`).
import { authHeaders, orgPath, parseError } from '@landfall/warroom-ui';

export interface SelfMonitoringAllowlistedAlarm {
  alarmName: string;
  environment: string;
  severity: string;
  lastAlertAt: string | null;
  openIncidentId: string | null;
}

export interface SelfMonitoringCoverage {
  ingestEnabled: boolean;
  reconcileEnabled: boolean;
  /** A boolean, never the ARN (the ARN embeds the AWS account id). */
  topicArnConfigured: boolean;
  /** `null` ⇒ this replica has not swept since it started. */
  lastSweepAt: string | null;
  /** `true` when `lastSweepAt` is null or older than 2x the sweep interval. */
  sweepStale: boolean;
  lastGapDetectedAt: string | null;
  gapsLast24h: number;
  allowlistedAlarms: SelfMonitoringAllowlistedAlarm[];
  reconcileIntervalMs: number;
  independentChannel: {
    kind: string;
    /**
     * ALWAYS `true` — Landfall cannot verify this channel (no way to confirm
     * the email subscription still exists, still receives, or isn't in spam).
     * NEVER render this as confirmation the email path works
     * (contracts/coverage-api.md §5).
     */
    assumedActive: boolean;
    note: string;
  };
}

/**
 * `GET /o/:slug/self-monitoring/coverage` — contracts/coverage-api.md.
 * 404s when the self-monitoring module isn't registered at all
 * (`SELFMON_ENABLED` unset); callers should treat that the same as "no
 * coverage signal available" rather than surfacing an error.
 */
export async function getSelfMonitoringCoverage(slug: string): Promise<SelfMonitoringCoverage> {
  const res = await fetch(`${orgPath(slug)}/self-monitoring/coverage`, { headers: authHeaders() });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as SelfMonitoringCoverage;
}
