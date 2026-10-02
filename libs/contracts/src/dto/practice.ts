// Demo sandbox (specs/20261002-124029-practice-rooms, code name `practice`): the
// REST shapes under `/o/:slug/practice`. The authoritative description is the
// feature's `contracts/rest.md`; these types are that file, as code.
//
// A member picks a scenario on the Incidents page, the product builds a sandbox for
// that one run, opens a real incident room marked as a demo, and keeps the
// simulation live. A demo room's list item carries `synthetic: true`.
import { z } from 'zod';

export const PRACTICE_LEVELS = ['easy', 'medium', 'hard'] as const;
export type PracticeLevel = (typeof PRACTICE_LEVELS)[number];

/** One scenario as the catalog shows it. Nothing here reveals the cause. */
export interface PracticeScenarioCard {
  key: string;
  title: string;
  premise: string;
  level: PracticeLevel;
  /** For example 'Deploy and config', 'Network'. */
  kind: string;
  /** For example 'CloudWatch alarm'. */
  alertSource: string;
  minutes: number;
  /** '1 to 2', '2 or more'. */
  people: string;
  needs: string;
  exercises: string[];
  /** Easy scenarios carry guided steps. */
  guided: boolean;
  /** False means coming soon: listed, not startable. */
  available: boolean;
}

export const PRACTICE_RUN_STATES = ['preparing', 'running', 'ended', 'failed'] as const;
export type PracticeRunState = (typeof PRACTICE_RUN_STATES)[number];

export interface PracticeGuidedStep {
  title: string;
  do: string;
  why: string;
  notice?: string;
  prompt?: string;
}

export interface PracticeSandboxAccess {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: 'test';
  /** Four `export` lines, ready to paste into a terminal. */
  envBlock: string;
}

export interface PracticeVital {
  label: string;
  value: string;
  tone?: 'good' | 'warn' | 'bad';
}

export interface PracticeDebrief {
  cause: { title: string; detail: string };
  fix: { title: string; detail: string };
  falseLeads: Array<{ title: string; detail: string }>;
  takeaways: string[];
}

export interface PracticeRunView {
  id: string;
  scenario: PracticeScenarioCard;
  state: PracticeRunState;
  failure: string | null;
  startedBy: { id: string; name: string };
  startedAt: string;
  solvedAt: string | null;
  endedAt: string | null;
  incidentId: string | null;
  incidentDisplayId: string | null;
  /** `${web}/?warroom=1&slug=<slug>&incident=<id>`; null while preparing. */
  roomUrl: string | null;
  sandbox: PracticeSandboxAccess | null;
  /** Paragraphs. */
  briefing: string[];
  guidedSteps: PracticeGuidedStep[];
  hints: { opened: string[]; total: number };
  vitals: PracticeVital[];
  /** Present only once `solvedAt` is set or the run has ended. */
  debrief: PracticeDebrief | null;
}

/** `GET status`: 200 either way, so a page can probe without a console error. */
export type PracticeStatusView = { enabled: false } | { enabled: true; current: PracticeRunView | null };

export interface PracticeCatalogView {
  explanation: string[];
  scenarios: PracticeScenarioCard[];
}

/** `POST runs` body. */
export const StartPracticeRunSchema = z.object({
  scenario: z.string().trim().min(1).max(100),
});
export type StartPracticeRun = z.infer<typeof StartPracticeRunSchema>;

/** `POST runs` 409 body: one demo runs per organization. */
export interface PracticeAlreadyRunning {
  code: 'already-running';
  current: PracticeRunView;
}

/** `POST runs` 503 body: the deployment-wide cap is reached. */
export interface PracticeAtCapacity {
  code: 'at-capacity';
}
