// ports.ts — the two test seams the watcher is built on (contracts/watcher-issue.md §1).
// Both have fixture-backed fakes in test/fixtures/, so the entire detection +
// filing path is unit-tested with NO network access in CI — the same posture
// features 018 and 028 take for their Slack/PagerDuty adapters.
import type { StepTransition } from './funnels';
import type { MeasurementWindow } from './windows';

export interface StepCounts {
  transition: StepTransition;
  window: MeasurementWindow;
  /** Distinct persons who performed `transition.from` in this window. */
  entries: number;
  /** Of those, how many performed `transition.to` within the conversion window. */
  conversions: number;
}

export interface FunnelDataSource {
  fetchStepCounts(input: {
    funnelId: string;
    transitions: StepTransition[];
    windows: MeasurementWindow[];
    conversionWindowHours: number;
  }): Promise<StepCounts[]>;
}

export interface AutomatedIssue {
  number: number;
  body: string;
  closedAt?: string;
}

/**
 * `IssueTracker` deliberately exposes ONLY `listAutomated` and `create` — no
 * `update`, `comment`, or `close` method. That is not an oversight: FR-008 and
 * US3 AS3 forbid the watcher touching an issue after creation, and the
 * ABSENCE of the method makes that violation structurally impossible rather
 * than merely discouraged by convention or code review.
 */
export interface IssueTracker {
  listAutomated(state: 'open' | 'closed'): Promise<AutomatedIssue[]>;
  create(input: { title: string; body: string; labels: string[] }): Promise<{
    number: number;
    url: string;
  }>;
}
