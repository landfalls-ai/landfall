// @landfall/oncall — on-call paging + Slack-channel-mirror + on-call-presence
// (feature 028). PURE, framework-free projection + builder logic over the incident
// timeline (mirrors libs/scribe / libs/edge-consolidation / libs/dual-track):
//   • projectRoster / rosterHistory — current on-call responders (latest lookup
//     wins; honest no-oncall / lookup-failed; never fabricated).
//   • joinStates — roster ⨝ presence → not-joined | joined-present | joined-left.
//   • buildPagingNotification / pagingIdempotencyKey — a targeted, idempotent,
//     injection-safe page that maps onto the feature-009 approval-gated egress.
//   • buildChannelStatus / statusHash / shouldRefresh / projectChannelMirror — the
//     auto-mirrored channel status (refresh-in-place, de-dupe, freeze-on-close).
// Nothing here performs I/O; every real send is gated by feature-009 + credential-
// gated by feature-018, with the dry-run simulation adapter as the default.
export * from './types';
export * from './events';
export * from './roster';
export * from './join-state';
export * from './paging';
export * from './channel-mirror';
