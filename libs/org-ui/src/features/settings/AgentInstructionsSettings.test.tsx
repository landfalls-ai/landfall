// AgentInstructionsSettings.test.tsx — specs/20261018-ui-overhaul (T066, FR-026). It carries over
// what `InstructionsSettings.test.tsx` and `admin/BeaconSettings.test.tsx` proved about the two
// screens this one replaces (the body with its sections preserved, a refused save, the 409
// conflict notice with its Reload, the 20,000 counter, the read-only member view) and adds the
// new layout: editor first, component guidance, three collapsed disclosures, the reply timing,
// one h2 per card, no mascot, a sticky Save only when there is something to save.
//
// Jest + `renderToStaticMarkup` for the first render; the loaded states mount through
// `testing/hostNode` (no jsdom here). The API modules are mocked wholesale: the real
// `../../api/instructions` pulls in `@landfall/warroom-ui`'s `import.meta`-using client.
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../../api', () => ({
  DEFAULT_CHAT_QUESTION_GRACE_MS: 20_000,
  getArchitectureMap: jest.fn(() => new Promise(() => undefined)),
  getAgentDefinition: jest.fn(() => new Promise(() => undefined)),
  getGovernanceSettings: jest.fn(() => new Promise(() => undefined)),
  setGovernanceSettings: jest.fn(),
}));
// `InstructionsConflictError`/`isInstructionsConflict` are reimplemented here (a `jest.mock`
// factory can't reference an out-of-scope class), byte-for-byte the same shape as the real ones.
jest.mock('../../api/instructions', () => {
  class InstructionsConflictError extends Error {
    readonly reason = 'instructions_conflict' as const;
    constructor(readonly current: unknown) {
      super('Someone else saved a newer version. Reload to see it, then reapply your change.');
      this.name = 'InstructionsConflictError';
    }
  }
  return {
    INSTRUCTIONS_BODY_MAX: 20_000,
    INSTRUCTIONS_SECTION_MAX: 4_000,
    getInstructions: jest.fn(() => new Promise(() => undefined)),
    putInstructions: jest.fn(),
    listInstructionVersions: jest.fn(() => Promise.resolve([])),
    InstructionsConflictError,
    isInstructionsConflict: (e: unknown) => e instanceof InstructionsConflictError,
  };
});

import { getAgentDefinition, getArchitectureMap, getGovernanceSettings } from '../../api';
import { InstructionsConflictError, getInstructions, listInstructionVersions, putInstructions } from '../../api/instructions';
import { buttonByText, byTag, byTestId, click, installHostGlobals, mountOn, settle, unmount, type HostNode, type Mounted } from '../../testing/hostNode';
import {
  AGENT_INSTRUCTIONS_EMPTY,
  AGENT_INSTRUCTIONS_GUARDRAIL,
  AGENT_INSTRUCTIONS_TITLE,
  AgentInstructionsSettings,
} from './AgentInstructionsSettings';
import { INSTRUCTIONS_CONFLICT_MESSAGE } from './instructionsModel';

const getMock = getInstructions as jest.MockedFunction<typeof getInstructions>;
const putMock = putInstructions as jest.MockedFunction<typeof putInstructions>;
const versionsMock = listInstructionVersions as jest.MockedFunction<typeof listInstructionVersions>;
const mapMock = getArchitectureMap as jest.MockedFunction<typeof getArchitectureMap>;
const defMock = getAgentDefinition as jest.MockedFunction<typeof getAgentDefinition>;
const govMock = getGovernanceSettings as jest.MockedFunction<typeof getGovernanceSettings>;

const element = (id: string, title: string, status = 'active') =>
  ({ id, title, status, elementType: 'service', elementKey: `svc:${title}` }) as unknown as Awaited<ReturnType<typeof getArchitectureMap>>['elements'][number];

const VIEW = {
  version: 3,
  body: 'Prioritize the payments service.',
  componentSections: { 'el-1': 'checkout-api owns the cart.' },
  updatedAt: '2026-09-21T10:00:00.000Z',
  updatedBy: 'Maya',
};
const DEFINITION = { defaultInstructions: 'Default guidance for every organization.', hardRules: 'Fixed rules that always apply.', orgInstructions: null };

const textareas = (c: HostNode): HostNode[] => byTag(c, 'textarea');
const typeInto = async (node: HostNode, value: string): Promise<void> => {
  await act(async () => {
    (node.reactProps()['onChange'] as (e: unknown) => void)({ target: { value } });
  });
  await settle();
};

beforeAll(installHostGlobals);

beforeEach(() => {
  getMock.mockReset();
  putMock.mockReset();
  versionsMock.mockReset();
  mapMock.mockReset();
  defMock.mockReset();
  govMock.mockReset();
  versionsMock.mockResolvedValue([]);
  defMock.mockResolvedValue(DEFINITION);
  govMock.mockReturnValue(new Promise(() => undefined));
  mapMock.mockResolvedValue({
    elements: [element('el-1', 'checkout-api'), element('el-2', 'payments-db'), element('el-3', 'gone', 'deleted')],
    relationships: [],
    conflicts: [],
  } as unknown as Awaited<ReturnType<typeof getArchitectureMap>>);
});

describe('AgentInstructionsSettings (first render)', () => {
  it('renders the loading state under one h2 before the read resolves, for admins and members alike', () => {
    getMock.mockImplementation(() => new Promise(() => undefined));
    for (const isAdmin of [true, false]) {
      const html = renderToStaticMarkup(<AgentInstructionsSettings slug="acme" isAdmin={isAdmin} />);
      expect(html).toContain('data-testid="agent-instructions-settings"');
      expect(html).toContain(AGENT_INSTRUCTIONS_TITLE);
      expect(html).toContain('Loading');
      expect(html).not.toContain('<textarea');
      expect(html).not.toContain('<h1');
    }
  });
});

describe('AgentInstructionsSettings (admin)', () => {
  let mounted: Mounted | null = null;
  afterEach(async () => {
    await unmount(mounted);
    mounted = null;
  });
  const open = async (): Promise<Mounted> => {
    getMock.mockResolvedValue(VIEW);
    mounted = await mountOn(<AgentInstructionsSettings slug="acme" isAdmin />);
    return mounted;
  };
  const saveBar = (c: HostNode): HostNode | null => c.find((n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Unsaved changes');

  it('is one editor-first section: one h2, no h1, no mascot, no eyebrow, and the removed sentences gone', async () => {
    const { container } = await open();
    const text = container.textContent;
    // This card's title, then the reply timing that moved here from Governance.
    expect(byTag(container, 'h2').map((h) => h.textContent)).toEqual([AGENT_INSTRUCTIONS_TITLE, 'Unanswered questions']);
    expect(byTag(container, 'h1')).toHaveLength(0);
    expect(byTag(container, 'img')).toHaveLength(0);
    for (const gone of ['Investigating agent', 'What Beacon does for every organization', 'Settings → Investigation', 'under Settings', 'Beacon is Landfall']) {
      expect(text).not.toContain(gone);
    }
    // The page help is an info tip, not a paragraph.
    expect(byTag(container, 'button').some((b) => b.getAttribute('aria-label') === 'About agent instructions')).toBe(true);
  });

  it('puts the editor before the component guidance, the disclosures and the reply timing', async () => {
    const { container } = await open();
    const text = container.textContent;
    const order = [
      text.indexOf('32/20,000'),
      text.indexOf('Component guidance'),
      text.indexOf('View default instructions'),
      text.indexOf('Security rules'),
      text.indexOf('Version history'),
      text.indexOf('Unanswered questions'),
    ];
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The first text area on the page is the instructions editor itself.
    const areas = textareas(container);
    expect(areas).toHaveLength(2); // the body and one component section
    expect(areas[0].getAttribute('aria-label')).toBe('Instructions');
    expect(areas[0].getAttribute('maxLength')).toBe('20000');
    expect(areas[1].getAttribute('maxLength')).toBe('4000');
  });

  it('keeps the counter, the version line, the guardrail line and Use the default instructions beside the editor', async () => {
    const { container } = await open();
    expect(byTestId(container, 'instructions-counter')?.textContent).toBe('32/20,000');
    expect(container.textContent).toContain('current: v3 · saved by Maya');
    expect(container.textContent).toContain('Tone and guidance only. This cannot grant access or skip human approval.');
    expect(AGENT_INSTRUCTIONS_GUARDRAIL).toBe('Tone and guidance only. This cannot grant access or skip human approval.');
    expect(buttonByText(container, 'Use the default instructions')).not.toBeNull();
    expect(buttonByText(container, 'Revert to default')).toBeNull();
  });

  it('lists the component sections, and the pick-list offers only components without one, never a deleted one', async () => {
    const { container } = await open();
    expect(container.textContent).toContain('checkout-api');
    const options = container.findAll((n) => n.nodeType === 1 && n.tagName === 'OPTION').map((o) => o.textContent);
    expect(options).toContain('payments-db');
    expect(options).not.toContain('checkout-api');
    expect(options).not.toContain('gone');
    expect(byTag(container, 'button').some((b) => b.getAttribute('aria-label') === 'About component guidance')).toBe(true);
  });

  it('collapses the default instructions, the security rules and the version history, and keeps their text', async () => {
    versionsMock.mockResolvedValue([
      { version: 3, actorId: 'Maya', createdAt: '2026-09-21T10:00:00.000Z', bodyLength: 32 },
      { version: 2, actorId: 'Ria', createdAt: '2026-09-20T10:00:00.000Z', bodyLength: 12 },
    ]);
    const { container } = await open();
    expect(versionsMock).toHaveBeenCalledWith('acme');
    const disclosures = [byTestId(container, 'agent-default-instructions'), byTestId(container, 'agent-security-rules'), byTestId(container, 'agent-version-history')];
    for (const d of disclosures) {
      expect(d?.tagName).toBe('DETAILS');
      expect(d?.getAttribute('open')).toBeNull();
    }
    expect(disclosures[0]?.textContent).toContain('Default guidance for every organization.');
    expect(disclosures[1]?.textContent).toContain('Fixed. These always apply and cannot be edited.');
    expect(disclosures[1]?.textContent).toContain('Fixed rules that always apply.');
    expect(byTestId(container, 'instructions-versions')?.textContent).toContain('v3 (current) · saved by Maya');
    expect(byTestId(container, 'instructions-versions')?.textContent).toContain('v2 · saved by Ria');
  });

  it('keeps the editor usable when the default instructions cannot be loaded, and says so inside the disclosure', async () => {
    defMock.mockRejectedValue(new Error('boom'));
    const { container } = await open();
    expect(textareas(container)).toHaveLength(2);
    expect(byTestId(container, 'agent-default-instructions')?.textContent).toContain('Could not load the default instructions.');
    expect(byTestId(container, 'agent-security-rules')?.textContent).toContain('Could not load the security rules.');
  });

  it('shows the reply timing card (moved here from Governance)', async () => {
    const { container } = await open();
    expect(byTestId(container, 'chat-question-grace-config')).not.toBeNull();
    expect(govMock).toHaveBeenCalledWith('acme');
  });

  it('shows no Save bar until the draft differs from the stored version', async () => {
    const { container } = await open();
    expect(saveBar(container)).toBeNull();
    await typeInto(textareas(container)[0], 'Prioritize payments and checkout.');
    expect(saveBar(container)).not.toBeNull();
    expect(buttonByText(container, 'Save')).not.toBeNull();
  });

  it('Save PUTs the body with the sections preserved and the base version, then shows the new version', async () => {
    putMock.mockResolvedValue({ ...VIEW, version: 4, body: 'Prioritize payments and checkout.' });
    versionsMock.mockResolvedValue([{ version: 4, actorId: 'Maya', createdAt: '', bodyLength: 33 }]);
    const { container } = await open();
    await typeInto(textareas(container)[0], 'Prioritize payments and checkout.');
    await click(buttonByText(container, 'Save'));
    await settle();
    expect(putMock).toHaveBeenCalledWith('acme', {
      body: 'Prioritize payments and checkout.',
      componentSections: { 'el-1': 'checkout-api owns the cart.' },
      baseVersion: 3,
    });
    expect(container.textContent).toContain('Saved as v4.');
    expect(container.textContent).toContain('current: v4');
    expect(saveBar(container)).toBeNull();
  });

  it('one Save carries a section edit as well, so neither half overwrites the other', async () => {
    putMock.mockResolvedValue({ ...VIEW, version: 4, componentSections: { 'el-1': 'checkout-api owns the cart and checkout.' } });
    const { container } = await open();
    await typeInto(textareas(container)[1], 'checkout-api owns the cart and checkout.');
    await click(buttonByText(container, 'Save'));
    expect(putMock).toHaveBeenCalledWith('acme', {
      body: 'Prioritize the payments service.',
      componentSections: { 'el-1': 'checkout-api owns the cart and checkout.' },
      baseVersion: 3,
    });
  });

  it('Use the default instructions empties the editor without saving, says what empty means, and Discard brings the guidance back', async () => {
    const { container } = await open();
    // With guidance written, there is nothing to explain.
    expect(byTestId(container, 'instructions-empty')).toBeNull();
    await click(buttonByText(container, 'Use the default instructions'));
    expect(putMock).not.toHaveBeenCalled();
    expect(textareas(container)[0].reactProps()['value']).toBe('');
    // The editor is empty, not blank-prompt: the defaults still apply, and the line beside it says so.
    expect(byTestId(container, 'instructions-empty')?.textContent).toBe(AGENT_INSTRUCTIONS_EMPTY);
    expect(saveBar(container)).not.toBeNull();
    await click(buttonByText(container, 'Discard changes'));
    expect(textareas(container)[0].reactProps()['value']).toBe('Prioritize the payments service.');
    expect(saveBar(container)).toBeNull();
  });

  it('adds a component section from the pick-list and removes one, both as draft changes', async () => {
    const { container } = await open();
    const select = byTag(container, 'select')[0];
    await act(async () => {
      (select.reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'el-2' } });
    });
    await settle();
    await click(buttonByText(container, 'Add section'));
    expect(textareas(container)).toHaveLength(3);
    expect(container.textContent).toContain('payments-db');
    expect(saveBar(container)).not.toBeNull();
    // Remove the first section (checkout-api).
    await click(container.find((n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Remove the section for checkout-api'));
    expect(textareas(container)).toHaveLength(2);
    expect(putMock).not.toHaveBeenCalled();
  });

  it('a refused save is shown as an alert and the draft is kept', async () => {
    putMock.mockRejectedValue(new Error('You must be an organization admin to change the instructions.'));
    const { container } = await open();
    await typeInto(textareas(container)[0], 'changed');
    await click(buttonByText(container, 'Save'));
    const alert = container.find((n) => n.nodeType === 1 && n.getAttribute('role') === 'alert');
    expect(alert?.textContent).toContain('You must be an organization admin');
    expect(textareas(container)[0].reactProps()['value']).toBe('changed');
  });

  it('a stale save (409) is a distinct, non-destructive notice with a Reload control: the draft is kept, never auto-merged', async () => {
    putMock.mockRejectedValue(
      new InstructionsConflictError({ version: 4, body: 'New guidance from admin B.', componentSections: { 'el-1': 'checkout-api owns the cart.', compB: 'Owned by team B' } }),
    );
    const { container } = await open();
    await typeInto(textareas(container)[0], 'my in-progress edit');
    await click(buttonByText(container, 'Save'));

    expect(putMock).toHaveBeenCalledWith('acme', {
      body: 'my in-progress edit',
      componentSections: { 'el-1': 'checkout-api owns the cart.' },
      baseVersion: 3,
    });
    expect(container.textContent).toContain(INSTRUCTIONS_CONFLICT_MESSAGE);
    expect(container.textContent).not.toContain('Saved as v');
    // The draft is untouched: no silent resync, no merge, and no second read.
    expect(textareas(container)[0].reactProps()['value']).toBe('my in-progress edit');
    expect(getMock).toHaveBeenCalledTimes(1);
    const reload = buttonByText(container, 'Reload');
    expect(reload).not.toBeNull();

    // Reload is the explicit, deliberate way out.
    getMock.mockResolvedValue({ version: 4, body: 'New guidance from admin B.', componentSections: { 'el-1': 'checkout-api owns the cart.', compB: 'Owned by team B' } });
    await click(reload);
    await settle();
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain(INSTRUCTIONS_CONFLICT_MESSAGE);
    expect(container.textContent).toContain('current: v4');
    expect(textareas(container)[0].reactProps()['value']).toBe('New guidance from admin B.');
  });
});

describe('AgentInstructionsSettings (member)', () => {
  let mounted: Mounted | null = null;
  afterEach(async () => {
    await unmount(mounted);
    mounted = null;
  });

  it('is read-only: the body and sections as text, no text area, no Save, and no versions or default-instructions call', async () => {
    getMock.mockResolvedValue(VIEW);
    mounted = await mountOn(<AgentInstructionsSettings slug="acme" isAdmin={false} />);
    const { container } = mounted;
    expect(byTestId(container, 'agent-instructions-settings')?.getAttribute('data-mode')).toBe('member');
    expect(textareas(container)).toHaveLength(0);
    expect(buttonByText(container, 'Save')).toBeNull();
    expect(byTag(container, 'h2').map((h) => h.textContent)).toEqual([AGENT_INSTRUCTIONS_TITLE]);
    expect(container.textContent).toContain("Maintained by the organization's owners and admins.");
    expect(container.textContent).toContain('Prioritize the payments service.');
    expect(container.textContent).toContain('checkout-api owns the cart.');
    expect(container.textContent).toContain('current: v3 · saved by Maya');
    expect(versionsMock).not.toHaveBeenCalled();
    expect(defMock).not.toHaveBeenCalled();
    // The reply timing is an admin setting.
    expect(byTestId(container, 'chat-question-grace-config')).toBeNull();
  });

  it('an empty document says so rather than showing a blank', async () => {
    getMock.mockResolvedValue({ version: 0, body: '', componentSections: {} });
    mounted = await mountOn(<AgentInstructionsSettings slug="acme" isAdmin={false} />);
    expect(mounted.container.textContent).toContain('No instructions have been written yet.');
    expect(mounted.container.textContent).toContain('No version saved yet');
  });
});

describe('AgentInstructionsSettings (what it binds to)', () => {
  it('writes the instructions document, never the legacy agent-definition column, and sends the loaded base version (FR-025)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const src = require('node:fs').readFileSync(require.resolve('./AgentInstructionsSettings.tsx'), 'utf8') as string;
    expect(src).toContain("from '../../api/instructions'");
    expect(src).not.toContain('putAgentDefinition');
    expect(src).toContain('componentSections: sections');
    expect(src).toContain('baseVersion: view?.version');
  });
});
