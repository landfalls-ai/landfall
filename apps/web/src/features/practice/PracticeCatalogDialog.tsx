// PracticeCatalogDialog: the Demo sandbox, opened from the Incidents page
// (specs/20261002-124029-practice-rooms, operator revision 4: no destination
// of its own in the side menu; "somewhere in the incident tab, the ability to
// click on demo", then "a list with all the incidents that can be created",
// "a general explanation what is going to happen", and once started "a link
// should be provided to the investigators").
//
// One sheet, four views:
//   list      what will happen, the demo in progress (if any), filters, cards
//   scenario  one card's detail and "Start this scenario"
//   progress  the run being prepared, read from the server every two seconds
//   ready     everything an investigator needs, each with a Copy button
// A failed start shows what the server said and "Try again".
//
// Nothing here reveals a scenario's cause: the catalog response carries only
// the premise, and the debrief lives on the room's guide card.
import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, LinkButton } from '@landfall/warroom-ui';
import { href } from '../../app/routes';
import {
  PracticeStartError,
  getPracticeCatalog,
  startPracticeRun,
  type RunView,
  type ScenarioCard,
} from './api';
import {
  LEVELS,
  NO_FILTERS,
  distinct,
  filterScenarios,
  groupByLevel,
  guideLabel,
  hasFilters,
  levelLabel,
  peopleLabel,
  startedAgo,
  type CatalogFilters,
} from './catalog';
import { orgIncidentsKey, practiceCatalogKey } from './keys';
import { AgentLinkBox, CopyField, DemoPill, EndDemoControl, LevelPill } from './parts';
import { PracticeSheet } from './PracticeSheet';
import { useRunPolling } from './useRunPolling';
import './practice.css';

/** The four things the server does between Start and a room you can open. */
export const PREPARING_STEPS = [
  "Building your team's sandbox",
  "Loading the incident's resources",
  'Raising the alert and opening the room',
  'Starting the investigation',
] as const;

export const AT_CAPACITY_MESSAGE = 'All demo sandboxes are in use. Try again in a few minutes.';
export const ALREADY_RUNNING_MESSAGE =
  'A demo is already in progress in your organization. One runs at a time, and you can join it.';

type View = { name: 'list' } | { name: 'scenario'; key: string } | { name: 'run' };

export function PracticeCatalogDialog({
  slug,
  current,
  onClose,
  onRunChange,
}: {
  slug: string;
  /** The organization's demo in `preparing` or `running`, from `status`. */
  current: RunView | null;
  onClose: () => void;
  /** The organization's demo changed (started, became ready, failed, ended). */
  onRunChange: (run: RunView | null) => void;
}): React.ReactElement {
  const queryClient = useQueryClient();
  const catalogQuery = useQuery({
    queryKey: practiceCatalogKey(slug),
    queryFn: () => getPracticeCatalog(slug),
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const [view, setView] = React.useState<View>({ name: 'list' });
  const [filters, setFilters] = React.useState<CatalogFilters>(NO_FILTERS);
  /** The run this dialog is following: the one just started, or the one in progress. */
  const [tracked, setTracked] = React.useState<RunView | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [startError, setStartError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const alive = React.useRef(true);
  React.useEffect(() => {
    // StrictMode mounts, cleans up and mounts again in development. Without this
    // reset the flag stays false and every async result is dropped.
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const runChanged = React.useRef(onRunChange);
  runChanged.current = onRunChange;

  const onPolled = React.useCallback(
    (next: RunView): void => {
      setTracked(next);
      if (next.state === 'running') {
        runChanged.current(next);
        // The new room belongs in the list behind this sheet.
        void queryClient.invalidateQueries({ queryKey: orgIncidentsKey(slug) });
      } else if (next.state !== 'preparing') {
        runChanged.current(null);
      }
    },
    [queryClient, slug],
  );
  const polling = useRunPolling(slug, view.name === 'run' ? tracked : null, onPolled);

  // Move focus to the view's own heading when the view changes, so a screen
  // reader announces where the person now is.
  const headingRef = React.useRef<HTMLHeadingElement | null>(null);
  const firstView = React.useRef(true);
  const viewKey = view.name === 'scenario' ? `scenario:${view.key}` : view.name === 'run' ? `run:${tracked?.state}` : 'list';
  React.useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    headingRef.current?.focus?.();
  }, [viewKey]);

  const start = async (scenario: ScenarioCard): Promise<void> => {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    setNotice(null);
    try {
      const run = await startPracticeRun(slug, scenario.key);
      if (!alive.current) return;
      setTracked(run);
      setView({ name: 'run' });
      runChanged.current(run.state === 'preparing' || run.state === 'running' ? run : null);
    } catch (err) {
      if (!alive.current) return;
      if (err instanceof PracticeStartError && err.kind === 'already-running') {
        // Someone else got there first: show their demo and the way in.
        if (err.current) runChanged.current(err.current);
        setTracked(null);
        setNotice(ALREADY_RUNNING_MESSAGE);
        setView({ name: 'list' });
      } else if (err instanceof PracticeStartError && err.kind === 'at-capacity') {
        setStartError(AT_CAPACITY_MESSAGE);
      } else {
        setStartError('The demo could not be started. Try again in a moment.');
      }
    } finally {
      if (alive.current) setStarting(false);
    }
  };

  const scenarios = catalogQuery.data?.scenarios ?? [];
  const selected = view.name === 'scenario' ? scenarios.find((s) => s.key === view.key) ?? null : null;

  return (
    <PracticeSheet title="Demo" onClose={onClose} testId="practice-catalog">
      {view.name === 'run' && tracked ? (
        <RunView_
          slug={slug}
          run={tracked}
          timedOut={polling.timedOut}
          onCheckAgain={polling.retry}
          starting={starting}
          startError={startError}
          onTryAgain={() => void start(tracked.scenario)}
          onBack={() => {
            setStartError(null);
            setView({ name: 'list' });
          }}
          headingRef={headingRef}
        />
      ) : selected ? (
        <ScenarioDetail
          scenario={selected}
          current={current}
          starting={starting}
          startError={startError}
          onStart={() => void start(selected)}
          onBack={() => {
            setStartError(null);
            setView({ name: 'list' });
          }}
          headingRef={headingRef}
        />
      ) : (
        <>
          <section className="pr-section" aria-labelledby="pr-what-h">
            <h3 id="pr-what-h" className="pr-h" ref={headingRef} tabIndex={-1}>
              What will happen
            </h3>
            {catalogQuery.data && (
              <div className="pr-prose" data-testid="practice-explanation">
                {catalogQuery.data.explanation.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            )}
          </section>

          {notice && (
            <p className="pr-notice" role="status" data-testid="practice-notice">
              {notice}
            </p>
          )}

          {current && (
            <InProgressBanner
              slug={slug}
              run={current}
              onShowProgress={() => {
                setTracked(current);
                setView({ name: 'run' });
              }}
              onEnded={() => {
                setNotice(null);
                runChanged.current(null);
              }}
            />
          )}

          {catalogQuery.isLoading && (
            <p className="pr-note" role="status">
              Loading the scenarios
            </p>
          )}
          {catalogQuery.isError && (
            <div className="pr-notice pr-notice--bad" role="alert">
              The demo scenarios could not be loaded.{' '}
              <Button small variant="outline" onClick={() => void catalogQuery.refetch()}>
                Try again
              </Button>
            </div>
          )}

          {catalogQuery.data && (
            <ScenarioList
              scenarios={scenarios}
              filters={filters}
              onFilters={setFilters}
              onOpen={(key) => {
                setStartError(null);
                setView({ name: 'scenario', key });
              }}
            />
          )}
        </>
      )}
    </PracticeSheet>
  );
}

// ---- the demo in progress ---------------------------------------------------

function InProgressBanner({
  slug,
  run,
  onShowProgress,
  onEnded,
}: {
  slug: string;
  run: RunView;
  onShowProgress: () => void;
  onEnded: () => void;
}): React.ReactElement {
  const ready = run.state === 'running' && run.incidentId !== null;
  return (
    <section className="pr-banner" aria-label="Demo in progress" data-testid="practice-in-progress">
      <div className="pr-banner-what">
        <DemoPill>Demo in progress</DemoPill>
        <span>
          <b>{run.scenario.title}</b>, started by {run.startedBy.name} {startedAgo(run.startedAt)}
          {ready ? '' : '. It is still being set up'}
        </span>
      </div>
      <div className="pr-banner-actions">
        {ready ? (
          <LinkButton small variant="primary" href={href.warroom(slug, run.incidentId!)} data-testid="practice-banner-open">
            Open the room
          </LinkButton>
        ) : (
          <Button small variant="primary" onClick={onShowProgress} data-testid="practice-banner-progress">
            Show progress
          </Button>
        )}
        <EndDemoControl slug={slug} runId={run.id} onEnded={onEnded} />
      </div>
    </section>
  );
}

// ---- the list ---------------------------------------------------------------

function FilterGroup<T extends string>({
  label,
  values,
  active,
  render,
  onToggle,
}: {
  label: string;
  values: T[];
  active: T | null;
  render: (v: T) => string;
  onToggle: (v: T) => void;
}): React.ReactElement {
  return (
    <div className="pr-fgroup" role="group" aria-label={label}>
      <span className="pr-fgroup-label">{label}</span>
      <div className="pr-fgroup-chips">
        {values.map((v) => (
          <button
            key={v}
            type="button"
            className="pr-chip"
            aria-pressed={active === v}
            onClick={() => onToggle(v)}
            data-testid={`practice-filter-${label.toLowerCase().replace(/\s+/g, '-')}-${v}`}
          >
            {render(v)}
          </button>
        ))}
      </div>
    </div>
  );
}

function ScenarioList({
  scenarios,
  filters,
  onFilters,
  onOpen,
}: {
  scenarios: ScenarioCard[];
  filters: CatalogFilters;
  onFilters: (f: CatalogFilters) => void;
  onOpen: (key: string) => void;
}): React.ReactElement {
  const shown = filterScenarios(scenarios, filters);
  const groups = groupByLevel(shown);
  return (
    <section className="pr-section" aria-labelledby="pr-pick-h">
      <h3 id="pr-pick-h" className="pr-h">
        Choose a scenario
      </h3>
      <div className="pr-filters" data-testid="practice-filters">
        <FilterGroup
          label="Level"
          values={LEVELS.map((l) => l.id)}
          active={filters.level}
          render={levelLabel}
          onToggle={(v) => onFilters({ ...filters, level: filters.level === v ? null : v })}
        />
        <FilterGroup
          label="Kind of incident"
          values={distinct(scenarios, 'kind')}
          active={filters.kind}
          render={(v) => v}
          onToggle={(v) => onFilters({ ...filters, kind: filters.kind === v ? null : v })}
        />
        <FilterGroup
          label="Alert source"
          values={distinct(scenarios, 'alertSource')}
          active={filters.alertSource}
          render={(v) => v}
          onToggle={(v) => onFilters({ ...filters, alertSource: filters.alertSource === v ? null : v })}
        />
        {hasFilters(filters) && (
          <div>
            <Button small variant="ghost" onClick={() => onFilters(NO_FILTERS)} data-testid="practice-filters-clear">
              Clear filters
            </Button>
          </div>
        )}
      </div>

      {groups.length === 0 && (
        <p className="pr-note" data-testid="practice-no-match">
          No scenario matches these filters.
        </p>
      )}
      {groups.map(({ level, scenarios: list }) => (
        <div key={level.id} className="pr-level" data-testid={`practice-level-${level.id}`}>
          <div className="pr-level-head">
            <h4 className="pr-level-title">{level.label}</h4>
            <span className="pr-level-blurb">{level.blurb}</span>
          </div>
          <ul className="pr-grid">
            {list.map((s) => (
              <li key={s.key}>
                <ScenarioCardView scenario={s} onOpen={() => onOpen(s.key)} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function CardBody({ scenario }: { scenario: ScenarioCard }): React.ReactElement {
  return (
    <>
      <span className="pr-card-meta">
        <LevelPill level={scenario.level} />
        <span className="pr-pill">{scenario.kind}</span>
        <span className="pr-pill">{scenario.alertSource}</span>
        {!scenario.available && <span className="pr-pill pr-pill--soon">Coming soon</span>}
      </span>
      <span className="pr-card-title">{scenario.title}</span>
      <span className="pr-card-premise">{scenario.premise}</span>
      <span className="pr-card-facts">
        <span>{scenario.minutes} min</span>
        <span>{peopleLabel(scenario.people)}</span>
        {scenario.guided && <span>Guided</span>}
      </span>
    </>
  );
}

function ScenarioCardView({ scenario, onOpen }: { scenario: ScenarioCard; onOpen: () => void }): React.ReactElement {
  // A scenario that is not built yet is shown, and is not a control: there is
  // nothing to press, so there is nothing to start.
  if (!scenario.available) {
    return (
      <div className="pr-card pr-card--soon" aria-disabled="true" data-testid={`practice-card-${scenario.key}`}>
        <CardBody scenario={scenario} />
      </div>
    );
  }
  return (
    <button type="button" className="pr-card" onClick={onOpen} data-testid={`practice-card-${scenario.key}`}>
      <CardBody scenario={scenario} />
    </button>
  );
}

// ---- one scenario -----------------------------------------------------------

function ScenarioDetail({
  scenario,
  current,
  starting,
  startError,
  onStart,
  onBack,
  headingRef,
}: {
  scenario: ScenarioCard;
  current: RunView | null;
  starting: boolean;
  startError: string | null;
  onStart: () => void;
  onBack: () => void;
  headingRef: React.RefObject<HTMLHeadingElement>;
}): React.ReactElement {
  const blocked = current !== null;
  return (
    <div className="pr-detail" data-testid="practice-scenario">
      <div>
        <Button small variant="outline" onClick={onBack} data-testid="practice-back">
          Back to all scenarios
        </Button>
      </div>
      <div className="pr-two">
        <section className="pr-panel">
          <span className="pr-card-meta">
            <LevelPill level={scenario.level} guided={scenario.guided} />
            <span className="pr-pill">{scenario.kind}</span>
            <span className="pr-pill">{scenario.alertSource}</span>
          </span>
          <h3 className="pr-detail-title" ref={headingRef} tabIndex={-1}>
            {scenario.title}
          </h3>
          <p className="pr-detail-premise">{scenario.premise}</p>
          {scenario.exercises.length > 0 && (
            <>
              <h4 className="pr-h4">What you will learn</h4>
              <ul className="pr-list">
                {scenario.exercises.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
        </section>
        <section className="pr-panel">
          <dl className="pr-kv">
            <dt>Takes</dt>
            <dd>About {scenario.minutes} minutes</dd>
            <dt>People</dt>
            <dd>{scenario.people}</dd>
            <dt>What you need</dt>
            <dd>{scenario.needs}</dd>
            <dt>Guide</dt>
            <dd>{guideLabel(scenario.guided)}</dd>
            <dt>Opens with</dt>
            <dd>{scenario.alertSource}</dd>
          </dl>
          <Button
            variant="primary"
            className="pr-start"
            onClick={onStart}
            disabled={blocked || !scenario.available} busy={starting}
            data-testid="practice-start"
          >
            {starting ? 'Starting' : 'Start this scenario'}
          </Button>
          {startError && (
            <p className="pr-error" role="alert" data-testid="practice-start-error">
              {startError}
            </p>
          )}
          <p className="pr-note">
            {blocked
              ? 'A demo is already in progress. Join it from the list, or end it before you start another.'
              : 'One demo runs per organization at a time. Everyone in your organization can join it.'}
          </p>
        </section>
      </div>
    </div>
  );
}

// ---- a run: being prepared, ready, or failed ---------------------------------

/** How far the preparation has verifiably come: nothing is ticked on a timer. */
function stepStates(run: RunView): Array<'done' | 'now' | 'todo'> {
  if (run.state === 'running') return ['done', 'done', 'done', 'done'];
  // The room exists once the run carries its incident; only the investigation is left.
  if (run.incidentId) return ['done', 'done', 'done', 'now'];
  return ['now', 'todo', 'todo', 'todo'];
}

function RunView_({
  slug,
  run,
  timedOut,
  onCheckAgain,
  starting,
  startError,
  onTryAgain,
  onBack,
  headingRef,
}: {
  slug: string;
  run: RunView;
  timedOut: boolean;
  onCheckAgain: () => void;
  starting: boolean;
  startError: string | null;
  onTryAgain: () => void;
  onBack: () => void;
  headingRef: React.RefObject<HTMLHeadingElement>;
}): React.ReactElement {
  if (run.state === 'failed' || run.state === 'ended') {
    const failed = run.state === 'failed';
    return (
      <div className="pr-run" data-testid="practice-failed">
        <h3 className="pr-run-title" ref={headingRef} tabIndex={-1}>
          {failed ? 'The demo could not be started' : 'This demo has ended'}
        </h3>
        <p className="pr-notice pr-notice--bad" role="alert" data-testid="practice-failure">
          {failed
            ? (run.failure ?? 'Something went wrong while the sandbox was being built. Nothing was left behind.')
            : 'It was ended before it was ready.'}
        </p>
        {startError && (
          <p className="pr-error" role="alert" data-testid="practice-start-error">
            {startError}
          </p>
        )}
        <div className="pr-row">
          <Button variant="primary" onClick={onTryAgain} busy={starting} data-testid="practice-try-again">
            {starting ? 'Starting' : 'Try again'}
          </Button>
          <Button variant="outline" onClick={onBack}>
            Back to all scenarios
          </Button>
        </div>
      </div>
    );
  }

  if (run.state === 'preparing') {
    const states = stepStates(run);
    return (
      <div className="pr-run" data-testid="practice-preparing">
        <h3 className="pr-run-title" ref={headingRef} tabIndex={-1}>
          Starting {run.scenario.title}
        </h3>
        <p className="pr-note">This usually takes less than a minute. You can leave this open.</p>
        <ol className="pr-steps" aria-label="What is being prepared">
          {PREPARING_STEPS.map((label, i) => (
            <li key={label} className={`pr-step pr-step--${states[i]}`} data-state={states[i]}>
              <span className="pr-step-mark" aria-hidden="true" />
              <span>{label}</span>
              <span className="pr-sr">{states[i] === 'done' ? ' (done)' : states[i] === 'now' ? ' (in progress)' : ''}</span>
            </li>
          ))}
        </ol>
        {timedOut ? (
          <div className="pr-notice pr-notice--bad" role="alert" data-testid="practice-timeout">
            This is taking longer than it should. The demo may still be starting.{' '}
            <Button small variant="outline" onClick={onCheckAgain} data-testid="practice-check-again">
              Check again
            </Button>
          </div>
        ) : (
          <div className="pr-bar" role="progressbar" aria-label="Preparing the demo" />
        )}
      </div>
    );
  }

  // running
  return (
    <div className="pr-run" data-testid="practice-ready">
      <div className="pr-ready-head">
        <div>
          <h3 className="pr-run-title" ref={headingRef} tabIndex={-1}>
            Your demo is ready
          </h3>
          <p className="pr-ready-sub">
            <LevelPill level={run.scenario.level} guided={run.scenario.guided} /> <b>{run.scenario.title}</b>
            {run.incidentDisplayId ? `, room ${run.incidentDisplayId}` : ''}. The alert has fired and the
            investigation has started.
          </p>
        </div>
        {run.incidentId && (
          <LinkButton variant="primary" href={href.warroom(slug, run.incidentId)} data-testid="practice-open-room">
            Open the room
          </LinkButton>
        )}
      </div>

      <div className="pr-ready-grid">
        <section className="pr-panel" aria-labelledby="pr-ready-room">
          <h4 className="pr-h4" id="pr-ready-room">
            The room
          </h4>
          {run.roomUrl && <CopyField label="Room link" value={run.roomUrl} testId="practice-room-link" hideLabel />}
          <p className="pr-note">Send the room link to colleagues in your organization so they can join you.</p>
        </section>

        <section className="pr-panel" aria-labelledby="pr-ready-agent">
          <h4 className="pr-h4" id="pr-ready-agent">
            Join link for your coding agent
          </h4>
          {run.incidentId && <AgentLinkBox slug={slug} incidentId={run.incidentId} />}
        </section>

        {run.sandbox && (
          <section className="pr-panel pr-panel--wide" aria-labelledby="pr-ready-term">
            <h4 className="pr-h4" id="pr-ready-term">
              From your terminal
            </h4>
            <p className="pr-note">
              Paste this once. Your terminal, and any agent you start from it, can then reach this demo's sandbox and
              nothing real.
            </p>
            <CopyField label="Sandbox access" value={run.sandbox.envBlock} block code testId="practice-env" hideLabel />
          </section>
        )}
      </div>
    </div>
  );
}
