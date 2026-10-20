// oncall.mount.test.tsx — the stateful parts of the On-call tab, mounted onto the
// minimal host in `testing/hostNode` (no jsdom), specs/20261018-ui-overhaul (T059).
// The string-render tests in oncall.test.tsx and routing.test.tsx cover what each
// panel shows; these cover what needs state: the tab you are on and the URL it is
// kept in, a menu item that asks before it deletes, an approval that asks before
// it grants. The API, the role, the dialog and the drawer are mocked: a Radix dialog
// needs a real DOM to mount, and its own render is tested in yourSettings.test.tsx and
// the ds Drawer tests. The drawer stand-in renders its body and footer while `open`.
import React, { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('@landfall/warroom-ui', () => {
  const actual = jest.requireActual<typeof import('@landfall/warroom-ui')>('@landfall/warroom-ui');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    Drawer: (p: { open: boolean; title: string; footer?: React.ReactNode; children?: React.ReactNode }) =>
      p.open ? R.createElement('div', { 'data-testid': 'drawer', 'data-title': p.title }, p.children, p.footer) : null,
  };
});

jest.mock('../shared/ConfirmDialog', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ConfirmDialog: (p: { title: string; message: string | readonly string[]; confirmLabel: string; onConfirm: () => void; onCancel: () => void; busy?: boolean; error?: string | null }) =>
      R.createElement(
        'div',
        { 'data-testid': 'confirm', 'data-title': p.title, 'data-busy': p.busy ? 'true' : 'false' },
        R.createElement('p', null, ([] as string[]).concat(p.message as string | string[]).join(' ')),
        p.error ? R.createElement('p', { 'data-testid': 'confirm-error' }, p.error) : null,
        R.createElement('button', { onClick: p.onCancel, disabled: p.busy }, 'Cancel'),
        R.createElement('button', { onClick: p.onConfirm }, p.confirmLabel),
      ),
  };
});
// The calendar has its own query and a clock; it is not what these tests are about.
// A button stands in for picking a window on it.
jest.mock('./ScheduleTimeline', () => ({
  ScheduleTimelineSection: (p: { scheduleId: string; onOverride: (w: { start: string; end: string }) => void }) =>
    jest.requireActual<typeof import('react')>('react').createElement(
      'div',
      { 'data-testid': 'timeline-stub', 'data-schedule': p.scheduleId },
      jest.requireActual<typeof import('react')>('react').createElement('button', { 'data-testid': 'pick-window', onClick: () => p.onOverride({ start: '2026-10-21T09:00', end: '2026-10-21T17:00' }) }, 'pick'),
    ),
}));
jest.mock('../../api/nativeOnCall', () => ({
  listSchedules: jest.fn(),
  getSchedule: jest.fn(),
  createSchedule: jest.fn(),
  updateSchedule: jest.fn(),
  archiveSchedule: jest.fn(),
  saveLayers: jest.fn(),
  createOverride: jest.fn(),
  deleteOverride: jest.fn(),
  listPolicies: jest.fn(),
  createPolicy: jest.fn(),
  updatePolicy: jest.fn(),
  archivePolicy: jest.fn(),
  getOnCallSource: jest.fn(),
  setOnCallSource: jest.fn(),
  getEscalationApproval: jest.fn(),
  grantEscalationApproval: jest.fn(),
  revokeEscalationApproval: jest.fn(),
  listRoutingRules: jest.fn(),
  createRoutingRule: jest.fn(),
  updateRoutingRule: jest.fn(),
  deleteRoutingRule: jest.fn(),
  reorderRoutingRules: jest.fn(),
  testRouting: jest.fn(),
  getAutoPageApproval: jest.fn(),
  grantAutoPageApproval: jest.fn(),
  revokeAutoPageApproval: jest.fn(),
}));
jest.mock('../../api', () => ({ listMembers: jest.fn() }));
jest.mock('../../hooks/useMyRole', () => ({ useMyRole: jest.fn() }));
jest.mock('../../hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ displayName: 'Cy Park', email: 'cy@example.test', name: 'Cy Park' }) }));
jest.mock('../contact/useContactStatus', () => ({ useContactStatus: () => new Map() }));

import * as api from '../../api/nativeOnCall';
import { listMembers } from '../../api';
import { orgHost } from '../../host';
import { useMyRole } from '../../hooks/useMyRole';
import { buttonByText, byRole, byTag, byTestId, click, installHostGlobals, mountOn, settle, unmount, type HostNode, type Mounted } from '../../testing/hostNode';
import { OnCallTab } from './OnCallTab';
import { PoliciesPanel } from './PoliciesPanel';
import { RoutingRulesPanel } from './RoutingRulesPanel';
import { AutoPageApprovalRow } from './SourcePanel';
import { AUTOPAGE_COPY } from './routingModel';
import type { PolicyView, RoutingRuleView } from '../../api/nativeOnCall';

const mocked = <T extends (...a: never[]) => unknown>(f: T): jest.MockedFunction<T> => f as unknown as jest.MockedFunction<T>;

const SCHEDULE = { id: 's1', name: 'Platform primary', timeZone: 'Europe/London', now: null, next: null, gapNow: true };
const DETAIL = { id: 's1', name: 'Platform primary', timeZone: 'Europe/London', layers: [], overrides: [], memberIssues: [] };
const POLICY: PolicyView = { id: 'p1', name: 'Main', repeat: 0, steps: [{ targets: [{ kind: 'schedule', id: 's1' }], waitMinutes: 5 }] };
const RULE: RoutingRuleView = {
  id: 'r1', position: 1, isCatchAll: false, name: 'Checkout critical', enabled: true,
  conditions: { sources: ['datadog'] }, action: { policy: { provider: 'native', id: 'p1' }, urgency: 'high' }, supportHours: null,
};
const NO_APPROVAL = { valid: false as const, reason: 'no-approval' as const };

beforeAll(() => {
  installHostGlobals();
  const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
  w.addEventListener ??= () => undefined;
  w.removeEventListener ??= () => undefined;
});

let mounted: Mounted | null = null;
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
  orgHost().writeQuery({ oncall: undefined });
  jest.clearAllMocks();
});

const textOf = (c: HostNode): string => c.textContent.replace(/\s+/g, ' ');
const menuTrigger = (c: HostNode, label: string): HostNode | null =>
  byTag(c, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu' && b.getAttribute('aria-label') === label) ?? null;
const menuItem = (c: HostNode, text: string): HostNode | null =>
  c.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem').find((n) => n.textContent.trim() === text) ?? null;
const withClient = (el: React.ReactElement): React.ReactElement => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>;

function seedApi(over: { rules?: RoutingRuleView[]; source?: api.OnCallSourceView } = {}): void {
  mocked(api.listSchedules).mockResolvedValue([SCHEDULE]);
  mocked(api.getSchedule).mockResolvedValue(DETAIL);
  mocked(api.listPolicies).mockResolvedValue([POLICY]);
  mocked(api.getOnCallSource).mockResolvedValue(over.source ?? { source: 'derived', defaultPolicyId: null, complete: false, derivedProvider: 'pagerduty' });
  mocked(api.getEscalationApproval).mockResolvedValue(NO_APPROVAL);
  mocked(api.getAutoPageApproval).mockResolvedValue({ valid: false, status: 'none', needsReapproval: false });
  mocked(api.listRoutingRules).mockResolvedValue(over.rules ?? [RULE]);
  mocked(listMembers).mockResolvedValue([{ userId: 'u1', displayName: 'Cy Park', role: 'admin' }] as never);
}

describe('OnCallTab', () => {
  it('an admin gets three tabs, the source as a chip, no lead line, and one New schedule', async () => {
    seedApi();
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true, isViewer: false, isReadOnly: false });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    expect(byRole(c, 'tab').map((t) => t.textContent)).toEqual(['Schedules', 'Escalation', 'Routing']);
    expect(byRole(c, 'tab')[0].getAttribute('aria-selected')).toBe('true');
    expect(byTestId(c, 'oc-source-chip')?.textContent).toContain('Source: PagerDuty');
    const text = textOf(c);
    expect(text).not.toContain('Build schedules and escalation policies here');
    expect(text).not.toContain('On-call comes from PagerDuty');
    // The source form and every create form are off the page.
    expect(byTestId(c, 'oc-source')).toBeNull();
    expect(byTestId(c, 'oc-schedule-form')).toBeNull();
    expect(byTestId(c, 'timeline-stub')).not.toBeNull();
    expect(text.match(/New schedule/g)).toHaveLength(1);
    expect(byRole(c, 'tabpanel')).toHaveLength(1);
  });

  it('opens on the tab named in the URL, and choosing a tab writes it back', async () => {
    seedApi();
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true, isViewer: false, isReadOnly: false });
    orgHost().writeQuery({ oncall: 'routing' });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    expect(byRole(c, 'tab')[2].getAttribute('aria-selected')).toBe('true');
    expect(byTestId(c, 'oc-routing')).not.toBeNull();
    expect(textOf(c)).toContain('Checkout critical');
    // Test rules and New rule: the tester is not on the page until asked for.
    expect(byTestId(c, 'oc-rule-tester')).toBeNull();
    await click(byRole(c, 'tab')[1]);
    expect(orgHost().readQuery('oncall')).toBe('escalation');
    expect(byTestId(c, 'oc-policies')).not.toBeNull();
    expect(byTestId(c, 'oc-approval')).not.toBeNull();
    expect(textOf(c)).toContain('Auto-escalation off: not approved.');
    await click(byRole(c, 'tab')[0]);
    // The first tab leaves the URL clean.
    expect(orgHost().readQuery('oncall')).toBeUndefined();
    expect(byTestId(c, 'oc-routing')).toBeNull();
  });

  it('shows the auto-paging approval as a status row atop Routing', async () => {
    seedApi();
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true, isViewer: false, isReadOnly: false });
    orgHost().writeQuery({ oncall: 'routing' });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const row = byTestId(mounted.container, 'oc-autopage-approval');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('Automatic paging has not been approved');
  });

  it('a member has Schedules and a read-only Routing, no Escalation, and a plain source label', async () => {
    seedApi();
    mocked(useMyRole).mockReturnValue({ role: 'responder', isAdmin: false, isLoading: false, ready: true, isViewer: false, isReadOnly: false });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    expect(byRole(c, 'tab').map((t) => t.textContent)).toEqual(['Schedules', 'Routing']);
    expect(byTestId(c, 'oc-source-chip')?.tagName).toBe('SPAN');
    expect(textOf(c)).not.toContain('New schedule');
    // A member who asks for the Escalation tab by URL lands on the first one.
    orgHost().writeQuery({ oncall: 'escalation' });
    await unmount(mounted);
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    expect(byRole(mounted.container, 'tab')[0].getAttribute('aria-selected')).toBe('true');
    expect(byTestId(mounted.container, 'oc-policies')).toBeNull();
  });

  it('a member of an organization with no rules has no tab bar at all', async () => {
    seedApi({ rules: [] });
    mocked(useMyRole).mockReturnValue({ role: 'responder', isAdmin: false, isLoading: false, ready: true, isViewer: false, isReadOnly: false });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    expect(byRole(mounted.container, 'tablist')).toHaveLength(0);
    expect(byTestId(mounted.container, 'oc-source-chip')).not.toBeNull();
  });

  it('keeps the page inside the text budget on every tab: no paragraph over 20 words', async () => {
    seedApi();
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true, isViewer: false, isReadOnly: false });
    for (const tab of [undefined, 'escalation', 'routing']) {
      orgHost().writeQuery({ oncall: tab });
      mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
      for (const p of byTag(mounted.container, 'p')) expect(p.textContent.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(20);
      await unmount(mounted);
      mounted = null;
    }
  });
});

// ---- the schedules tab, with drawers --------------------------------------------
const SECOND = { id: 's2', name: 'Platform secondary', timeZone: 'Europe/London', now: null, next: null, gapNow: true };
const DETAIL_2 = { ...DETAIL, id: 's2', name: 'Platform secondary' };
const LAYER_ROW = {
  id: 'l1', name: 'Primary', startsAtLocal: '2026-10-05T00:00', endsAtLocal: null, shift: { kind: 'weekly' as const },
  handoffTime: '09:00', memberUserIds: ['u1'], restrictions: [],
};

/** Type into a controlled field: deliver the change the way React's own handler gets it. */
async function type(node: HostNode | null | undefined, value: string): Promise<void> {
  if (!node) throw new Error('nothing to type into');
  const onChange = node.reactProps()['onChange'];
  if (typeof onChange !== 'function') throw new Error('the element has no onChange');
  await act(async () => {
    (onChange as (e: unknown) => void)({ target: { value } });
  });
  await settle();
}
const inputs = (c: HostNode): HostNode[] => byTag(c, 'input');
const drawer = (c: HostNode): HostNode | null => byTestId(c, 'drawer');
const drawerTitle = (c: HostNode): string | null => drawer(c)?.getAttribute('data-title') ?? null;
const detailTitle = (c: HostNode): string => c.find((n) => n.nodeType === 1 && n.tagName === 'H2' && n.getAttribute('class') === 'sh-title' && n.textContent.startsWith('Platform') && !n.textContent.includes('Schedules'))?.textContent ?? '';
const buttonsByText = (c: HostNode, text: string): HostNode[] => byTag(c, 'button').filter((b) => b.textContent.trim() === text);
const admin = (): void => {
  mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true, isViewer: false, isReadOnly: false });
};

describe('Edit schedule', () => {
  it('starts from the saved schedule every time, so an edit that was cancelled is not offered back', async () => {
    seedApi();
    admin();
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    const nameField = (): HostNode | undefined => inputs(c).find((i) => i.getAttribute('placeholder') === 'e.g. Platform primary');
    await click(menuTrigger(c, 'Actions for Platform primary'));
    await click(menuItem(c, 'Edit schedule'));
    expect(drawerTitle(c)).toBe('Edit schedule');
    expect(nameField()?.value).toBe('Platform primary');
    await type(nameField(), 'Renamed and then thought better of');
    expect(nameField()?.value).toBe('Renamed and then thought better of');
    await click(buttonByText(drawer(c) as HostNode, 'Cancel'));
    expect(drawer(c)).toBeNull();
    // Reopened: the saved name, and Save is off again because nothing differs.
    await click(menuTrigger(c, 'Actions for Platform primary'));
    await click(menuItem(c, 'Edit schedule'));
    expect(nameField()?.value).toBe('Platform primary');
    expect(buttonByText(drawer(c) as HostNode, 'Save')?.getAttribute('disabled')).not.toBeNull();
    expect(api.updateSchedule).not.toHaveBeenCalled();
  });
});

describe('Choosing another schedule', () => {
  it('keeps the previous schedule on screen, read-only, until the next arrives', async () => {
    seedApi();
    admin();
    mocked(api.listSchedules).mockResolvedValue([SCHEDULE, SECOND]);
    let release: (d: typeof DETAIL_2) => void = () => undefined;
    mocked(api.getSchedule).mockImplementation(((_slug: string, id: string) =>
      id === 's2' ? new Promise((resolve) => { release = resolve as typeof release; }) : Promise.resolve(DETAIL)) as never);
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    const pane = (): HostNode | null => c.find((n) => n.nodeType === 1 && (n.getAttribute('class') ?? '').startsWith('oc-split-detail'));
    const split = (): string => c.find((n) => n.nodeType === 1 && (n.getAttribute('class') ?? '').startsWith('oc-split '))?.getAttribute('class') ?? '';
    expect(detailTitle(c)).toBe('Platform primary');
    expect(pane()?.getAttribute('class')).toBe('oc-split-detail');
    await click(byTestId(c, 'oc-schedule') && byTag(c, 'button').filter((b) => b.getAttribute('data-testid') === 'oc-schedule')[1]);
    // The second schedule is chosen and its detail has not come: the first stays, dimmed and inert.
    expect(detailTitle(c)).toBe('Platform primary');
    expect(pane()?.getAttribute('class')).toContain('oc-split-detail--stale');
    expect(pane()?.getAttribute('aria-busy')).toBe('true');
    expect(pane()?.getAttribute('inert')).toBe('');
    // The list never left its column for the solo layout.
    expect(split()).not.toContain('oc-split--solo');
    // Nothing is acted on through the old detail.
    expect(byTestId(c, 'timeline-stub')?.getAttribute('data-schedule')).toBe('s1');
    await act(async () => {
      release(DETAIL_2);
    });
    await settle();
    expect(detailTitle(c)).toBe('Platform secondary');
    expect(pane()?.getAttribute('class')).toBe('oc-split-detail');
    expect(pane()?.getAttribute('inert')).toBeNull();
    expect(byTestId(c, 'timeline-stub')?.getAttribute('data-schedule')).toBe('s2');
  });
});

describe('Add override', () => {
  const addButtons = (c: HostNode): HostNode[] => buttonsByText(c, 'Add override');
  const field = (c: HostNode, label: string): HostNode | undefined => {
    const d = drawer(c) as HostNode;
    return d.find((n) => n.nodeType === 1 && ['INPUT', 'SELECT'].includes(n.tagName) && n.getAttribute('id') === d.find((l) => l.nodeType === 1 && l.tagName === 'LABEL' && l.textContent.startsWith(label))?.getAttribute('for')) ?? undefined;
  };

  it('is a button that opens a drawer, not a form always on the page', async () => {
    seedApi();
    admin();
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    expect(drawer(c)).toBeNull();
    expect(inputs(c).filter((i) => i.getAttribute('type') === 'datetime-local')).toHaveLength(0);
    expect(addButtons(c)).toHaveLength(1);
    await click(addButtons(c)[0]);
    expect(drawerTitle(c)).toBe('Add override');
    expect(inputs(drawer(c) as HostNode).filter((i) => i.getAttribute('type') === 'datetime-local')).toHaveLength(2);
  });

  it('closes after it is saved, and stays open with the reason when it is not', async () => {
    seedApi();
    admin();
    mocked(api.createOverride).mockRejectedValueOnce(new Error('That window overlaps another override.'));
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    await click(addButtons(c)[0]);
    await type(field(c, 'From'), '2026-10-21T09:00');
    await type(field(c, 'Until'), '2026-10-21T17:00');
    await click(addButtons(c)[addButtons(c).length - 1]);
    expect(api.createOverride).toHaveBeenCalledWith('acme', 's1', { userId: 'u1', startsAt: '2026-10-21T08:00:00.000Z', endsAt: '2026-10-21T16:00:00.000Z' });
    expect(drawer(c)).not.toBeNull();
    expect(drawer(c)?.textContent).toContain('That window overlaps another override.');
    mocked(api.createOverride).mockResolvedValueOnce(undefined as never);
    await click(addButtons(c)[addButtons(c).length - 1]);
    expect(api.createOverride).toHaveBeenCalledTimes(2);
    expect(drawer(c)).toBeNull();
  });

  it('asks before sending a form with nothing in it', async () => {
    seedApi();
    admin();
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    await click(addButtons(c)[0]);
    await click(addButtons(c)[addButtons(c).length - 1]);
    expect(api.createOverride).not.toHaveBeenCalled();
    expect(drawer(c)?.textContent).toContain('Choose a start and an end.');
  });

  it('a window picked on the calendar opens it with the times filled in, once', async () => {
    seedApi();
    admin();
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    await click(byTestId(c, 'pick-window'));
    expect(drawerTitle(c)).toBe('Add override');
    expect(field(c, 'From')?.value).toBe('2026-10-21T09:00');
    expect(field(c, 'Until')?.value).toBe('2026-10-21T17:00');
    await click(buttonByText(drawer(c) as HostNode, 'Cancel'));
    expect(drawer(c)).toBeNull();
    // Leaving the tab and coming back does not reopen a pick that was already dealt with.
    await click(byRole(c, 'tab')[1]);
    await click(byRole(c, 'tab')[0]);
    expect(drawer(c)).toBeNull();
    // The button opens it empty, not with the old pick.
    await click(addButtons(c)[0]);
    expect(field(c, 'From')?.value).toBe('');
  });
});

describe('Layers', () => {
  it('are listed on the page and edited in a drawer that forgets what was not saved', async () => {
    seedApi();
    admin();
    mocked(api.getSchedule).mockResolvedValue({ ...DETAIL, layers: [LAYER_ROW] });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    const layerNames = (): HostNode[] => inputs(drawer(c) as HostNode).filter((i) => i.getAttribute('maxlength') === '100' || i.reactProps()['maxLength'] === 100);
    expect(drawer(c)).toBeNull();
    expect(byTestId(c, 'oc-layers')?.textContent).toContain('Weekly, handoff 09:00. Cy Park.');
    expect(byTestId(c, 'oc-layers')?.textContent).not.toContain('Add a layer');
    await click(buttonByText(c, 'Edit layers'));
    expect(drawerTitle(c)).toBe('Edit layers');
    expect(layerNames()).toHaveLength(1);
    await click(buttonByText(drawer(c) as HostNode, 'Add a layer'));
    expect(layerNames()).toHaveLength(2);
    await click(buttonByText(drawer(c) as HostNode, 'Cancel'));
    expect(drawer(c)).toBeNull();
    // The page still lists one layer, and the editor reopens with one.
    expect(byTestId(c, 'oc-layers')?.textContent).not.toContain('Layer 2');
    await click(buttonByText(c, 'Edit layers'));
    expect(layerNames()).toHaveLength(1);
    expect(api.saveLayers).not.toHaveBeenCalled();
  });

  it('closes the drawer once the layers are saved', async () => {
    seedApi();
    admin();
    mocked(api.getSchedule).mockResolvedValue({ ...DETAIL, layers: [LAYER_ROW] });
    mocked(api.saveLayers).mockResolvedValue({ ...DETAIL, layers: [LAYER_ROW] });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    await click(buttonByText(c, 'Edit layers'));
    await click(buttonByText(drawer(c) as HostNode, 'Save layers'));
    expect(api.saveLayers).toHaveBeenCalledTimes(1);
    expect(drawer(c)).toBeNull();
  });
});

describe('Archive and delete ask first', () => {
  const policies = (onArchive: jest.Mock): React.ReactElement => (
    <PoliciesPanel policies={[POLICY]} schedules={[]} members={[]} defaultPolicyId={null} editing={null} editingId={null} onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onArchive={onArchive} />
  );
  const rules = (onDelete: jest.Mock): React.ReactElement => (
    <RoutingRulesPanel
      rules={[RULE]} policies={[POLICY]} isAdmin pagerDutySource={false} zones={['UTC']} defaultZone="UTC" editing={null} editingId={null}
      onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onDelete={onDelete} onToggle={jest.fn()} onMove={jest.fn()} onTest={jest.fn()}
    />
  );

  it('Archive policy: the menu item opens the question; only the confirming button archives', async () => {
    const onArchive = jest.fn();
    mounted = await mountOn(policies(onArchive));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Main'));
    await click(menuItem(c, 'Archive'));
    expect(onArchive).not.toHaveBeenCalled();
    expect(byTestId(c, 'confirm')?.textContent).toContain('Archive Main? It will no longer be used for paging.');
    await click(buttonByText(c, 'Cancel'));
    expect(byTestId(c, 'confirm')).toBeNull();
    expect(onArchive).not.toHaveBeenCalled();
    await click(menuTrigger(c, 'Actions for Main'));
    await click(menuItem(c, 'Archive'));
    await click(buttonByText(c, 'Archive policy'));
    expect(onArchive).toHaveBeenCalledWith('p1');
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('Delete rule: the menu item opens the question; only the confirming button deletes', async () => {
    const onDelete = jest.fn();
    mounted = await mountOn(rules(onDelete));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Checkout critical'));
    await click(menuItem(c, 'Delete'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(byTestId(c, 'confirm')?.textContent).toContain('Delete Checkout critical? Its alerts go to the next matching rule.');
    await click(buttonByText(c, 'Cancel'));
    expect(onDelete).not.toHaveBeenCalled();
    await click(menuTrigger(c, 'Actions for Checkout critical'));
    await click(menuItem(c, 'Delete'));
    await click(buttonByText(c, 'Delete rule'));
    expect(onDelete).toHaveBeenCalledWith('r1');
  });
});

describe('Archive, delete and approve wait for the result', () => {
  const policies = (onArchive: jest.Mock, defaultPolicyId: string | null = null): React.ReactElement => (
    <PoliciesPanel policies={[POLICY]} schedules={[]} members={[]} defaultPolicyId={defaultPolicyId} editing={null} editingId={null} onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onArchive={onArchive} />
  );
  const rules = (onDelete: jest.Mock): React.ReactElement => (
    <RoutingRulesPanel
      rules={[RULE]} policies={[POLICY]} isAdmin pagerDutySource={false} zones={['UTC']} defaultZone="UTC" editing={null} editingId={null}
      onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onDelete={onDelete} onToggle={jest.fn()} onMove={jest.fn()} onTest={jest.fn()}
    />
  );
  const confirmBusy = (c: HostNode): string | null => byTestId(c, 'confirm')?.getAttribute('data-busy') ?? null;

  it('Archive policy: busy while it runs, closed once it succeeds', async () => {
    let finish: () => void = () => undefined;
    const onArchive = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    mounted = await mountOn(policies(onArchive));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Main'));
    await click(menuItem(c, 'Archive'));
    await click(buttonByText(c, 'Archive policy'));
    expect(onArchive).toHaveBeenCalledWith('p1');
    // Still open and busy: nothing has happened yet.
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(confirmBusy(c)).toBe('true');
    await act(async () => {
      finish();
    });
    await settle();
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('Archive policy: a failure stays in the dialog with its reason, and trying again can still succeed', async () => {
    const onArchive = jest.fn().mockRejectedValueOnce(new Error('That policy is still the default.')).mockResolvedValueOnce(undefined);
    mounted = await mountOn(policies(onArchive));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Main'));
    await click(menuItem(c, 'Archive'));
    await click(buttonByText(c, 'Archive policy'));
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(byTestId(c, 'confirm-error')?.textContent).toBe('That policy is still the default.');
    expect(confirmBusy(c)).toBe('false');
    await click(buttonByText(c, 'Archive policy'));
    expect(onArchive).toHaveBeenCalledTimes(2);
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('Archive policy: cancelling a failed attempt forgets the failure', async () => {
    const onArchive = jest.fn().mockRejectedValueOnce(new Error('Nope.'));
    mounted = await mountOn(policies(onArchive));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Main'));
    await click(menuItem(c, 'Archive'));
    await click(buttonByText(c, 'Archive policy'));
    expect(byTestId(c, 'confirm-error')).not.toBeNull();
    await click(buttonByText(c, 'Cancel'));
    await click(menuTrigger(c, 'Actions for Main'));
    await click(menuItem(c, 'Archive'));
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(byTestId(c, 'confirm-error')).toBeNull();
  });

  it('the default policy keeps its Archive item and says why it cannot be archived, without asking', async () => {
    const onArchive = jest.fn();
    mounted = await mountOn(policies(onArchive, 'p1'));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Main'));
    await click(menuItem(c, 'Archive'));
    expect(byTestId(c, 'confirm')).toBeNull();
    expect(onArchive).not.toHaveBeenCalled();
    expect(textOf(c)).toContain('Main is the default policy, so it cannot be archived. Choose another default first.');
    await click(buttonByText(c, 'Dismiss'));
    expect(textOf(c)).not.toContain('Choose another default first');
  });

  it('Delete rule: a failure stays in the dialog with its reason, and the rule is deleted on the retry', async () => {
    const onDelete = jest.fn().mockRejectedValueOnce(new Error('Could not reach the server.')).mockResolvedValueOnce(undefined);
    mounted = await mountOn(rules(onDelete));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Checkout critical'));
    await click(menuItem(c, 'Delete'));
    await click(buttonByText(c, 'Delete rule'));
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(byTestId(c, 'confirm-error')?.textContent).toBe('Could not reach the server.');
    await click(buttonByText(c, 'Delete rule'));
    expect(onDelete).toHaveBeenCalledTimes(2);
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('Approve auto-paging: busy while it runs; a failure stays in the dialog; the retry closes it', async () => {
    let fail: (e: Error) => void = () => undefined;
    const onGrant = jest
      .fn()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { fail = reject; }))
      .mockResolvedValueOnce(undefined);
    mounted = await mountOn(<AutoPageApprovalRow approval={{ valid: false, status: 'none', needsReapproval: false }} onGrant={onGrant} onRevoke={jest.fn()} />);
    const c = mounted.container;
    const confirmButton = (): HostNode => {
      const buttons = byTag(c, 'button').filter((b) => b.textContent.trim() === 'Approve auto-paging');
      return buttons[buttons.length - 1];
    };
    await click(buttonByText(c, 'Approve auto-paging'));
    await click(confirmButton());
    expect(confirmBusy(c)).toBe('true');
    expect(byTestId(c, 'confirm')).not.toBeNull();
    await act(async () => {
      fail(new Error('Could not approve auto-paging right now.'));
    });
    await settle();
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(confirmBusy(c)).toBe('false');
    expect(byTestId(c, 'confirm-error')?.textContent).toBe('Could not approve auto-paging right now.');
    await click(confirmButton());
    expect(onGrant).toHaveBeenCalledTimes(2);
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('Archive schedule (the tab): stays open with the reason when the server refuses, and archives that schedule on the retry', async () => {
    seedApi();
    admin();
    mocked(api.archiveSchedule).mockRejectedValueOnce(new Error('A policy still uses this schedule.')).mockResolvedValueOnce(undefined as never);
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for Platform primary'));
    await click(menuItem(c, 'Archive schedule'));
    expect(byTestId(c, 'confirm')?.textContent).toContain('Archive Platform primary? Nobody will be on call from it.');
    await click(buttonByText(c, 'Archive schedule'));
    expect(api.archiveSchedule).toHaveBeenCalledWith('acme', 's1');
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(byTestId(c, 'confirm-error')?.textContent).toBe('A policy still uses this schedule.');
    // The page behind carries no second copy of the failure.
    expect(textOf(c).split('A policy still uses this schedule.').length - 1).toBe(1);
    await click(buttonByText(c, 'Archive schedule'));
    expect(api.archiveSchedule).toHaveBeenCalledTimes(2);
    expect(byTestId(c, 'confirm')).toBeNull();
  });
});

describe('Reordering rules', () => {
  const RULE_2: RoutingRuleView = { ...RULE, id: 'r2', position: 2, name: 'Billing warning' };
  const openRouting = async (): Promise<HostNode> => {
    seedApi({ rules: [RULE, RULE_2] });
    admin();
    orgHost().writeQuery({ oncall: 'routing' });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    return mounted.container;
  };

  it('Move down sends the new order of the rule ids, and the end rules lose the item that cannot apply', async () => {
    mocked(api.reorderRoutingRules).mockResolvedValue([] as never);
    const c = await openRouting();
    await click(menuTrigger(c, 'Actions for Checkout critical'));
    expect(menuItem(c, 'Move up')).toBeNull();
    expect(menuItem(c, 'Move down')).not.toBeNull();
    await click(menuItem(c, 'Move down'));
    expect(api.reorderRoutingRules).toHaveBeenCalledTimes(1);
    expect(api.reorderRoutingRules).toHaveBeenCalledWith('acme', ['r2', 'r1']);
  });

  it('Move up on the second rule sends the order the other way, and a refusal shows on the page', async () => {
    mocked(api.reorderRoutingRules).mockRejectedValueOnce(new Error('The rules changed. Reload and try again.'));
    const c = await openRouting();
    await click(menuTrigger(c, 'Actions for Billing warning'));
    expect(menuItem(c, 'Move down')).toBeNull();
    await click(menuItem(c, 'Move up'));
    expect(api.reorderRoutingRules).toHaveBeenCalledWith('acme', ['r2', 'r1']);
    expect(textOf(c)).toContain('The rules changed. Reload and try again.');
  });
});

describe('Approve auto-paging asks first', () => {
  it('Approve opens a question that says what approving does; only confirming grants', async () => {
    const onGrant = jest.fn();
    mounted = await mountOn(<AutoPageApprovalRow approval={{ valid: false, status: 'none', needsReapproval: false }} onGrant={onGrant} onRevoke={jest.fn()} />);
    const c = mounted.container;
    await click(buttonByText(c, 'Approve auto-paging'));
    expect(onGrant).not.toHaveBeenCalled();
    const confirm = byTestId(c, 'confirm');
    expect(confirm?.getAttribute('data-title')).toBe('Approve auto-paging');
    expect(confirm?.textContent).toContain(AUTOPAGE_COPY);
    await click(buttonByText(c, 'Cancel'));
    expect(onGrant).not.toHaveBeenCalled();
    await click(buttonByText(c, 'Approve auto-paging'));
    // The row's own button and the dialog's share a label; the dialog's is the last one.
    const buttons = byTag(c, 'button').filter((b) => b.textContent.trim() === 'Approve auto-paging');
    await click(buttons[buttons.length - 1]);
    expect(onGrant).toHaveBeenCalledTimes(1);
  });
});
