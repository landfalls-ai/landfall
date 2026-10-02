// practice-view.ts — Demo sandbox: a stored run as the REST contract shows it
// (`specs/20261002-124029-practice-rooms/contracts/rest.md`, `PracticeRunView`).
// Pure: everything it needs is handed in, so the shape is testable on its own.
import { practice } from '@landfall/simulation';
import type {
  PracticeDebrief,
  PracticeRunState,
  PracticeRunView,
  PracticeSandboxAccess,
  PracticeScenarioCard,
  PracticeVital,
} from '@landfall/contracts';

/** The columns of a `practice_runs` row the view reads. */
export interface PracticeRunRow {
  id: string;
  tenantId: string;
  scenarioKey: string;
  state: string;
  failure: string | null;
  incidentId: string | null;
  sandboxAccountId: string;
  bucket: string;
  connectionId: string;
  engineState: unknown;
  hintsOpened: number;
  startedBy: string;
  startedAt: Date;
  lastActivityAt: Date;
  solvedAt: Date | null;
  endedAt: Date | null;
  endReason: string | null;
}

export interface RunViewContext {
  slug: string;
  /** The web app's base URL (`WEB_BASE_URL`). */
  webBaseUrl: string;
  /** Who started the run, as the room would name them. */
  startedByName: string;
  /** The room's display id ("Acme 172"), once the room exists. */
  incidentDisplayId: string | null;
  /** How a person reaches this run's sandbox (the public address). */
  access: practice.SandboxAccess;
  now: number;
}

const RUN_STATES: readonly string[] = ['preparing', 'running', 'ended', 'failed'];

/** A card for a run whose scenario has since left the catalog: honest, and not startable. */
function retiredCard(key: string): PracticeScenarioCard {
  return {
    key,
    title: key,
    premise: 'This scenario is no longer in the catalog.',
    level: 'medium',
    kind: 'Retired',
    alertSource: 'CloudWatch alarm',
    minutes: 0,
    people: '1',
    needs: '',
    exercises: [],
    guided: false,
    available: false,
  };
}

/** The room's URL in the web app: the same deep link every other surface uses. */
export function roomUrl(webBaseUrl: string, slug: string, incidentId: string): string {
  return `${webBaseUrl.replace(/\/$/, '')}/?warroom=1&slug=${encodeURIComponent(slug)}&incident=${encodeURIComponent(incidentId)}`;
}

/** Four `export …` lines: a terminal that pastes them, and any agent started from it, reaches this sandbox and nothing real. */
export function envBlock(access: practice.SandboxAccess): string {
  return [
    `export AWS_ENDPOINT_URL=${access.endpoint}`,
    `export AWS_ACCESS_KEY_ID=${access.accessKeyId}`,
    `export AWS_SECRET_ACCESS_KEY=${access.secretAccessKey}`,
    `export AWS_DEFAULT_REGION=${access.region}`,
  ].join('\n');
}

function sandboxOf(access: practice.SandboxAccess): PracticeSandboxAccess {
  return { endpoint: access.endpoint, region: access.region, accessKeyId: access.accessKeyId, secretAccessKey: 'test', envBlock: envBlock({ ...access, secretAccessKey: 'test' }) };
}

const TONES: Record<practice.Tone, NonNullable<PracticeVital['tone']>> = { good: 'good', warning: 'warn', critical: 'bad' };

/** One cause or fix as the contract wants it: a title and a detail. Several are folded into one, in order. */
function fold(items: ReadonlyArray<{ title: string; detail: string }>, many: (n: number) => string): { title: string; detail: string } {
  if (items.length === 0) return { title: '', detail: '' };
  if (items.length === 1) return { title: items[0].title, detail: items[0].detail };
  return { title: many(items.length), detail: items.map((item) => `${item.title}. ${item.detail}`).join('\n\n') };
}

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five'];
const countWord = (n: number): string => COUNT_WORDS[n] ?? String(n);
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The scenario's debrief in the contract's shape. */
export function toDebrief(debrief: practice.Debrief): PracticeDebrief {
  return {
    cause: fold(debrief.causes, (n) => `${capitalize(countWord(n))} things were wrong, layered`),
    fix: fold(debrief.fixes, (n) => `${capitalize(countWord(n))} fixes, in either order`),
    falseLeads: debrief.falseLeads.map((lead) => ({ title: lead.title, detail: lead.detail })),
    takeaways: [...debrief.followUps],
  };
}

function isState(value: unknown): value is practice.PracticeState {
  return !!value && typeof value === 'object' && (value as { v?: unknown }).v === 1 && typeof (value as { scenario?: unknown }).scenario === 'string';
}

/** The engine state stored on a run, when it is one this scenario wrote. */
export function engineStateOf(run: Pick<PracticeRunRow, 'engineState' | 'scenarioKey'>): practice.PracticeState | null {
  const state = run.engineState;
  return isState(state) && state.scenario === run.scenarioKey ? state : null;
}

export function toRunView(run: PracticeRunRow, ctx: RunViewContext): PracticeRunView {
  const scenario = practice.scenarioByKey(run.scenarioKey);
  const card = scenario?.card ?? practice.cardByKey(run.scenarioKey) ?? retiredCard(run.scenarioKey);
  const state = (RUN_STATES.includes(run.state) ? run.state : 'failed') as PracticeRunState;
  const engineState = engineStateOf(run);
  const running = state === 'running';
  const over = state === 'ended';

  // Live numbers only while the simulation is live: an ended run's model no longer
  // moves, and showing a number computed for "now" would be a number nobody measured.
  let vitals: PracticeVital[] = [];
  let debrief: PracticeDebrief | null = null;
  if (scenario && engineState) {
    try {
      if (running) {
        vitals = scenario.snapshot(engineState, ctx.now).vitals.map((v) => ({ label: v.label, value: v.value, tone: TONES[v.tone] }));
      }
      // The cause is shown only once the system has recovered, or the run has ended.
      if (run.solvedAt !== null || over) {
        debrief = toDebrief(scenario.debrief(engineState, run.endedAt?.getTime() ?? ctx.now));
      }
    } catch {
      // A state this version of the scenario cannot read: the run still renders.
      vitals = [];
      debrief = null;
    }
  }

  const hints = scenario?.hints ?? [];
  const opened = Math.max(0, Math.min(run.hintsOpened, hints.length));
  return {
    id: run.id,
    scenario: { ...card, exercises: [...card.exercises] },
    state,
    failure: state === 'failed' ? (run.failure ?? 'The demo could not be started.') : null,
    startedBy: { id: run.startedBy, name: ctx.startedByName },
    startedAt: run.startedAt.toISOString(),
    solvedAt: run.solvedAt?.toISOString() ?? null,
    endedAt: run.endedAt?.toISOString() ?? null,
    incidentId: run.incidentId,
    incidentDisplayId: run.incidentId ? ctx.incidentDisplayId : null,
    roomUrl: run.incidentId && state !== 'preparing' ? roomUrl(ctx.webBaseUrl, ctx.slug, run.incidentId) : null,
    // The sandbox exists only while the run is live.
    sandbox: running ? sandboxOf(ctx.access) : null,
    briefing: [...(scenario?.briefing ?? [])],
    guidedSteps: (scenario?.guidedSteps ?? []).map((step) => ({ ...step })),
    hints: { opened: hints.slice(0, opened), total: hints.length },
    vitals,
    debrief,
  };
}
