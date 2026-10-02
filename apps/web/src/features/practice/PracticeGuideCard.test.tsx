// PracticeGuideCard.test.tsx — the demo's guide inside the demo room.
//
// Covers (specs/20261002-124029-practice-rooms, User Story 4): which rooms get
// the card at all, the briefing, guided steps a person ticks for themselves,
// hints opened for everyone, sandbox access and the agent link, vitals, the
// debrief taking the briefing's place, End behind an inline confirmation, the
// ended state, and the 20 second refresh while the run is running.
//
// `./api` is mocked wholesale (the real client reads `import.meta`).
jest.mock('./api', () => {
  class PracticeStartError extends Error {}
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

import { act } from 'react';
import { createMyAgentLink, endPracticeRun, getPracticeRunByIncident, openNextHint, type RunView } from './api';
import { PracticeGuideCard, isPracticeRoom, readTicks } from './PracticeGuideCard';
import {
  DEBRIEF,
  ENV_BLOCK,
  byTestId,
  change,
  click,
  mount,
  run,
  scenario,
  settle,
  type HostNode,
  type Mounted,
} from './testing/host';

const byIncidentMock = getPracticeRunByIncident as jest.MockedFunction<typeof getPracticeRunByIncident>;
const hintMock = openNextHint as jest.MockedFunction<typeof openNextHint>;
const endMock = endPracticeRun as jest.MockedFunction<typeof endPracticeRun>;
const linkMock = createMyAgentLink as jest.MockedFunction<typeof createMyAgentLink>;

let mounted: Mounted | null = null;

async function show(view: RunView): Promise<HostNode> {
  byIncidentMock.mockResolvedValue(view);
  mounted = await mount(<PracticeGuideCard slug="acme" incidentId="inc-172" />);
  return mounted.container;
}

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  jest.useRealTimers();
});

describe('isPracticeRoom', () => {
  it('is true only for a demo.marked event that carries a practice object', () => {
    expect(isPracticeRoom([])).toBe(false);
    expect(isPracticeRoom([{ type: 'incident.opened', payload: {} }])).toBe(false);
    // The older first-run demo marks its room with the same event and no practice payload.
    expect(isPracticeRoom([{ type: 'demo.marked', payload: {} }])).toBe(false);
    expect(isPracticeRoom([{ type: 'demo.marked', payload: { practice: true } }])).toBe(false);
    expect(isPracticeRoom([{ type: 'demo.marked', payload: { practice: null } }])).toBe(false);
    expect(isPracticeRoom([{ type: 'chat.message', payload: { practice: { runId: 'r' } } }])).toBe(false);
    expect(
      isPracticeRoom([
        { type: 'incident.triggered', payload: {} },
        { type: 'demo.marked', payload: { practice: { runId: 'run-1', scenario: 'one-bad-value' } } },
      ]),
    ).toBe(true);
  });
});

describe('PracticeGuideCard', () => {
  it('renders nothing when the room has no run', async () => {
    byIncidentMock.mockRejectedValue(new Error('not_found'));
    mounted = await mount(<PracticeGuideCard slug="acme" incidentId="inc-172" />);
    expect(byIncidentMock).toHaveBeenCalledWith('acme', 'inc-172');
    expect(mounted.container.textContent).toBe('');
  });

  it('opens with the demo pill, the scenario, its level and the briefing', async () => {
    const container = await show(run());
    const guide = byTestId(container, 'practice-guide')!;
    expect(guide.getAttribute('aria-label')).toBe('Demo guide');
    expect(guide.textContent).toContain('Demo');
    expect(guide.textContent).toContain('One bad value');
    expect(guide.find((n) => n.getAttribute('data-level') === 'easy')?.textContent).toBe('Easy · guided');
    expect(byTestId(container, 'practice-briefing')!.textContent).toContain('Checkout is failing for customers.');
    expect(byTestId(container, 'practice-debrief')).toBeNull();
  });

  it('collapses and opens again, and starts open', async () => {
    const container = await show(run());
    const toggle = byTestId(container, 'practice-guide-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await click(toggle);
    expect(byTestId(container, 'practice-guide-toggle')!.getAttribute('aria-expanded')).toBe('false');
    expect(byTestId(container, 'practice-briefing')).toBeNull();
    expect(byTestId(container, 'practice-guide')!.textContent).toContain('One bad value');
    await click(byTestId(container, 'practice-guide-toggle'));
    expect(byTestId(container, 'practice-briefing')).not.toBeNull();
  });

  it('lists the guided steps of an easy scenario: what to do, a prompt to copy, why, and what to notice', async () => {
    const container = await show(run());
    const steps = byTestId(container, 'practice-steps')!;
    expect(steps.findAll((n) => n.tagName === 'LI')).toHaveLength(2);
    expect(steps.textContent).toContain('0 of 2 done');

    const first = byTestId(container, 'practice-step-0')!;
    expect(first.textContent).toContain('Step 1');
    expect(first.textContent).toContain('Size it');
    expect(first.textContent).toContain('Ask where it is failing and since when.');
    expect(first.textContent).toContain('Why. Scope comes before cause.');
    expect(first.textContent).not.toContain('Notice.');
    expect(byTestId(container, 'practice-step-prompt-0')).toBeNull();

    const second = byTestId(container, 'practice-step-1')!;
    expect(second.textContent).toContain('Notice. Two things changed in the same minute.');
    expect(byTestId(container, 'practice-step-prompt-1')!.find((n) => n.tagName === 'PRE')!.textContent).toBe(
      '@Beacon what changed around the time 5xx started?',
    );
    expect(byTestId(container, 'practice-step-prompt-1-copy')).not.toBeNull();
  });

  it('keeps a person\'s own ticks on the device, per run', async () => {
    const container = await show(run());
    await change(byTestId(container, 'practice-step-tick-1'));
    expect(byTestId(container, 'practice-step-tick-1')!.reactProps()['checked']).toBe(true);
    expect(byTestId(container, 'practice-steps')!.textContent).toContain('1 of 2 done');
    expect(readTicks('run-1')).toEqual([1]);
    expect(readTicks('run-2')).toEqual([]);

    // A new visit to the same demo reads them back.
    await mounted!.unmount();
    const again = await show(run());
    expect(byTestId(again, 'practice-step-tick-1')!.reactProps()['checked']).toBe(true);
    expect(byTestId(again, 'practice-step-tick-0')!.reactProps()['checked']).toBe(false);

    await change(byTestId(again, 'practice-step-tick-1'));
    expect(readTicks('run-1')).toEqual([]);
  });

  it('survives storage that throws', async () => {
    const storage = window.localStorage;
    const getItem = jest.spyOn(storage, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const setItem = jest.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    try {
      const container = await show(run());
      await change(byTestId(container, 'practice-step-tick-0'));
      expect(byTestId(container, 'practice-step-tick-0')!.reactProps()['checked']).toBe(true);
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it('shows no guided steps for a scenario that is not guided', async () => {
    const container = await show(run({ scenario: scenario({ level: 'hard', guided: false }), guidedSteps: [] }));
    expect(byTestId(container, 'practice-steps')).toBeNull();
    expect(byTestId(container, 'practice-hints')).not.toBeNull();
  });

  it('opens the next hint for everyone and counts them', async () => {
    const container = await show(run());
    const hints = byTestId(container, 'practice-hints')!;
    expect(hints.textContent).toContain('Everyone in the demo sees a hint once it is opened.');
    expect(byTestId(container, 'practice-hints-opened')!.textContent).toBe('Hint 1. Which region failed first?');
    expect(byTestId(container, 'practice-next-hint')!.textContent).toBe('Show the next hint (2 of 3)');

    hintMock.mockResolvedValue(run({ hints: { opened: ['Which region failed first?', 'What changed there?'], total: 3 } }));
    await click(byTestId(container, 'practice-next-hint'));
    expect(hintMock).toHaveBeenCalledWith('acme', 'run-1');
    expect(byTestId(container, 'practice-hints-opened')!.textContent).toContain('Hint 2. What changed there?');
    expect(byTestId(container, 'practice-next-hint')!.textContent).toBe('Show the next hint (3 of 3)');

    hintMock.mockResolvedValue(run({ hints: { opened: ['a', 'b', 'c'], total: 3 } }));
    await click(byTestId(container, 'practice-next-hint'));
    expect(byTestId(container, 'practice-next-hint')).toBeNull();
    expect(byTestId(container, 'practice-hints-all')!.textContent).toBe('All 3 hints are open.');
  });

  it('gives the sandbox block to copy and makes an agent link only on request', async () => {
    linkMock.mockResolvedValue({ shareUrl: 'https://app.landfalls.test/j/xyz', instructions: '', expiresAt: '2026-10-02T10:51:00.000Z' });
    const container = await show(run());
    expect(byTestId(container, 'practice-guide-env')!.find((n) => n.tagName === 'PRE')!.textContent).toBe(ENV_BLOCK);
    expect(byTestId(container, 'practice-guide-env-copy')).not.toBeNull();
    expect(linkMock).not.toHaveBeenCalled();
    const create = byTestId(container, 'practice-agent-link-create')!;
    expect(create.textContent).toBe('Create my agent link');
    await click(create);
    expect(linkMock).toHaveBeenCalledWith('acme', 'inc-172');
    expect(byTestId(container, 'practice-agent-link-value')!.find((n) => n.tagName === 'INPUT')!.reactProps()['value']).toBe(
      'https://app.landfalls.test/j/xyz',
    );
  });

  it('shows the vitals with their tone', async () => {
    const container = await show(run());
    const vitals = byTestId(container, 'practice-vitals')!;
    const rows = vitals.findAll((n) => n.hasAttribute('data-tone'));
    expect(rows.map((r) => [r.find((n) => n.tagName === 'DT')!.textContent, r.find((n) => n.tagName === 'DD')!.textContent, r.getAttribute('data-tone')])).toEqual([
      ['Healthy hosts', '2 of 6', 'bad'],
      ['Error rate', '12%', 'warn'],
    ]);
  });

  it('puts the debrief where the briefing was once the run is solved', async () => {
    const container = await show(run({ solvedAt: '2026-10-02T10:41:00.000Z', debrief: DEBRIEF }));
    expect(byTestId(container, 'practice-briefing')).toBeNull();
    const debrief = byTestId(container, 'practice-debrief')!;
    expect(debrief.textContent).toContain('What was really wrong');
    expect(debrief.textContent).toContain('A config value left checkout unable to start.');
    expect(debrief.textContent).toContain('The fix');
    expect(debrief.textContent).toContain('Upload the file with a pool size above zero.');
    expect(debrief.textContent).toContain('False leads');
    expect(debrief.textContent).toContain('The marketing-site deploy.');
    expect(debrief.textContent).toContain('What to take away');
    expect(debrief.textContent).toContain('The canary gate looked at the global error rate.');
    // It sits above the steps and hints.
    const body = debrief.parentNode!;
    expect(body.childNodes.indexOf(debrief)).toBeLessThan(
      body.childNodes.findIndex((n) => n.find((c) => c.getAttribute('data-testid') === 'practice-hints') !== null),
    );
    expect(byTestId(container, 'practice-guide')!.textContent).toContain('Solved');
    // Still running: the team can keep looking, and can still end it.
    expect(byTestId(container, 'practice-end')).not.toBeNull();
  });

  it('ends the demo only after an inline confirmation, then says it has ended and keeps the debrief', async () => {
    endMock.mockResolvedValue(undefined);
    const container = await show(run());
    await click(byTestId(container, 'practice-end'));
    expect(endMock).not.toHaveBeenCalled();
    expect(byTestId(container, 'practice-end-confirm')!.textContent).toContain('End this demo for everyone?');
    await click(byTestId(container, 'practice-end-no'));
    expect(byTestId(container, 'practice-end-confirm')).toBeNull();

    byIncidentMock.mockResolvedValue(run({ state: 'ended', endedAt: '2026-10-02T10:50:00.000Z', sandbox: null, debrief: DEBRIEF }));
    await click(byTestId(container, 'practice-end'));
    await click(byTestId(container, 'practice-end-yes'));
    expect(endMock).toHaveBeenCalledWith('acme', 'run-1');
    await settle();

    expect(byTestId(container, 'practice-guide-ended')!.textContent).toContain('This demo has ended.');
    expect(byTestId(container, 'practice-debrief')!.textContent).toContain('A config value left checkout unable to start.');
    expect(byTestId(container, 'practice-end')).toBeNull();
    expect(byTestId(container, 'practice-next-hint')).toBeNull();
    expect(byTestId(container, 'practice-guide-sandbox')).toBeNull();
  });

  it('refreshes every 20 seconds while the run is running, and stops once it has ended', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate', 'performance'] });
    // The short second step lets TanStack Query hand an answer to React, which
    // it does on a timer of its own a moment after the request resolves.
    const advance = async (ms: number): Promise<void> => {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5);
      });
      await settle();
    };
    const container = await show(run());
    await advance(0);
    expect(byIncidentMock).toHaveBeenCalledTimes(1);
    await advance(19_000);
    expect(byIncidentMock).toHaveBeenCalledTimes(1);
    expect(byTestId(container, 'practice-vitals')!.textContent).toContain('2 of 6');

    byIncidentMock.mockResolvedValue(run({ vitals: [{ label: 'Healthy hosts', value: '6 of 6', tone: 'good' }] }));
    await advance(1_000);
    expect(byIncidentMock).toHaveBeenCalledTimes(2);
    expect(byTestId(container, 'practice-vitals')!.textContent).toContain('6 of 6');

    byIncidentMock.mockResolvedValue(run({ state: 'ended', endedAt: '2026-10-02T10:50:00.000Z', sandbox: null }));
    await advance(20_000);
    expect(byIncidentMock).toHaveBeenCalledTimes(3);
    expect(byTestId(container, 'practice-guide-ended')).not.toBeNull();
    await advance(60_000);
    expect(byIncidentMock).toHaveBeenCalledTimes(3);
  });
});
