// WorkflowSettings.test.tsx — feature 20260818 (incident-lifecycle-workflows,
// User Story 5), reshaped by specs/20261018-ui-overhaul (T065). Jest,
// renderToStaticMarkup for the first render, no jsdom (matches this app's
// established convention, e.g. GrandboPage.test.tsx) — `../../api` mocked
// wholesale since the real client uses `import.meta`. The loaded screen is
// mounted onto the minimal host in `testing/hostNode` (React Query provider
// and all) so the collapsed stages, the sentences said once and the sticky
// Save are asserted on rendered output.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkflowSettings, isWorkflowDirty, operationHint, stepCountLabel } from './WorkflowSettings';
import { getWorkflowConfig, getWorkflowOperations, putWorkflowConfig, type OperationDescriptor, type WorkflowConfig } from '../../api';
import { buttonByText, byRole, byTag, byTestId, click, installHostGlobals, mountOn, settle, unmount, type Mounted } from '../../testing/hostNode';

jest.mock('../../api', () => ({
  getWorkflowConfig: jest.fn().mockResolvedValue({ stages: {} }),
  putWorkflowConfig: jest.fn(),
  getWorkflowOperations: jest.fn().mockResolvedValue([]),
  listProviders: jest.fn().mockResolvedValue([]),
}));

const getMock = getWorkflowConfig as jest.MockedFunction<typeof getWorkflowConfig>;
const putMock = putWorkflowConfig as jest.MockedFunction<typeof putWorkflowConfig>;
const operationsMock = getWorkflowOperations as jest.MockedFunction<typeof getWorkflowOperations>;

const OPERATIONS: OperationDescriptor[] = [
  { operation: 'metrics', description: 'Read a metric series for the incident window.' },
  { operation: 'logs', description: '   ' },
];

const step = (id: string, over: Record<string, unknown> = {}) => ({ id, integrationId: 'datadog', operation: 'metrics', enabled: true, ...over });

const CONFIG: WorkflowConfig = {
  stages: {
    triggered: { querySteps: [step('s1'), step('s2', { triggerSourceScope: 'pagerduty' })], actionSteps: [] },
    landfall: { querySteps: [], actionSteps: [], postmortemPrompt: true } as WorkflowConfig['stages']['landfall'],
  },
};

const wrap = (client: QueryClient) => (
  <QueryClientProvider client={client}>
    <WorkflowSettings slug="acme" />
  </QueryClientProvider>
);

describe('WorkflowSettings', () => {
  it('renders the loading skeleton on first render, before the query resolves', () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <WorkflowSettings slug="acme" />
      </QueryClientProvider>,
    );
    expect(html).not.toContain('Workflows');
    expect(html).toContain('aria-hidden');
  });
});

describe('pure helpers', () => {
  it('finds the description of the selected operation, and nothing for none, an unknown one or a blank one', () => {
    expect(operationHint(OPERATIONS, 'metrics')).toBe('Read a metric series for the incident window.');
    expect(operationHint(OPERATIONS, '')).toBeUndefined();
    expect(operationHint(OPERATIONS, 'traces')).toBeUndefined();
    expect(operationHint(OPERATIONS, 'logs')).toBeUndefined();
    expect(operationHint([], 'metrics')).toBeUndefined();
  });
  it('counts steps in words', () => {
    expect(stepCountLabel(0)).toBe('No steps');
    expect(stepCountLabel(1)).toBe('1 step');
    expect(stepCountLabel(3)).toBe('3 steps');
  });
  it('is dirty only when the draft differs from what is stored', () => {
    expect(isWorkflowDirty(CONFIG, JSON.parse(JSON.stringify(CONFIG)))).toBe(false);
    expect(isWorkflowDirty({ stages: {} }, CONFIG)).toBe(true);
  });
});

describe('WorkflowSettings (loaded)', () => {
  let mounted: Mounted | null = null;
  beforeAll(installHostGlobals);
  beforeEach(() => {
    getMock.mockReset();
    putMock.mockReset();
    getMock.mockResolvedValue(CONFIG);
    operationsMock.mockReset();
    operationsMock.mockResolvedValue(OPERATIONS);
  });
  afterEach(async () => {
    await unmount(mounted);
    mounted = null;
  });

  const open = async (): Promise<Mounted> => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const m = await mountOn(wrap(client));
    await settle(8);
    return m;
  };

  it('has one h2 and no h1, with the page help in an info tip', async () => {
    mounted = await open();
    const { container } = mounted;

    expect(byTag(container, 'h2').map((h) => h.textContent)).toEqual(['Workflows']);
    expect(byTag(container, 'h1')).toHaveLength(0);
    expect(byTag(container, 'button').some((b) => b.getAttribute('aria-label') === 'About workflows')).toBe(true);
  });

  it('shows four collapsed stages, each with its step count, and "No steps" for an empty one', async () => {
    mounted = await open();
    const { container } = mounted;
    for (const [stage, label, count] of [
      ['triggered', 'Triggered', '2 steps'],
      ['converging', 'Converge', 'No steps'],
      ['mitigating', 'Mitigate', 'No steps'],
      ['landfall', 'Landfall', 'No steps'],
    ]) {
      const section = byTestId(container, `workflow-stage-${stage}`);
      expect(section?.textContent).toContain(label);
      expect(section?.textContent).toContain(count);
      expect(section?.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.getAttribute('aria-expanded') === 'false')).not.toBeNull();
      expect(buttonByText(section!, 'Add step')).not.toBeNull();
    }
    // Collapsed: no step row is on screen.
    expect(byTestId(container, 'workflow-step')).toBeNull();
  });

  it('says each repeated sentence once, or not at all', async () => {
    mounted = await open();
    const text = mounted.container.textContent;
    expect(text).not.toContain('Automatically queried when');
    expect(text).not.toContain('Org memory updates automatically');
    expect(text).not.toContain('Query steps');
    expect(text.match(/No ticketing integration is connected yet\./g)).toHaveLength(1);
    // "Actions are suggestions" lives in an info tip, not on the page.
    expect(text).not.toContain('Actions are suggestions');
    expect(byTag(mounted.container, 'button').some((b) => b.getAttribute('aria-label') === 'About action steps')).toBe(true);
  });

  it('expanding a stage shows its steps; a scope that is set stays visible, an empty one hides under Advanced', async () => {
    mounted = await open();
    const { container } = mounted;
    const section = byTestId(container, 'workflow-stage-triggered')!;
    await click(section.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.getAttribute('aria-expanded') === 'false'));
    const rows = container.findAll((n) => n.nodeType === 1 && n.getAttribute('data-testid') === 'workflow-step');
    expect(rows).toHaveLength(2);
    const details = rows.map((r) => r.find((n) => n.nodeType === 1 && n.tagName === 'DETAILS')!);
    expect(details[0].reactProps()['open']).toBe(false);
    expect(details[1].reactProps()['open']).toBe(true);
    expect(rows[0].textContent).toContain('Advanced');
    // Each row keeps its switch, the two pickers and Remove, and no raw scope input shows loose.
    expect(byRole(rows[0], 'switch')).toHaveLength(1);
    expect(byTag(rows[0], 'select')).toHaveLength(2);
    expect(buttonByText(rows[0], 'Remove')).not.toBeNull();
  });

  it('the stage toggle names a body that exists collapsed (hidden) and open (shown)', async () => {
    mounted = await open();
    const { container } = mounted;
    const section = byTestId(container, 'workflow-stage-triggered')!;
    const toggle = section.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.getAttribute('aria-expanded') === 'false')!;
    const bodyId = toggle.getAttribute('aria-controls')!;
    const body = () => container.find((n) => n.nodeType === 1 && n.getAttribute('id') === bodyId);

    // Collapsed: the element is there for aria-controls to point at, hidden, and holds no steps.
    expect(body()).not.toBeNull();
    expect(body()!.getAttribute('hidden')).not.toBeNull();
    expect(body()!.findAll((n) => n.nodeType === 1)).toHaveLength(0);

    await click(toggle);
    expect(body()!.getAttribute('hidden')).toBeNull();
    expect(byTag(body()!, 'select')).toHaveLength(4);
  });

  it('shows the selected operation\'s description as a visible line the select points at, not only a hover title', async () => {
    mounted = await open();
    const { container } = mounted;
    const section = byTestId(container, 'workflow-stage-triggered')!;
    await click(section.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.getAttribute('aria-expanded') === 'false'));
    await settle(8);

    const rows = container.findAll((n) => n.nodeType === 1 && n.getAttribute('data-testid') === 'workflow-step');
    for (const row of rows) {
      const hint = byTestId(row, 'workflow-operation-hint')!;
      expect(hint.tagName).toBe('P');
      expect(hint.textContent).toBe('Read a metric series for the incident window.');
      const operation = byTag(row, 'select').find((n) => n.getAttribute('aria-label') === 'Operation')!;
      expect(operation.getAttribute('aria-describedby')).toBe(hint.getAttribute('id'));
      // No option carries the description as hover-only text any more.
      expect(byTag(operation, 'option').every((o) => o.getAttribute('title') === null)).toBe(true);
    }
    // The two rows get distinct ids.
    const ids = rows.map((r) => byTestId(r, 'workflow-operation-hint')!.getAttribute('id'));
    expect(new Set(ids).size).toBe(2);
  });

  it('shows no description line while no operation is chosen', async () => {
    getMock.mockResolvedValue({ stages: { triggered: { querySteps: [step('s1', { operation: '' })], actionSteps: [] } } });
    mounted = await open();
    const { container } = mounted;
    await click(byTestId(container, 'workflow-stage-triggered')!.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.getAttribute('aria-expanded') === 'false'));
    await settle(8);
    expect(byTestId(container, 'workflow-step')).not.toBeNull();
    expect(byTestId(container, 'workflow-operation-hint')).toBeNull();
    const operation = byTag(container, 'select').find((n) => n.getAttribute('aria-label') === 'Operation')!;
    expect(operation.getAttribute('aria-describedby')).toBeNull();
  });

  it('the Landfall stage keeps its postmortem switch when opened', async () => {
    mounted = await open();
    const { container } = mounted;
    const section = byTestId(container, 'workflow-stage-landfall')!;
    await click(section.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.getAttribute('aria-expanded') === 'false'));
    expect(section.textContent).toContain('Surface the postmortem draft when this stage is reached');
    expect(byRole(section, 'switch')).toHaveLength(1);
  });

  it('shows no Save until something changes, then one sticky Save that PUTs the draft', async () => {
    mounted = await open();
    const { container } = mounted;
    expect(container.find((n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Unsaved changes')).toBeNull();

    // Add a step to an empty stage: it opens, and the bar appears.
    const converge = byTestId(container, 'workflow-stage-converging')!;
    await click(buttonByText(converge, 'Add step'));
    expect(converge.textContent).toContain('1 step');
    expect(container.find((n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Unsaved changes')).not.toBeNull();

    putMock.mockResolvedValue(CONFIG);
    await click(buttonByText(container, 'Save'));
    expect(putMock).toHaveBeenCalledTimes(1);
    const sent = putMock.mock.calls[0][1];
    expect(sent.stages.converging?.querySteps).toHaveLength(1);
    expect(sent.stages.triggered?.querySteps).toHaveLength(2);
  });

  it('Discard puts the stored workflow back', async () => {
    mounted = await open();
    const { container } = mounted;
    await click(buttonByText(byTestId(container, 'workflow-stage-mitigating')!, 'Add step'));
    expect(byTestId(container, 'workflow-stage-mitigating')?.textContent).toContain('1 step');
    await click(buttonByText(container, 'Discard changes'));
    expect(byTestId(container, 'workflow-stage-mitigating')?.textContent).toContain('No steps');
    expect(container.find((n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Unsaved changes')).toBeNull();
  });

  it('a refused save is shown as an alert and the changes stay', async () => {
    mounted = await open();
    const { container } = mounted;
    await click(buttonByText(byTestId(container, 'workflow-stage-converging')!, 'Add step'));
    putMock.mockRejectedValue(new Error('You must be an organization admin to change workflows.'));
    await click(buttonByText(container, 'Save'));
    await settle(8);
    const alerts = byRole(container, 'alert');
    expect(alerts.some((a) => a.textContent.includes('You must be an organization admin to change workflows.'))).toBe(true);
    expect(byTestId(container, 'workflow-stage-converging')?.textContent).toContain('1 step');
  });
});
