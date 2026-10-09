// practice: the scenario catalog behind the Demo sandbox.
//
// A scenario is one self-contained simulated incident a team can play: how it is
// presented in the catalog, how its sandbox is prepared, which alert opens its room,
// how it advances and reacts to what people change, and what its debrief says. Everything here is driven by
// the caller (the product's practice service): a scenario never reads a clock,
// never keeps state between calls, and never talks to Landfall. Its whole state
// is one JSON value the caller stores and hands back.
//
// Adding a scenario is adding one file under scenarios/ and one line in catalog.ts.

import type { Ec2Querier } from '../cascade-demo/infra';

/** How to reach one run's sandbox. The access key IS the run's LocalStack account id. */
export interface SandboxAccess {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface PracticeMetricPoint {
  namespace: string;
  metricName: string;
  unit: string;
  dimensions: Array<{ Name: string; Value: string }>;
  timestamp: number;
  value: number;
}

export interface PracticeLogEvent {
  group: string;
  stream: string;
  timestamp: number;
  message: string;
}

/** Everything a scenario does to its sandbox goes through this, so it can be faked in tests. */
export interface PracticeIo {
  putMetricPoints(points: PracticeMetricPoint[]): Promise<number>;
  putLogEvents(events: PracticeLogEvent[]): Promise<number>;
  ensureLogStream(group: string, stream: string): Promise<void>;
  deleteLogGroup(group: string): Promise<void>;
  ensureBucket(bucket: string): Promise<void>;
  enableVersioning(bucket: string): Promise<void>;
  putObject(bucket: string, key: string, body: string, contentType?: string, metadata?: Record<string, string>): Promise<void>;
  getObjectText(bucket: string, key: string): Promise<{ text: string; etag?: string } | undefined>;
  deleteBucket(bucket: string): Promise<void>;
  /** Present when the sandbox has the EC2 service. */
  ec2?: Ec2Querier;
}

export type ScenarioLevel = 'easy' | 'medium' | 'hard';

/** What the catalog shows for one scenario. Nothing here may reveal the cause. */
export interface ScenarioCard {
  key: string;
  title: string;
  premise: string;
  level: ScenarioLevel;
  /** The kind of incident, for example 'Deploy and config' or 'Network'. */
  kind: string;
  /** What raises the alert that opens the room, for example 'CloudWatch alarm'. */
  alertSource: string;
  /** Expected minutes to resolve. */
  minutes: number;
  /** The team size it suits, as shown: '1 to 2', '2 or more'. */
  people: string;
  /** What a participant needs on their own machine. */
  needs: string;
  exercises: string[];
  /** Easy scenarios carry guided steps. */
  guided: boolean;
  /** False means coming soon: listed in the catalog, not startable. */
  available: boolean;
}

/** One step of a guided (easy) scenario. A step never states the cause. */
export interface GuidedStep {
  title: string;
  /** What to do in the room. */
  do: string;
  /** Why an experienced responder does it, in one sentence. */
  why: string;
  /** What to look for while doing it. */
  notice?: string;
  /** Something to paste into the room's chat. */
  prompt?: string;
}

/** The alert that opens the room: which provider's shape it has, and its payload. */
export interface ScenarioAlert {
  /** The trigger source whose normalizer accepts `payload`, for example 'cloudwatch'. */
  source: string;
  payload: Record<string, unknown>;
}

export interface IncidentSeed {
  title: string;
  severity: 'sev1' | 'sev2' | 'sev3' | 'sev4';
  entityHint: string;
  summary: string;
}

export type PracticeStage = 'incident' | 'degraded' | 'recovering' | 'recovered';
export type Tone = 'good' | 'warning' | 'critical';

export interface ScenarioMilestone {
  key: string;
  /** Shown before it is reached: says nothing about what the step is. */
  teaser: string;
  /** Shown once reached. */
  label: string;
  doneAt?: number;
}

export interface RunSnapshot {
  stage: PracticeStage;
  /** When the simulated system first recovered, if it has. */
  solvedAt?: number;
  vitals: Array<{ label: string; value: string; tone: Tone }>;
  milestones: ScenarioMilestone[];
}

export interface AccessGuide {
  /** Read-only commands that are a fair place to start. No spoilers. */
  starters: Array<{ label: string; command: string }>;
  notes: string[];
}

export interface Debrief {
  headline: string;
  causes: Array<{ title: string; detail: string }>;
  fixes: Array<{ title: string; detail: string }>;
  falseLeads: Array<{ title: string; detail: string }>;
  /** What happened in the sandbox, in order. */
  timeline: Array<{ at: number; text: string }>;
  followUps: string[];
}

export interface PrepareOptions {
  now: number;
  seed: number;
  /** A bucket name unique to this run (S3 names are global on the sandbox). */
  bucket: string;
}

/** The serializable state every scenario keeps. Scenario-specific fields extend it. */
export interface PracticeState {
  v: 1;
  scenario: string;
  bucket: string;
  startedAt: number;
  solvedAt?: number;
}

export interface PracticeScenario<S extends PracticeState = PracticeState> {
  readonly card: ScenarioCard;
  /** Paragraphs shown before and during the demo. No spoilers. */
  readonly briefing: readonly string[];
  /** Guided steps, for an easy scenario. Empty for medium and hard. */
  readonly guidedSteps: readonly GuidedStep[];
  /** Questions, in order, each pointing at evidence. A hint never states the cause. */
  readonly hints: readonly string[];
  /** Whether the scenario needs the sandbox's EC2 service for its real fix. */
  readonly usesEc2: boolean;

  /** Build the sandbox: resources, the broken config, an hour of history ending in the failure. */
  prepare(io: PracticeIo, opts: PrepareOptions): Promise<S>;
  /** Read what people changed, then write what happened since the last tick. */
  tick(io: PracticeIo, state: S, now: number): Promise<S>;
  snapshot(state: S, now: number): RunSnapshot;
  /**
   * How many times the simulated system has reacted to something people changed in
   * the sandbox. Only ever grows. The caller compares it across ticks to know the
   * team is still working on the sandbox (a demo nobody touches ends by itself).
   */
  changes(state: S): number;
  /** The incident the room opens with: what the alert said. */
  incident(state: S): IncidentSeed;
  /**
   * The alert that opens the room, shaped as its provider would send it, so the
   * product's own trigger normalizer reads it. The run's account id is part of the
   * alert's identity, so it can never match an alarm from a real account.
   */
  alert(state: S, access: SandboxAccess): ScenarioAlert;
  /** The system's runbook, as the team that owns it would have written it. Describes, does not diagnose. */
  runbook(state: S, access: SandboxAccess): { name: string; markdown: string };
  access(state: S, access: SandboxAccess): AccessGuide;
  debrief(state: S, now: number): Debrief;
  /**
   * Remove everything `prepare` created. Safe to repeat. Every step is tried (once
   * more when it throws) even when another fails; what could not be removed is
   * reported in one `CleanupIncomplete` at the end.
   */
  cleanup(io: PracticeIo, state: S): Promise<void>;
  /**
   * Remove whatever a `prepare` that did not finish may have left behind. There is
   * no state to clean from, only the run's bucket name: the run owns its whole
   * sandbox account, so everything this scenario could have created there is found
   * by its fixed names and removed. Same guarantees as `cleanup`.
   */
  cleanupPartial(io: PracticeIo, opts: { bucket: string }): Promise<void>;
}
