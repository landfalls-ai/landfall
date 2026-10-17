// @landfall/oncall — on-call paging + Slack-channel-mirror + on-call-presence
// (feature 028). PURE, framework-free projection + builder logic over the incident
// timeline (mirrors libs/scribe / libs/edge-consolidation / libs/dual-track):
//   • projectRoster / rosterHistory — current on-call responders (latest lookup
//     wins; honest no-oncall / lookup-failed; never fabricated).
//   • joinStates — roster ⨝ presence (+ the current round's acks) → not-joined |
//     acknowledged | joined-present | joined-left.
//   • resolveAckState — has this responder already acknowledged the CURRENT
//     paging round? (round-scoped, so a prior round's ack never suppresses the
//     escalation a re-page exists to trigger).
//   • buildPagingNotification / pagingIdempotencyKey — a targeted, idempotent,
//     injection-safe page that maps onto the feature-009 approval-gated egress;
//     escalationIdempotencyKey extends that key with the chain level, so walking
//     the chain re-pages a new level without a later level colliding with the
//     first one's key.
//   • buildChannelStatus / statusHash / shouldRefresh / projectChannelMirror — the
//     auto-mirrored channel status (refresh-in-place, de-dupe, freeze-on-close).
//   • buildEscalationChain / attemptedEscalationLevels / resolveNextEscalation —
//     who to page next when a page goes unanswered (PagerDuty policy levels, else
//     the per-org fallback list), with an honest chain-exhausted / no-chain result
//     rather than a silent stop.
//   • projectScheduleResolution / scheduleHistory — current + next on-call SHIFT
//     (a rotation, not a point-in-time roster) folded from `oncall.schedule.resolved`
//     (story #212/#213, epic #193 P0-3).
//   • dueHandoffWarning / handoffIdempotencyKey / projectHandoffRecords /
//     handoffAlreadyRecorded — the live "hands off in NN minutes" warning (derived,
//     never persisted) and the durable `oncall.handoff.occurred` record of a shift
//     boundary that actually happened during an open incident.
//   • isOutstandingPastTimeout — has THIS page gone unanswered past the org's
//     configured timeout, as of an explicitly-passed `now` (feature 056).
//   • escalationPolicyVersionOf — the content-hash version an org's standing
//     escalation-policy approval is bound to (feature 056/story #211); mirrors
//     libs/comms/src/messages.ts's versionOf.
// Nothing here performs I/O; every real send is gated by feature-009 + credential-
// gated by feature-018, with the dry-run simulation adapter as the default.
export * from './types';
export * from './ack';
export * from './events';
export * from './roster';
export * from './join-state';
export * from './paging';
export * from './channel-mirror';
export * from './escalation';
export * from './schedule';
export * from './handoff';
export * from './escalation-outstanding';
export * from './escalation-approval';
//   • BRIDGEABLE_TYPES / buildBridgeEntry / chatBridgeVersionOf — the
//     chat-workspace bridge's own render and its standing-approval content hash
//     (Landfall Edge US8). A second OUTPUT SHAPE over the mirror's mechanism,
//     never a second path to a real workspace; see chat-bridge.ts's header.
export * from './chat-bridge';
// specs/20261017-103618-handoff-brief: the plain-text render of a CatchUpView.
export * from './catch-up-text';
//   • whoIsOnCall / shiftsUnmerged / shiftsMerged / portCurrentNext and
//     expandPolicy — Landfall's own schedules and escalation policies
//     (specs/20261017-130858-native-oncall), pure and zone-correct (luxon).
export * from './native-schedule';
export * from './native-policy';
//   • evaluateRouting / routingRulesCanonical — routing rules and automatic
//     paging (specs/20261017-oncall-routing-autopage), pure, zone-correct.
export * from './routing';
