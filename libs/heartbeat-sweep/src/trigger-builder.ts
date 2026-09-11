// trigger-builder.ts — specs/067-heartbeat-sweep (epic #199, story #226), research.md R2/R3.
//
// The ONE place a heartbeat row becomes the `NormalizedTrigger`
// `TriggersService.ingestHeartbeatSilence` (data-model.md) consumes — shared by
// `HeartbeatSweepJob` (silence -> 'trigger') and sibling story #224's `HeartbeatsService.
// recordPing()` (a resumed ping -> 'recovery'), mirroring `vendor-status-trigger-builder.ts`'s
// exact shape and rationale: the two callers must not be able to disagree about the
// externalRef/deliveryId shape.
import type { NormalizedTrigger } from '@landfall/triggers';
import { silenceAnchor } from './decision';

/** The subset of a `Heartbeat` row this builder needs — kept minimal and framework-free so this
 * lib never imports Prisma. */
export interface HeartbeatLike {
  id: string;
  name: string;
  expectedIntervalSeconds: number;
  graceSeconds: number;
  lastSeenAt: Date | null;
  /** The heartbeat's registration time — the anchor when it has never been pinged. */
  createdAt: Date;
}

function humanDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`;
}

/**
 * Built when the sweep (`HeartbeatSweepJob`) finds a heartbeat silent past its interval+grace
 * deadline. `externalRef.deliveryId` folds in the silence anchor (`lastSeenAt`/`createdAt`) — NOT
 * `now` — so every sweep pass over the SAME still-silent heartbeat computes the byte-identical
 * `deliveryId` (research.md R2): `decideForExternalRef`'s replay check finds it as a replay and
 * the call is a true no-op, rather than appending a new `trigger.repeated` every 5 minutes.
 */
export function buildHeartbeatSilenceTrigger(heartbeat: HeartbeatLike, now: Date): NormalizedTrigger {
  const anchor = silenceAnchor(heartbeat.lastSeenAt, heartbeat.createdAt);
  const deadline = new Date(anchor.getTime() + (heartbeat.expectedIntervalSeconds + heartbeat.graceSeconds) * 1000);
  const silentForSeconds = Math.max(0, Math.round((now.getTime() - anchor.getTime()) / 1000));
  const deliveryId = `${heartbeat.id}:silent-since:${anchor.toISOString()}`;
  return {
    source: 'heartbeat',
    title: `Heartbeat silent: ${heartbeat.name}`,
    occurredAt: deadline.toISOString(),
    entityHints: [heartbeat.id],
    severityHints: {},
    rawSummary: `${heartbeat.name} has not been pinged in ${humanDuration(silentForSeconds)}, past its configured ${heartbeat.expectedIntervalSeconds}s interval + ${heartbeat.graceSeconds}s grace`,
    rawPayload: {},
    externalRef: { system: 'heartbeat', id: heartbeat.id, deliveryId },
    deliveryIdSource: 'provider',
    kind: 'trigger',
  };
}

/**
 * Built when a ping arrives (sibling story #224's `HeartbeatsService.recordPing()`) for a
 * heartbeat. Called UNCONDITIONALLY on every successful ping (research.md R3) — the pipeline's
 * own decision logic (`ingestIdentityBearing`'s no-open-episode no-op) already satisfies FR-006,
 * so this builder does not need to know whether an episode is actually open. `deliveryId` is
 * always fresh (keyed on the ping's own timestamp) because recovery pings are NOT deduplicated
 * against each other (spec.md User Story 2 Scenario 2 — a flapping heartbeat may record more than
 * one recovery within one still-open episode).
 */
export function buildHeartbeatRecoveryTrigger(heartbeat: HeartbeatLike, pingAt: Date): NormalizedTrigger {
  const deliveryId = `${heartbeat.id}:recovered-at:${pingAt.toISOString()}`;
  return {
    source: 'heartbeat',
    title: `Heartbeat recovered: ${heartbeat.name}`,
    occurredAt: pingAt.toISOString(),
    entityHints: [heartbeat.id],
    severityHints: {},
    rawSummary: `${heartbeat.name} resumed pinging`,
    rawPayload: {},
    externalRef: { system: 'heartbeat', id: heartbeat.id, deliveryId },
    deliveryIdSource: 'provider',
    kind: 'recovery',
  };
}
