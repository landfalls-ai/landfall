// PracticeDemoButton.test.tsx — the Demo sandbox's entry on the Incidents page.
//
// What must hold (specs/20261002-124029-practice-rooms, FR-001/FR-030): with
// the feature off, or `status` failing, there is no trace of it; with it on
// there is a quiet "Demo" button; while a demo runs it says so; and the
// page's two placements share one `status` read.
//
// `./api` is mocked wholesale (the real client reads `import.meta`). Mounted
// on the minimal host in `testing/host.tsx`.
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

import React from 'react';
import { getPracticeCatalog, getPracticeStatus } from './api';
import { PracticeDemoButton } from './PracticeDemoButton';
import { __resetDemoParamForTests } from './useDemoParam';
import { EXPLANATION, SCENARIOS, byTestId, click, mount, run, type Mounted } from './testing/host';

const statusMock = getPracticeStatus as jest.MockedFunction<typeof getPracticeStatus>;
const catalogMock = getPracticeCatalog as jest.MockedFunction<typeof getPracticeCatalog>;

let mounted: Mounted | null = null;
async function show(ui: React.ReactElement): Promise<Mounted> {
  mounted = await mount(ui);
  return mounted;
}

beforeEach(() => {
  jest.clearAllMocks();
  __resetDemoParamForTests();
  catalogMock.mockResolvedValue({ explanation: EXPLANATION, scenarios: SCENARIOS });
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
});

describe('PracticeDemoButton', () => {
  it('renders nothing when the feature is off for the organization', async () => {
    statusMock.mockResolvedValue({ enabled: false });
    const { container } = await show(<PracticeDemoButton slug="acme" />);
    expect(statusMock).toHaveBeenCalledTimes(1);
    expect(byTestId(container, 'practice-demo-button')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('renders nothing when the status call fails', async () => {
    statusMock.mockRejectedValue(new Error('Request failed (500)'));
    const { container } = await show(<PracticeDemoButton slug="acme" />);
    expect(container.textContent).toBe('');
  });

  it('renders nothing in the empty state either when the feature is off', async () => {
    statusMock.mockResolvedValue({ enabled: false });
    const { container } = await show(<PracticeDemoButton slug="acme" placement="empty" />);
    expect(container.textContent).toBe('');
  });

  it('shows a quiet "Demo" button when the feature is on', async () => {
    statusMock.mockResolvedValue({ enabled: true, current: null });
    const { container } = await show(<PracticeDemoButton slug="acme" />);
    const button = byTestId(container, 'practice-demo-button');
    expect(button?.textContent).toBe('Demo');
    expect(button?.getAttribute('class')).toContain('ds-btn--outline');
    expect(button?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(byTestId(container, 'practice-catalog')).toBeNull();
  });

  it('reads "Demo in progress" with a dot while a demo is running', async () => {
    statusMock.mockResolvedValue({ enabled: true, current: run() });
    const { container } = await show(<PracticeDemoButton slug="acme" />);
    const button = byTestId(container, 'practice-demo-button');
    expect(button?.textContent).toBe('Demo in progress');
    expect(button?.find((n) => (n.getAttribute('class') ?? '').includes('ds-dot'))).not.toBeNull();
  });

  it('opens the catalog on click and closes it again', async () => {
    statusMock.mockResolvedValue({ enabled: true, current: null });
    const { container } = await show(<PracticeDemoButton slug="acme" />);
    await click(byTestId(container, 'practice-demo-button'));
    const sheet = byTestId(container, 'practice-catalog');
    expect(sheet?.getAttribute('role')).toBe('dialog');
    expect(sheet?.getAttribute('aria-modal')).toBe('true');
    expect(catalogMock).toHaveBeenCalledWith('acme');
    await click(byTestId(container, 'practice-catalog-close'));
    expect(byTestId(container, 'practice-catalog')).toBeNull();
  });

  it('asks status once for both placements, and the empty state opens the same catalog', async () => {
    statusMock.mockResolvedValue({ enabled: true, current: null });
    const { container } = await show(
      <>
        <PracticeDemoButton slug="acme" placement="header" />
        <PracticeDemoButton slug="acme" placement="empty" />
      </>,
    );
    expect(statusMock).toHaveBeenCalledTimes(1);
    const prompt = byTestId(container, 'practice-empty-prompt');
    expect(prompt?.textContent).toContain('Nothing real can break.');
    await click(prompt!.find((n) => n.tagName === 'BUTTON'));
    // One dialog, owned by the header button.
    expect(container.findAll((n) => n.getAttribute('data-testid') === 'practice-catalog')).toHaveLength(1);
  });
});
