// oncall.mount.test.tsx — the stateful parts of the On-call tab, mounted onto the
// minimal host in `testing/hostNode` (no jsdom), specs/20261018-ui-overhaul (T059).
// The string-render tests in oncall.test.tsx and routing.test.tsx cover what each
// panel shows; these cover what needs state: the tab you are on and the URL it is
// kept in, a menu item that asks before it deletes, an approval that asks before
// it grants. The API, the role and the dialog are mocked: a Radix dialog needs a
// real DOM to mount, and its own render is tested in yourSettings.test.tsx.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('../shared/ConfirmDialog', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ConfirmDialog: (p: { title: string; message: string | readonly string[]; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) =>
      R.createElement(
        'div',
        { 'data-testid': 'confirm', 'data-title': p.title },
        R.createElement('p', null, ([] as string[]).concat(p.message as string | string[]).join(' ')),
        R.createElement('button', { onClick: p.onCancel }, 'Cancel'),
        R.createElement('button', { onClick: p.onConfirm }, p.confirmLabel),
      ),
  };
});
// The calendar has its own query and a clock; it is not what these tests are about.
jest.mock('./ScheduleTimeline', () => ({
  ScheduleTimelineSection: () => jest.requireActual<typeof import('react')>('react').createElement('div', { 'data-testid': 'timeline-stub' }),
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
import { buttonByText, byRole, byTag, byTestId, click, installHostGlobals, mountOn, unmount, type HostNode, type Mounted } from '../../testing/hostNode';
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
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true });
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
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true });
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
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true });
    orgHost().writeQuery({ oncall: 'routing' });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    const row = byTestId(mounted.container, 'oc-autopage-approval');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('Automatic paging has not been approved');
  });

  it('a member has Schedules and a read-only Routing, no Escalation, and a plain source label', async () => {
    seedApi();
    mocked(useMyRole).mockReturnValue({ role: 'responder', isAdmin: false, isLoading: false, ready: true });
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
    mocked(useMyRole).mockReturnValue({ role: 'responder', isAdmin: false, isLoading: false, ready: true });
    mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
    expect(byRole(mounted.container, 'tablist')).toHaveLength(0);
    expect(byTestId(mounted.container, 'oc-source-chip')).not.toBeNull();
  });

  it('keeps the page inside the text budget on every tab: no paragraph over 20 words', async () => {
    seedApi();
    mocked(useMyRole).mockReturnValue({ role: 'owner', isAdmin: true, isLoading: false, ready: true });
    for (const tab of [undefined, 'escalation', 'routing']) {
      orgHost().writeQuery({ oncall: tab });
      mounted = await mountOn(withClient(<OnCallTab slug="acme" />));
      for (const p of byTag(mounted.container, 'p')) expect(p.textContent.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(20);
      await unmount(mounted);
      mounted = null;
    }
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
