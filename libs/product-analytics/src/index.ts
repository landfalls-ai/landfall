// @landfall/product-analytics — public surface.
export {
  EVENT_NAMES,
  EVENT_PROPS,
  type EventName,
  type AllowedProps,
  type EventPropsMap,
  type CtaId,
  type LandingSection,
  type SignupMethod,
  type RemediationTrackKind,
} from './events';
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
