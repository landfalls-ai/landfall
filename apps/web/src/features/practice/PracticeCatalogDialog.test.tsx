// PracticeCatalogDialog.test.tsx: the demo catalog and what happens after Start.
//
// Covers (specs/20261002-124029-practice-rooms, User Story 1 and FR-001 to
// FR-011): the explanation, scenarios grouped by level, the three filters,
// coming-soon cards that cannot be started, the start flow polled from
// `preparing` to `running` with the three things to copy, a failed start, the
// 409 "already running" and the 503 "at capacity" answers, giving up after
// three minutes, and that polling stops when the dialog goes away.
//
// Fake timers throughout: the poll is a two second timer and TanStack Query
// hands results over on a zero-delay one, so `advance(0)` is "let the page
// catch up". `./api` is mocked wholesale (the real client reads `import.meta`).
jest.mock('./api', () => {
  class PracticeStartError extends Error {
    constructor(
      readonly kind: string,
      message: string,
      readonly current: unknown = null,
    ) {
      super(message);
    }
  }
  return {
    PracticeStartError,
    getPracticeStatus: jest.fn(),
    getPracticeCatalog: jest.fn(),
    startPracticeRun: jest.fn(),
    getPracticeRun: jest.fn(),
    getPracticeRunByIncident: jest.fn(),
    openNextHint: jest.fn(),
    endPracticeRun: jest.fn(),
    createMyAgentLink: jest.fn(),
  };
});

import React, { act } from 'react';
import {
  PracticeStartError,
  createMyAgentLink,
  endPracticeRun,
  getPracticeCatalog,
  getPracticeRun,
  startPracticeRun,
  type RunView,
} from './api';
import {
  ALREADY_RUNNING_MESSAGE,
  AT_CAPACITY_MESSAGE,
  PREPARING_STEPS,
  PracticeCatalogDialog,
} from './PracticeCatalogDialog';
import { GIVE_UP_MS, POLL_MS } from './useRunPolling';
import {
  ENV_BLOCK,
  EXPLANATION,
  SCENARIOS,
  byTestId,
  click,
  keyDown,
  mount,
  preparing,
  run,
  settle,
  type HostNode,
  type Mounted,
} from './testing/host';

const catalogMock = getPracticeCatalog as jest.MockedFunction<typeof getPracticeCatalog>;
const startMock = startPracticeRun as jest.MockedFunction<typeof startPracticeRun>;
const runMock = getPracticeRun as jest.MockedFunction<typeof getPracticeRun>;
const endMock = endPracticeRun as jest.MockedFunction<typeof endPracticeRun>;
const linkMock = createMyAgentLink as jest.MockedFunction<typeof createMyAgentLink>;

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
  await settle();
}

let mounted: Mounted | null = null;
const onClose = jest.fn();
const onRunChange = jest.fn();

function dialog(current: RunView | null = null): React.ReactElement {
  return <PracticeCatalogDialog slug="acme" current={current} onClose={onClose} onRunChange={onRunChange} />;
}

async function open(current: RunView | null = null): Promise<HostNode> {
  mounted = await mount(dialog(current));
  await advance(0);
  return mounted.container;
}

/** From the list to the progress view of the easy, available scenario. */
async function startEasy(container: HostNode): Promise<void> {
  await click(byTestId(container, 'practice-card-one-bad-value'));
  await click(byTestId(container, 'practice-start'));
  await advance(0);
}

function cardKeys(level: HostNode | null): string[] {
  return (level?.findAll((n) => (n.getAttribute('data-testid') ?? '').startsWith('practice-card-')) ?? []).map((n) =>
    n.getAttribute('data-testid')!.replace('practice-card-', ''),
  );
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate', 'performance'] });
  jest.setSystemTime(new Date('2026-10-02T10:36:00.000Z'));
  jest.clearAllMocks();
  catalogMock.mockResolvedValue({ explanation: EXPLANATION, scenarios: SCENARIOS });
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  jest.useRealTimers();
});

describe('PracticeCatalogDialog: the catalog', () => {
  it('is a labelled modal dialog', async () => {
    const container = await open();
    const sheet = byTestId(container, 'practice-catalog')!;
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    const labelledBy = sheet.getAttribute('aria-labelledby');
    const title = sheet.find((n) => n.getAttribute('id') === labelledBy);
    expect(title?.textContent).toBe('Demo');
  });

  it('opens with the general explanation of what will happen', async () => {
    const container = await open();
    expect(container.textContent).toContain('What will happen');
    const explanation = byTestId(container, 'practice-explanation')!;
    expect(explanation.findAll((n) => n.tagName === 'P').map((p) => p.textContent)).toEqual(EXPLANATION);
  });

  it('groups the scenarios by level, easy first, each level with its one-line description', async () => {
    const container = await open();
    expect(cardKeys(byTestId(container, 'practice-level-easy'))).toEqual(['one-bad-value', 'expired-overnight']);
    expect(cardKeys(byTestId(container, 'practice-level-medium'))).toEqual(['slow-not-down']);
    expect(cardKeys(byTestId(container, 'practice-level-hard'))).toEqual(['everything-is-red']);
    expect(byTestId(container, 'practice-level-easy')!.textContent).toContain('Guided step by step');
    expect(byTestId(container, 'practice-level-hard')!.textContent).toContain('More than one cause');
    const levels = container
      .findAll((n) => (n.getAttribute('data-testid') ?? '').startsWith('practice-level-'))
      .map((n) => n.getAttribute('data-testid'));
    expect(levels).toEqual(['practice-level-easy', 'practice-level-medium', 'practice-level-hard']);
  });

  it('shows what a card needs to be chosen: title, premise, level, kind, alert source, minutes, people', async () => {
    const container = await open();
    const card = byTestId(container, 'practice-card-everything-is-red')!;
    expect(card.textContent).toContain('Everything is red at once');
    expect(card.textContent).toContain('Checkout and the catalog are failing in every region.');
    expect(card.find((n) => n.getAttribute('data-level') === 'hard')?.textContent).toBe('Hard');
    expect(card.textContent).toContain('Network');
    expect(card.textContent).toContain('CloudWatch alarm');
    expect(card.textContent).toContain('45 min');
    expect(card.textContent).toContain('2 or more people');
  });

  it('filters by level, kind and alert source, and clearing restores the list', async () => {
    const container = await open();
    await click(byTestId(container, 'practice-filter-level-hard'));
    expect(byTestId(container, 'practice-filter-level-hard')!.getAttribute('aria-pressed')).toBe('true');
    expect(byTestId(container, 'practice-level-easy')).toBeNull();
    expect(cardKeys(byTestId(container, 'practice-catalog'))).toEqual(['everything-is-red']);

    // Pressing the same chip again lifts that filter.
    await click(byTestId(container, 'practice-filter-level-hard'));
    expect(cardKeys(byTestId(container, 'practice-catalog'))).toHaveLength(4);

    await click(byTestId(container, 'practice-filter-alert-source-PagerDuty page'));
    expect(cardKeys(byTestId(container, 'practice-catalog'))).toEqual(['expired-overnight', 'slow-not-down']);
    await click(byTestId(container, 'practice-filter-kind-of-incident-Dependency'));
    expect(cardKeys(byTestId(container, 'practice-catalog'))).toEqual(['slow-not-down']);
    await click(byTestId(container, 'practice-filter-level-hard'));
    expect(cardKeys(byTestId(container, 'practice-catalog'))).toEqual([]);
    expect(byTestId(container, 'practice-no-match')!.textContent).toBe('No scenario matches these filters.');

    await click(byTestId(container, 'practice-filters-clear'));
    expect(cardKeys(byTestId(container, 'practice-catalog'))).toHaveLength(4);
    expect(byTestId(container, 'practice-filters-clear')).toBeNull();
  });

  it('shows a coming-soon scenario and gives it nothing to press', async () => {
    const container = await open();
    const soon = byTestId(container, 'practice-card-expired-overnight')!;
    expect(soon.textContent).toContain('Coming soon');
    expect(soon.tagName).not.toBe('BUTTON');
    expect(soon.reactProps()['onClick']).toBeUndefined();
    expect(soon.getAttribute('aria-disabled')).toBe('true');
    // An available one is a button.
    expect(byTestId(container, 'practice-card-one-bad-value')!.tagName).toBe('BUTTON');
    expect(startMock).not.toHaveBeenCalled();
  });

  it("opens a scenario's detail: what you will learn, what you need, guided or not", async () => {
    const container = await open();
    await click(byTestId(container, 'practice-card-one-bad-value'));
    const detail = byTestId(container, 'practice-scenario')!;
    expect(detail.textContent).toContain('What you will learn');
    expect(detail.textContent).toContain('Finding the change that matters among two');
    expect(detail.textContent).toContain('A terminal with the AWS CLI, or a coding agent that has one.');
    expect(detail.textContent).toContain('Guided step by step');
    expect(byTestId(container, 'practice-start')!.textContent).toBe('Start this scenario');
    await click(byTestId(container, 'practice-back'));
    expect(byTestId(container, 'practice-scenario')).toBeNull();
    expect(byTestId(container, 'practice-level-easy')).not.toBeNull();
  });

  it('says so when the scenarios cannot be loaded', async () => {
    catalogMock.mockRejectedValue(new Error('Request failed (500)'));
    const container = await open();
    expect(container.textContent).toContain('The demo scenarios could not be loaded.');
  });

  it('closes on Escape and on Close', async () => {
    const container = await open();
    await keyDown(byTestId(container, 'practice-catalog'), 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await click(byTestId(container, 'practice-catalog-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('PracticeCatalogDialog: starting a scenario', () => {
  it('polls the run every two seconds from preparing to running, then hands over what an investigator needs', async () => {
    startMock.mockResolvedValue(preparing());
    runMock
      .mockResolvedValueOnce(preparing())
      .mockResolvedValueOnce(preparing({ incidentId: 'inc-172' }))
      .mockResolvedValue(run());
    linkMock.mockResolvedValue({
      shareUrl: 'https://app.landfalls.test/j/abc123',
      instructions: '',
      expiresAt: '2026-10-02T10:51:00.000Z',
    });
    const container = await open();
    await startEasy(container);

    expect(startMock).toHaveBeenCalledWith('acme', 'one-bad-value');
    expect(onRunChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'run-1', state: 'preparing' }));
    const steps = (): string[] =>
      byTestId(container, 'practice-preparing')!
        .findAll((n) => n.tagName === 'LI')
        .map((n) => n.getAttribute('data-state')!);
    for (const label of PREPARING_STEPS) expect(container.textContent).toContain(label);
    expect(steps()).toEqual(['now', 'todo', 'todo', 'todo']);
    expect(runMock).not.toHaveBeenCalled();

    await advance(POLL_MS - 1);
    expect(runMock).not.toHaveBeenCalled();
    await advance(1);
    expect(runMock).toHaveBeenCalledTimes(1);
    expect(runMock).toHaveBeenLastCalledWith('acme', 'run-1');
    expect(steps()).toEqual(['now', 'todo', 'todo', 'todo']);

    // The room exists once the run carries its incident.
    await advance(POLL_MS);
    expect(runMock).toHaveBeenCalledTimes(2);
    expect(steps()).toEqual(['done', 'done', 'done', 'now']);

    await advance(POLL_MS);
    expect(runMock).toHaveBeenCalledTimes(3);
    const ready = byTestId(container, 'practice-ready')!;
    expect(ready.textContent).toContain('Your demo is ready');
    expect(onRunChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'run-1', state: 'running' }));

    // 1. The room: the link to copy, and the way in.
    const roomInput = byTestId(container, 'practice-room-link')!.find((n) => n.tagName === 'INPUT')!;
    expect(roomInput.reactProps()['value']).toBe('https://app.landfalls.test/?warroom=1&slug=acme&incident=inc-172');
    expect(byTestId(container, 'practice-room-link-copy')!.textContent).toBe('Copy');
    expect(byTestId(container, 'practice-open-room')!.getAttribute('href')).toBe('/?warroom=1&slug=acme&incident=inc-172');
    expect(ready.textContent).toContain('Send the room link to colleagues in your organization');

    // 2. The agent link: made on request, never on its own.
    expect(linkMock).not.toHaveBeenCalled();
    expect(ready.textContent).toContain('Each person creates their own link, because a link works once');
    await click(byTestId(container, 'practice-agent-link-create'));
    await advance(0);
    expect(linkMock).toHaveBeenCalledWith('acme', 'inc-172');
    const agentInput = byTestId(container, 'practice-agent-link-value')!.find((n) => n.tagName === 'INPUT')!;
    expect(agentInput.reactProps()['value']).toBe('https://app.landfalls.test/j/abc123');
    expect(byTestId(container, 'practice-agent-link-expiry')!.textContent).toMatch(/^Works once\. Expires at .+\.$/);

    // 3. The sandbox access block.
    expect(ready.textContent).toContain('From your terminal');
    expect(byTestId(container, 'practice-env')!.find((n) => n.tagName === 'PRE')!.textContent).toBe(ENV_BLOCK);
    expect(byTestId(container, 'practice-env-copy')).not.toBeNull();

    // Ready means the polling is over.
    await advance(POLL_MS * 5);
    expect(runMock).toHaveBeenCalledTimes(3);
  });

  it('keeps polling through one failed read', async () => {
    startMock.mockResolvedValue(preparing());
    runMock.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(run());
    const container = await open();
    await startEasy(container);
    await advance(POLL_MS);
    expect(byTestId(container, 'practice-preparing')).not.toBeNull();
    await advance(POLL_MS);
    expect(byTestId(container, 'practice-ready')).not.toBeNull();
  });

  it('stops polling when the dialog goes away', async () => {
    startMock.mockResolvedValue(preparing());
    runMock.mockResolvedValue(preparing());
    const container = await open();
    await startEasy(container);
    await advance(POLL_MS);
    expect(runMock).toHaveBeenCalledTimes(1);
    await mounted!.unmount();
    mounted = null;
    await advance(POLL_MS * 10);
    expect(runMock).toHaveBeenCalledTimes(1);
  });

  it('gives up with a clear message after three minutes, and can check again', async () => {
    startMock.mockResolvedValue(preparing());
    runMock.mockResolvedValue(preparing());
    const container = await open();
    await startEasy(container);
    await advance(GIVE_UP_MS - POLL_MS);
    expect(byTestId(container, 'practice-timeout')).toBeNull();
    await advance(POLL_MS * 2);
    const timeout = byTestId(container, 'practice-timeout')!;
    expect(timeout.textContent).toContain('This is taking longer than it should.');
    const calls = runMock.mock.calls.length;
    await advance(POLL_MS * 5);
    expect(runMock).toHaveBeenCalledTimes(calls); // it stopped asking

    runMock.mockResolvedValue(run());
    await click(byTestId(container, 'practice-check-again'));
    await advance(POLL_MS);
    expect(byTestId(container, 'practice-ready')).not.toBeNull();
  });

  it('shows why a start failed, and "Try again" starts it again', async () => {
    startMock.mockResolvedValue(preparing());
    runMock.mockResolvedValue(preparing({ state: 'failed', failure: 'The sandbox did not answer in time.' }));
    const container = await open();
    await startEasy(container);
    await advance(POLL_MS);
    expect(byTestId(container, 'practice-failure')!.textContent).toBe('The sandbox did not answer in time.');
    expect(onRunChange).toHaveBeenLastCalledWith(null);
    await advance(POLL_MS * 3);
    expect(runMock).toHaveBeenCalledTimes(1); // a failed run is not polled

    startMock.mockResolvedValue(preparing({ id: 'run-2' }));
    runMock.mockResolvedValue(run({ id: 'run-2' }));
    await click(byTestId(container, 'practice-try-again'));
    await advance(0);
    expect(startMock).toHaveBeenCalledTimes(2);
    expect(startMock).toHaveBeenLastCalledWith('acme', 'one-bad-value');
    expect(byTestId(container, 'practice-preparing')).not.toBeNull();
    await advance(POLL_MS);
    expect(runMock).toHaveBeenLastCalledWith('acme', 'run-2');
    expect(byTestId(container, 'practice-ready')).not.toBeNull();
  });

  it('on a 409 goes back to the list and shows the demo already in progress', async () => {
    const theirs = run({ id: 'run-9', startedBy: { id: 'u-yoav', name: 'Yoav' }, startedAt: '2026-10-02T10:30:00.000Z' });
    startMock.mockRejectedValue(new PracticeStartError('already-running', 'A demo is already in progress.', theirs));
    const container = await open();
    await startEasy(container);
    expect(onRunChange).toHaveBeenCalledWith(theirs);
    expect(byTestId(container, 'practice-notice')!.textContent).toBe(ALREADY_RUNNING_MESSAGE);
    expect(byTestId(container, 'practice-scenario')).toBeNull();

    // The owner of `status` hands the running demo back down.
    await mounted!.render(dialog(theirs));
    await advance(0);
    const banner = byTestId(container, 'practice-in-progress')!;
    expect(banner.textContent).toContain('One bad value');
    expect(banner.textContent).toContain('started by Yoav 6 minutes ago');
    expect(byTestId(container, 'practice-banner-open')!.getAttribute('href')).toBe('/?warroom=1&slug=acme&incident=inc-172');
    expect(byTestId(container, 'practice-end')!.textContent).toBe('End demo');
  });

  it('on a 503 says every sandbox is in use, and stays on the scenario', async () => {
    startMock.mockRejectedValue(new PracticeStartError('at-capacity', 'All demo sandboxes are in use.'));
    const container = await open();
    await startEasy(container);
    expect(byTestId(container, 'practice-start-error')!.textContent).toBe(AT_CAPACITY_MESSAGE);
    expect(AT_CAPACITY_MESSAGE).toBe('All demo sandboxes are in use. Try again in a few minutes.');
    expect(byTestId(container, 'practice-scenario')).not.toBeNull();
    expect(onRunChange).not.toHaveBeenCalled();
  });
});

// React's StrictMode mounts every component, runs its effect cleanups and mounts it
// again, in development only. A "still mounted" flag that the cleanup clears and
// nothing sets back is then false for the life of the component, and every async
// result guarded by it is dropped: the dialog stayed on "Starting" after the server
// had opened the room (found by running the feature locally, fixed in eb71fd25).
// The app renders under StrictMode, so this is the mode the flow has to work in.
describe('PracticeCatalogDialog under React.StrictMode', () => {
  async function openStrict(): Promise<HostNode> {
    mounted = await mount(<React.StrictMode>{dialog()}</React.StrictMode>);
    await advance(0);
    return mounted.container;
  }

  it('takes a start through preparing to the run view, with the room link, the agent link and the sandbox block', async () => {
    startMock.mockResolvedValue(preparing());
    runMock.mockResolvedValueOnce(preparing({ incidentId: 'inc-172' })).mockResolvedValue(run());
    linkMock.mockResolvedValue({
      shareUrl: 'https://app.landfalls.test/j/abc123',
      instructions: '',
      expiresAt: '2026-10-02T10:51:00.000Z',
    });
    const container = await openStrict();
    // The catalog itself arrived, through the double mount.
    expect(byTestId(container, 'practice-card-one-bad-value')).not.toBeNull();

    await startEasy(container);
    // The answer to Start was not dropped: the dialog moved on to the progress view.
    expect(startMock).toHaveBeenCalledTimes(1);
    expect(byTestId(container, 'practice-preparing')).not.toBeNull();
    expect(onRunChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'run-1', state: 'preparing' }));

    await advance(POLL_MS);
    expect(runMock).toHaveBeenCalledTimes(1);
    expect(byTestId(container, 'practice-ready')).toBeNull();

    await advance(POLL_MS);
    const ready = byTestId(container, 'practice-ready')!;
    expect(ready).not.toBeNull();
    expect(ready.textContent).toContain('Your demo is ready');
    expect(byTestId(container, 'practice-preparing')).toBeNull();
    expect(onRunChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'run-1', state: 'running' }));
    const roomInput = byTestId(container, 'practice-room-link')!.find((n) => n.tagName === 'INPUT')!;
    expect(roomInput.reactProps()['value']).toBe('https://app.landfalls.test/?warroom=1&slug=acme&incident=inc-172');
    expect(byTestId(container, 'practice-env')!.find((n) => n.tagName === 'PRE')!.textContent).toBe(ENV_BLOCK);

    // The agent link is a second async result behind its own mounted flag.
    await click(byTestId(container, 'practice-agent-link-create'));
    await advance(0);
    const agentInput = byTestId(container, 'practice-agent-link-value')!.find((n) => n.tagName === 'INPUT')!;
    expect(agentInput.reactProps()['value']).toBe('https://app.landfalls.test/j/abc123');

    // Ready means the polling is over, under StrictMode too.
    const polls = runMock.mock.calls.length;
    await advance(POLL_MS * 5);
    expect(runMock).toHaveBeenCalledTimes(polls);
  });

  it('shows why a start failed, instead of staying on Starting', async () => {
    startMock.mockRejectedValue(new PracticeStartError('at-capacity', 'at capacity'));
    const container = await openStrict();
    await startEasy(container);
    expect(container.textContent).toContain(AT_CAPACITY_MESSAGE);
    expect(byTestId(container, 'practice-preparing')).toBeNull();
  });
});

describe('PracticeCatalogDialog: a demo in progress', () => {
  it('shows who started it and when, with "Open the room" and "End demo"', async () => {
    const container = await open(run());
    const banner = byTestId(container, 'practice-in-progress')!;
    expect(banner.textContent).toContain('Demo in progress');
    expect(banner.textContent).toContain('started by Dana 6 minutes ago');
    expect(byTestId(container, 'practice-banner-open')!.textContent).toBe('Open the room');
  });

  it('will not start a second one', async () => {
    const container = await open(run());
    await click(byTestId(container, 'practice-card-everything-is-red'));
    expect(byTestId(container, 'practice-start')!.hasAttribute('disabled')).toBe(true);
    expect(byTestId(container, 'practice-scenario')!.textContent).toContain('A demo is already in progress.');
  });

  it('ends the demo only after an inline confirmation', async () => {
    endMock.mockResolvedValue(undefined);
    const container = await open(run());
    await click(byTestId(container, 'practice-end'));
    expect(endMock).not.toHaveBeenCalled();
    expect(byTestId(container, 'practice-end-confirm')!.textContent).toContain('End this demo for everyone?');

    await click(byTestId(container, 'practice-end-no'));
    expect(byTestId(container, 'practice-end-confirm')).toBeNull();
    expect(endMock).not.toHaveBeenCalled();

    await click(byTestId(container, 'practice-end'));
    await click(byTestId(container, 'practice-end-yes'));
    expect(endMock).toHaveBeenCalledWith('acme', 'run-1');
    expect(onRunChange).toHaveBeenLastCalledWith(null);
  });

  it('follows a demo that is still being set up', async () => {
    runMock.mockResolvedValue(run());
    const container = await open(preparing());
    expect(byTestId(container, 'practice-in-progress')!.textContent).toContain('It is still being set up');
    await click(byTestId(container, 'practice-banner-progress'));
    expect(byTestId(container, 'practice-preparing')).not.toBeNull();
    await advance(POLL_MS);
    expect(byTestId(container, 'practice-ready')).not.toBeNull();
  });
});
