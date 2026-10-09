// @landfall/product-analytics — public surface.
export {
  EVENT_NAMES,
  EVENT_PROPS,
  BROWSER_EVENT_NAMES,
  BROWSER_EVENT_PROPS,
  type EventName,
  type BrowserEventName,
  type AllowedProps,
  type EventPropsMap,
  type BrowserEventPropsMap,
  type CtaId,
  type LandingSection,
  type SignupMethod,
  type DemoStep,
  type RemediationTrackKind,
} from './events';
// Feature 102 — the server-emitted half of the canon, and who owns what.
export {
  SERVER_EVENT_NAMES,
  SERVER_EVENT_PROPS,
  type ServerEventName,
  type ServerEventPropsMap,
  type AllowedServerProps,
  type AuthMethod,
  type AuthorKind,
  type SigninFailureReason,
  type SignupFailureReason,
} from './server-events';
export { EVENT_OWNER, BROWSER_OWNED, SERVER_OWNED, type EventOwner } from './ownership';
// Paid-test measurement (2026-10-06): campaign codes through registration, and
// the browser privacy posture the three SPA clients mirror.
export {
  CAMPAIGN_KEYS,
  CAMPAIGN_VALUE_PATTERN,
  isCampaignKey,
  isCampaignValue,
  parseCampaign,
  sanitizeCampaign,
  type CampaignKey,
  type CampaignCodes,
} from './campaign';
export {
  SCRUBBED_KEYS,
  SCRUBBED_PREFIXES,
  URL_PARAMS_TO_MASK,
  scrubCaptureResult,
  privacyInitOptions,
  type ScrubbableCapture,
} from './browser-posture';
export { derivePseudonym } from './pseudonym';
export { durationBand, isEndedStatus, DURATION_BANDS, type DurationBand } from './duration-band';
export { mapTimelineEvent, type MappedEvent, type TimelineEventLike } from './map-timeline-event';
export {
  GOLDEN_PATH_FUNNEL_ID,
  GOLDEN_PATH_STEPS,
  GOLDEN_PATH_TRANSITIONS,
  type StepTransition,
} from './funnels';
export { redactProps, normalizeRoute, type RawProps, type RedactOptions } from './redact';
export { DEFAULT_THRESHOLDS, loadThresholds, type Thresholds } from './thresholds';
export { computeWindows, type MeasurementWindow } from './windows';
export { twoProportionZ, type ProportionSample } from './ztest';
export type { FunnelDataSource, IssueTracker, StepCounts, AutomatedIssue } from './ports';
export {
  detectStep,
  detectAll,
  type Verdict,
  type GateId,
  type PerWindowResult,
  type DetectResult,
} from './detect';
export { fingerprint, renderMarker, parseMarker, bodyMatchesFingerprint } from './fingerprint';
export {
  renderIssueTitle,
  renderIssueBody,
  ANALYTICS_REGRESSION_LABEL,
  AUTOMATED_LABEL,
  ISSUE_LABELS,
} from './issue';
export { PostHogFunnelDataSource, type PostHogSourceConfig } from './posthog-source';
export { GhIssueTracker, type GhIssueTrackerConfig } from './gh-issue-tracker';
export { runWatch, type RunWatchDeps, type RunWatchResult, type FiledIssue, type Logger } from './watch';
