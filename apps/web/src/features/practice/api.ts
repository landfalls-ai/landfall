// api.ts: the Demo sandbox client (specs/20261002-124029-practice-rooms,
// code name `practice`). Typed exactly to `contracts/rest.md` in that
// directory, which the backend is built against too.
//
// It lives in `apps/web`, not under `libs/org-ui/src/api`, on purpose (review
// finding 13): every function there needs a row in the Edge proxy allowlist,
// and the desktop app does not show the demo in this release.
//
// Routes sit under `/o/:slug/practice`. When the feature is off for the
// organization, `status` answers `{ enabled: false }` with a 200 and every
// other route answers 404, so `status` is the one call a page may make
// without knowing (review finding 12: a 404 as the probe is console noise).
import { warroomApi } from '@landfall/warroom-ui';
import { fetchJson, fetchResponse, fetchVoid, orgPath, parseError } from '../../api/client';

export type PracticeLevel = 'easy' | 'medium' | 'hard';

export interface ScenarioCard {
  key: string;
  title: string;
  /** Never reveals the cause. */
  premise: string;
  level: PracticeLevel;
  /** e.g. 'Deploy and config', 'Network'. */
  kind: string;
  /** e.g. 'CloudWatch alarm'. */
  alertSource: string;
  minutes: number;
  /** '1 to 2', '2 or more'. */
  people: string;
  needs: string;
  exercises: string[];
  /** Easy scenarios carry guided steps. */
  guided: boolean;
  /** `false` = coming soon, not startable. */
  available: boolean;
}

export type PracticeRunState = 'preparing' | 'running' | 'ended' | 'failed';

export interface GuidedStep {
  title: string;
  do: string;
  why: string;
  notice?: string;
  prompt?: string;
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

export interface PracticeSandbox {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: 'test';
  /** Four `export ...` lines, ready to paste. */
  envBlock: string;
}

export interface RunView {
  id: string;
  scenario: ScenarioCard;
  state: PracticeRunState;
  failure: string | null;
  startedBy: { id: string; name: string };
  startedAt: string;
  solvedAt: string | null;
  endedAt: string | null;
  incidentId: string | null;
  incidentDisplayId: string | null;
  /** `${web}/?warroom=1&slug=...&incident=...`; null while preparing. */
  roomUrl: string | null;
  sandbox: PracticeSandbox | null;
  /** Paragraphs. */
  briefing: string[];
  guidedSteps: GuidedStep[];
  hints: { opened: string[]; total: number };
  vitals: PracticeVital[];
  /** Present only once `solvedAt` is set or the run has ended. */
  debrief: PracticeDebrief | null;
}

export type PracticeStatus = { enabled: false } | { enabled: true; current: RunView | null };

export interface PracticeCatalog {
  explanation: string[];
  scenarios: ScenarioCard[];
}

/**
 * Why a start was refused. `already-running` carries the organization's run so
 * the page can offer to join it; `at-capacity` means every sandbox is taken.
 */
export class PracticeStartError extends Error {
  constructor(
    readonly kind: 'already-running' | 'at-capacity' | 'other',
    message: string,
    readonly current: RunView | null = null,
  ) {
    super(message);
    this.name = 'PracticeStartError';
  }
}

function practicePath(slug: string): string {
  return `${orgPath(slug)}/practice`;
}

function runPath(slug: string, runId: string): string {
  return `${practicePath(slug)}/runs/${encodeURIComponent(runId)}`;
}

/** `GET status`. A 200 either way; the one call safe to make when the feature may be off. */
export function getPracticeStatus(slug: string): Promise<PracticeStatus> {
  return fetchJson<PracticeStatus>(`${practicePath(slug)}/status`);
}

/** `GET catalog`: the general explanation and every scenario card. */
export function getPracticeCatalog(slug: string): Promise<PracticeCatalog> {
  return fetchJson<PracticeCatalog>(`${practicePath(slug)}/catalog`);
}

/**
 * `POST runs`. 201 answers the run in state `preparing`. The two refusals a
 * person can act on (409 already running, 503 at capacity) are thrown as a
 * `PracticeStartError` with their kind, because a 409's body is data (the
 * running demo), which `fetchJson` would reduce to a message.
 */
export async function startPracticeRun(slug: string, scenario: string): Promise<RunView> {
  const res = await fetchResponse(`${practicePath(slug)}/runs`, { method: 'POST', body: { scenario } });
  if (res.ok) return (await res.json()) as RunView;
  if (res.status === 409) {
    const body = (await res.json().catch(() => null)) as { code?: string; current?: RunView } | null;
    if (body?.code === 'already-running') {
      return Promise.reject(
        new PracticeStartError('already-running', 'A demo is already in progress.', body.current ?? null),
      );
    }
    throw new PracticeStartError('other', 'The demo could not be started.');
  }
  if (res.status === 503) {
    throw new PracticeStartError('at-capacity', 'All demo sandboxes are in use.');
  }
  throw new PracticeStartError('other', await parseError(res));
}

/** `GET runs/:id`. */
export function getPracticeRun(slug: string, runId: string): Promise<RunView> {
  return fetchJson<RunView>(runPath(slug, runId));
}

/** `GET runs/by-incident/:incidentId`: the room's guide card. Includes ended runs; 404 when there is none. */
export function getPracticeRunByIncident(slug: string, incidentId: string): Promise<RunView> {
  return fetchJson<RunView>(`${practicePath(slug)}/runs/by-incident/${encodeURIComponent(incidentId)}`);
}

/** `POST runs/:id/hints/next`: the run with one more hint opened, for everyone in the demo. */
export function openNextHint(slug: string, runId: string): Promise<RunView> {
  return fetchJson<RunView>(`${runPath(slug, runId)}/hints/next`, { method: 'POST', body: {} });
}

/** `POST runs/:id/end`: 204. */
export function endPracticeRun(slug: string, runId: string): Promise<void> {
  return fetchVoid(`${runPath(slug, runId)}/end`, { method: 'POST', body: {} });
}

/**
 * A person's own join link for their coding agent. Not part of `RunView`:
 * a link works once and acts as whoever created it, so each person asks for
 * theirs through the room's existing share-link route.
 */
export function createMyAgentLink(slug: string, incidentId: string): Promise<AgentShareLink> {
  return warroomApi.createAgentShareLink(slug, incidentId);
}

export type AgentShareLink = warroomApi.AgentShareLink;
