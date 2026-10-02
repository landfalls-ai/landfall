// PracticeGuideCard: the demo's guide, inside the demo room
// (specs/20261002-124029-practice-rooms, User Story 4). A card on the room's
// canvas, where the older first-run wizard sits: the briefing, guided steps
// for an easy scenario, hints, how to reach the sandbox, the system's vitals,
// the debrief once the system has recovered or the demo has ended, and End.
//
// `WarRoomPage` mounts it only when the room's own timeline says it is a demo
// (`demo.marked` with a `practice` payload, see `isPracticeRoom`), so an
// ordinary room makes no request for it.
//
// The cause of the incident appears in exactly one place: the Debrief
// section, which the server sends only once the run is solved or ended.
import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@landfall/warroom-ui';
import {
  getPracticeRunByIncident,
  openNextHint,
  type GuidedStep,
  type PracticeDebrief,
  type PracticeVital,
  type RunView,
} from './api';
import { practiceRunByIncidentKey, practiceStatusKey } from './keys';
import { AgentLinkBox, CopyField, DemoPill, EndDemoControl, LevelPill } from './parts';
import './practice.css';

const REFRESH_MS = 20_000;

/**
 * Is this room a demo room of this feature? True when its timeline holds a
 * `demo.marked` event whose payload carries a `practice` object. The older
 * first-run demo marks its room with the same event type and no such object.
 */
export function isPracticeRoom(
  events: ReadonlyArray<{ type?: string; payload?: Record<string, unknown> | null }>,
): boolean {
  return events.some((e) => {
    if (e.type !== 'demo.marked') return false;
    const practice = e.payload?.['practice'];
    return typeof practice === 'object' && practice !== null;
  });
}

// ---- which guided steps this person has ticked: theirs alone, kept locally ----

const ticksKey = (runId: string): string => `landfall.practice.steps.${runId}`;

export function readTicks(runId: string): number[] {
  try {
    const raw = window.localStorage.getItem(ticksKey(runId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((n): n is number => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
}

export function writeTicks(runId: string, ticks: number[]): void {
  try {
    window.localStorage.setItem(ticksKey(runId), JSON.stringify(ticks));
  } catch {
    /* storage unavailable: the ticks last for this visit only */
  }
}

export function PracticeGuideCard({ slug, incidentId }: { slug: string; incidentId: string }): React.ReactElement | null {
  const queryClient = useQueryClient();
  const key = practiceRunByIncidentKey(slug, incidentId);
  const runQuery = useQuery({
    queryKey: key,
    queryFn: () => getPracticeRunByIncident(slug, incidentId),
    retry: false,
    refetchOnWindowFocus: false,
    // Vitals, hints a colleague opened and the debrief arrive by this refresh.
    refetchInterval: (query) => (query.state.data?.state === 'running' ? REFRESH_MS : false),
  });
  const [open, setOpen] = React.useState(true);
  const bodyId = React.useId();

  const run = runQuery.data;
  // No run for this room (or the feature is off): the room stands on its own.
  if (!run) return null;

  const setRun = (next: RunView): void => {
    queryClient.setQueryData(key, next);
  };
  const ended = run.state === 'ended' || run.state === 'failed';
  const solved = run.solvedAt !== null;

  return (
    <section className="pr-guide" aria-label="Demo guide" data-testid="practice-guide">
      <header className="pr-guide-head">
        <div className="pr-guide-id">
          <DemoPill />
          <h3 className="pr-guide-title">{run.scenario.title}</h3>
          <LevelPill level={run.scenario.level} guided={run.scenario.guided} />
          {solved && !ended && <span className="pr-pill pr-pill--good">Solved</span>}
          {ended && <span className="pr-pill">Ended</span>}
        </div>
        <button
          type="button"
          className="pr-guide-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          data-testid="practice-guide-toggle"
        >
          {open ? 'Hide the guide' : 'Show the guide'}
        </button>
      </header>

      {open && (
        <div className="pr-guide-body" id={bodyId}>
          {ended && (
            <p className="pr-notice" role="status" data-testid="practice-guide-ended">
              This demo has ended. Its sandbox has been removed, and this room is kept as a record.
            </p>
          )}

          {/* Once there is a debrief it takes the briefing's place at the top. */}
          {run.debrief ? (
            <Debrief debrief={run.debrief} solved={solved} />
          ) : (
            run.briefing.length > 0 && (
              <section className="pr-gsec" aria-labelledby={`${bodyId}-brief`} data-testid="practice-briefing">
                <h4 className="pr-h4" id={`${bodyId}-brief`}>
                  Briefing
                </h4>
                <div className="pr-prose">
                  {run.briefing.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              </section>
            )
          )}

          {!ended && (
            <div className="pr-guide-cols">
              <div className="pr-guide-col">
                {run.scenario.guided && run.guidedSteps.length > 0 && (
                  <GuidedSteps runId={run.id} steps={run.guidedSteps} headingId={`${bodyId}-steps`} />
                )}
                <Hints slug={slug} run={run} onRun={setRun} headingId={`${bodyId}-hints`} />
              </div>
              <div className="pr-guide-col">
                <section className="pr-gsec" aria-labelledby={`${bodyId}-sandbox`} data-testid="practice-guide-sandbox">
                  <h4 className="pr-h4" id={`${bodyId}-sandbox`}>
                    Sandbox
                  </h4>
                  {run.sandbox && (
                    <>
                      <p className="pr-note">
                        From your terminal: paste this once. Your terminal, and any agent you start from it, can then
                        reach this demo's sandbox and nothing real.
                      </p>
                      <CopyField
                        label="Sandbox access"
                        value={run.sandbox.envBlock}
                        block
                        code
                        testId="practice-guide-env"
                        hideLabel
                      />
                    </>
                  )}
                  <h5 className="pr-h5">Your coding agent</h5>
                  <AgentLinkBox slug={slug} incidentId={incidentId} buttonLabel="Create my agent link" />
                </section>
                {run.vitals.length > 0 && <Vitals vitals={run.vitals} headingId={`${bodyId}-vitals`} />}
              </div>
            </div>
          )}

          {ended && run.hints.opened.length > 0 && (
            <section className="pr-gsec" aria-labelledby={`${bodyId}-hints-used`}>
              <h4 className="pr-h4" id={`${bodyId}-hints-used`}>
                Hints you opened
              </h4>
              <HintList hints={run.hints.opened} />
            </section>
          )}

          {!ended && (
            <footer className="pr-guide-foot">
              <EndDemoControl
                slug={slug}
                runId={run.id}
                onEnded={() => {
                  void runQuery.refetch();
                  void queryClient.invalidateQueries({ queryKey: practiceStatusKey(slug) });
                }}
              />
            </footer>
          )}
        </div>
      )}
    </section>
  );
}

function GuidedSteps({
  runId,
  steps,
  headingId,
}: {
  runId: string;
  steps: GuidedStep[];
  headingId: string;
}): React.ReactElement {
  const [ticks, setTicks] = React.useState<number[]>(() => readTicks(runId));
  const toggle = (i: number): void => {
    setTicks((prev) => {
      const next = prev.includes(i) ? prev.filter((n) => n !== i) : [...prev, i].sort((a, b) => a - b);
      writeTicks(runId, next);
      return next;
    });
  };
  const done = steps.filter((_, i) => ticks.includes(i)).length;
  return (
    <section className="pr-gsec" aria-labelledby={headingId} data-testid="practice-steps">
      <h4 className="pr-h4" id={headingId}>
        Guided steps{' '}
        <span className="pr-count">
          {done} of {steps.length} done
        </span>
      </h4>
      <p className="pr-note">Tick a step when you have done it. The ticks are yours and stay on this device.</p>
      <ol className="pr-gsteps">
        {steps.map((step, i) => {
          const ticked = ticks.includes(i);
          const id = `${headingId}-${i}`;
          return (
            <li key={i} className={`pr-gstep${ticked ? ' pr-gstep--done' : ''}`} data-testid={`practice-step-${i}`}>
              <label className="pr-gstep-head" htmlFor={id}>
                <input
                  id={id}
                  type="checkbox"
                  checked={ticked}
                  onChange={() => toggle(i)}
                  data-testid={`practice-step-tick-${i}`}
                />
                <span className="pr-gstep-n">Step {i + 1}</span>
                <span className="pr-gstep-title">{step.title}</span>
              </label>
              <p className="pr-gstep-do">{step.do}</p>
              {step.prompt && (
                <CopyField label={`Prompt for Beacon, step ${i + 1}`} value={step.prompt} block hideLabel testId={`practice-step-prompt-${i}`} />
              )}
              <p className="pr-gstep-why">
                <b>Why.</b> {step.why}
              </p>
              {step.notice && (
                <p className="pr-gstep-notice">
                  <b>Notice.</b> {step.notice}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function HintList({ hints }: { hints: string[] }): React.ReactElement {
  return (
    <ol className="pr-hints" data-testid="practice-hints-opened">
      {hints.map((hint, i) => (
        <li key={i} className="pr-hint">
          <b>Hint {i + 1}.</b> {hint}
        </li>
      ))}
    </ol>
  );
}

function Hints({
  slug,
  run,
  onRun,
  headingId,
}: {
  slug: string;
  run: RunView;
  onRun: (run: RunView) => void;
  headingId: string;
}): React.ReactElement | null {
  const [opening, setOpening] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    // StrictMode mounts, cleans up and mounts again in development. Without this
    // reset the flag stays false and every async result is dropped.
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { opened, total } = run.hints;
  if (total === 0 && opened.length === 0) return null;
  const left = opened.length < total;

  const next = async (): Promise<void> => {
    if (opening) return;
    setOpening(true);
    setFailed(false);
    try {
      const updated = await openNextHint(slug, run.id);
      onRun(updated);
    } catch {
      if (alive.current) setFailed(true);
    } finally {
      if (alive.current) setOpening(false);
    }
  };

  return (
    <section className="pr-gsec" aria-labelledby={headingId} data-testid="practice-hints">
      <h4 className="pr-h4" id={headingId}>
        Hints
      </h4>
      <p className="pr-note">
        A hint asks a question that points at evidence. Everyone in the demo sees a hint once it is opened.
      </p>
      {opened.length > 0 && <HintList hints={opened} />}
      {left ? (
        <div>
          <Button small variant="outline" onClick={() => void next()} disabled={opening} data-testid="practice-next-hint">
            {opening ? 'Opening' : `Show the next hint (${opened.length + 1} of ${total})`}
          </Button>
        </div>
      ) : (
        <p className="pr-note" data-testid="practice-hints-all">
          All {total} hints are open.
        </p>
      )}
      {failed && (
        <p className="pr-error" role="alert">
          The hint could not be opened. Try again.
        </p>
      )}
    </section>
  );
}

function Vitals({ vitals, headingId }: { vitals: PracticeVital[]; headingId: string }): React.ReactElement {
  return (
    <section className="pr-gsec" aria-labelledby={headingId} data-testid="practice-vitals">
      <h4 className="pr-h4" id={headingId}>
        Vitals
      </h4>
      <dl className="pr-vitals">
        {vitals.map((v) => (
          <div key={v.label} className={`pr-vital${v.tone ? ` pr-vital--${v.tone}` : ''}`} data-tone={v.tone ?? 'none'}>
            <dt>{v.label}</dt>
            <dd>{v.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Debrief({ debrief, solved }: { debrief: PracticeDebrief; solved: boolean }): React.ReactElement {
  return (
    <section className="pr-gsec pr-debrief" aria-label="Debrief" data-testid="practice-debrief">
      <h4 className="pr-h4">Debrief</h4>
      <p className="pr-note">
        {solved ? 'The system has recovered. Here is what was going on.' : 'The demo ended before the system recovered. Here is what was going on.'}
      </p>
      <div className="pr-debrief-grid">
        <div className="pr-cause">
          <span className="ds-label">What was really wrong</span>
          <b>{debrief.cause.title}</b>
          <p>{debrief.cause.detail}</p>
        </div>
        <div className="pr-cause">
          <span className="ds-label">The fix</span>
          <b>{debrief.fix.title}</b>
          <p>{debrief.fix.detail}</p>
        </div>
      </div>
      {debrief.falseLeads.length > 0 && (
        <>
          <h5 className="pr-h5">False leads</h5>
          <ul className="pr-list">
            {debrief.falseLeads.map((lead) => (
              <li key={lead.title}>
                <b>{lead.title}</b> {lead.detail}
              </li>
            ))}
          </ul>
        </>
      )}
      {debrief.takeaways.length > 0 && (
        <>
          <h5 className="pr-h5">What to take away</h5>
          <ul className="pr-list">
            {debrief.takeaways.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
