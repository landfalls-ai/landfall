// routing.test.tsx — specs/20261017-oncall-routing-autopage (T014, T015).
//
// No jsdom in this repo. The views are pure, so they are rendered to a string for
// what they show; for what their buttons do the element tree is expanded by hand
// (function components are called, `useState` is pinned to its initial value) and
// the `onClick` of the button with a given label is invoked.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';


type El = React.ReactElement<{ children?: React.ReactNode; onClick?: () => void; disabled?: boolean; onChange?: (e: unknown) => void; 'aria-label'?: string }>;

function expand(node: React.ReactNode): React.ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!React.isValidElement(node)) return node;
  const el = node as El;
  if (typeof el.type === 'function') return expand((el.type as (p: unknown) => React.ReactNode)(el.props));
  // `Button` and `IconButton` are forwardRef components (specs/20261018-ui-overhaul): an object with a `render` function, not a function.
  const fwd = el.type as unknown as { $$typeof?: symbol; render?: (p: unknown, r: unknown) => React.ReactNode };
  if (fwd && typeof fwd === 'object' && fwd.$$typeof === Symbol.for('react.forward_ref') && fwd.render) return expand(fwd.render(el.props, null));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf((node as El).props?.children);
}
function find(node: React.ReactNode, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => find(n, pred, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    const el = node as El;
    if (pred(el)) out.push(el);
    find(el.props.children, pred, out);
  }
  return out;
}
function treeOf(element: React.ReactElement): React.ReactNode {
  const spy = jest
    .spyOn(React, 'useState')
    .mockImplementation(((init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, jest.fn()]) as never);
  try {
    return expand(element);
  } finally {
    spy.mockRestore();
  }
}
function buttonsLabelled(element: React.ReactElement, label: string): El[] {
  return find(treeOf(element), (el) => el.type === 'button' && (textOf(el) === label || el.props['aria-label'] === label));
}
function click(element: React.ReactElement, label: string, nth = 0): void {
  const b = buttonsLabelled(element, label)[nth];
  if (!b) throw new Error(`no "${label}" button`);
  b.props.onClick?.();
}
const html = (e: React.ReactElement): string => renderToStaticMarkup(e);


import type { AutoPageApprovalView, PolicyView, RoutingRuleInput, RoutingRuleView, RoutingTestResult } from '../../api/nativeOnCall';
import { RoutingRulesPanel, RuleEditor, RuleTester, type RoutingRulesPanelProps } from './RoutingRulesPanel';
import { SourcePanel, type SourcePanelProps } from './SourcePanel';
import {
  AUTOPAGE_COPY,
  AUTOPAGE_REAPPROVAL,
  approvalLine,
  blankRule,
  cleanRule,
  conditionSummary,
  hoursSummary,
  ruleErrors,
  testResultSentence,
} from './routingModel';

const POLICIES: PolicyView[] = [{ id: 'p1', name: 'Platform', steps: [], repeat: 0 }];
const RULE_A: RoutingRuleView = {
  id: 'r1', position: 1, isCatchAll: false, name: 'Checkout critical', enabled: true,
  conditions: { sources: ['datadog'], severities: ['sev1'], tags: [{ key: 'team', value: 'checkout' }] },
  action: { policy: { provider: 'native', id: 'p1' }, urgency: 'high' },
  supportHours: null,
};
const RULE_B: RoutingRuleView = {
  ...RULE_A, id: 'r2', position: 2, name: 'Night noise', enabled: false, conditions: { categories: ['infra'] },
  action: { policy: { provider: 'native', id: 'p1' }, urgency: 'low' },
  supportHours: { zone: 'Europe/London', windows: [{ days: ['mon', 'tue'], from: '08:00', to: '18:00' }], outside: 'hold' },
};
const CATCH: RoutingRuleView = { ...RULE_A, id: 'r3', position: 3, isCatchAll: true, name: 'Everything else', conditions: {} };

function panelProps(over: Partial<RoutingRulesPanelProps> = {}): RoutingRulesPanelProps {
  return {
    rules: [CATCH, RULE_B, RULE_A], policies: POLICIES, isAdmin: true, pagerDutySource: false, zones: ['UTC', 'Europe/London'], defaultZone: 'UTC',
    editing: null, editingId: null, onEdit: jest.fn(), onChangeDraft: jest.fn(), onSave: jest.fn(), onCancel: jest.fn(), onDelete: jest.fn(),
    onToggle: jest.fn(), onMove: jest.fn(), onTest: jest.fn(), ...over,
  };
}

describe('routing model', () => {
  it('a rule needs a name, a condition (unless catch-all) and a policy', () => {
    expect(ruleErrors(blankRule(), false)).toEqual(expect.arrayContaining(['Give the rule a name.', 'Choose which policy to page.']));
    expect(ruleErrors(blankRule(), false).join(' ')).toContain('at least one condition');
    expect(ruleErrors({ ...blankRule(true), action: { policy: { provider: 'native', id: 'p1' }, urgency: 'high' } }, true)).toEqual([]);
    const pd = { ...blankRule(), action: { policy: { provider: 'pagerduty' as const, id: '' }, urgency: 'high' as const } };
    expect(ruleErrors(pd, false)).toContain('Enter the PagerDuty policy id.');
  });
  it('hours need days and distinct times', () => {
    const r: RoutingRuleInput = { ...blankRule(), name: 'x', conditions: { sources: ['datadog'] }, action: { policy: { provider: 'native', id: 'p1' }, urgency: 'high' },
      supportHours: { zone: 'UTC', windows: [{ days: [], from: '09:00', to: '09:00' }], outside: 'hold' } };
    expect(ruleErrors(r, false).join(' ')).toContain('choose at least one day');
  });
  it('cleanRule drops blanks', () => {
    const out = cleanRule({ ...blankRule(), name: ' a ', conditions: { sources: [], entityIds: [' ', 'x'], tags: [{ key: ' ', value: 'v' }] } });
    expect(out.name).toBe('a');
    expect(out.conditions).toEqual({ entityIds: ['x'] });
  });
  it('summaries are plain words with no ids', () => {
    expect(conditionSummary(RULE_A.conditions)).toBe('Alerts from Datadog, severity SEV1, tagged team=checkout');
    expect(hoursSummary(RULE_B.supportHours)).toContain('Mon, Tue 08:00 to 18:00 (Europe/London)');
    expect(hoursSummary(null)).toBe('Any time');
  });
  it('test results read as sentences', () => {
    const base: RoutingTestResult = { ruleId: 'r1', ruleName: 'Checkout critical', policy: { provider: 'native', id: 'p1' }, urgency: 'high', effectiveUrgency: 'high', hours: 'open', outcome: 'paged' };
    expect(testResultSentence(base, POLICIES)).toBe("Matches 'Checkout critical': pages Platform now.");
    expect(testResultSentence({ ...base, hours: 'hold', outcome: 'held', releaseAt: '2026-10-19T08:00:00Z', zone: 'Europe/London' }, POLICIES)).toContain('held until Mon 09:00 Europe/London');
    expect(testResultSentence({ ...base, hours: 'skip' }, POLICIES)).toContain('next one is tried');
    expect(testResultSentence({ ...base, effectiveUrgency: 'low', outcome: 'low-urgency' }, POLICIES)).toContain('low urgency');
    expect(testResultSentence({ ruleId: null, hours: 'none', outcome: 'no-match' }, POLICIES)).toBe('No rule matches.');
    expect(testResultSentence({ ...base, outcome: 'not-approved' }, POLICIES)).toBe("Matches 'Checkout critical': would page Platform, but automatic paging is not approved, so nobody is paged.");
    expect(testResultSentence({ ...base, outcome: 'rate-limited' }, POLICIES)).toContain('limit has been reached');
    expect(testResultSentence({ ...base, outcome: 'disabled' }, POLICIES)).toContain('switched off');
    expect(testResultSentence({ ...base, outcome: 'excluded' }, POLICIES)).toContain('never paged automatically');
    expect(testResultSentence({ ...base, outcome: 'held', hours: 'hold' }, POLICIES)).toContain('held until');
  });
  it('approval lines', () => {
    const a = (o: Partial<AutoPageApprovalView>): AutoPageApprovalView => ({ valid: false, status: 'none', needsReapproval: false, ...o });
    expect(approvalLine(a({ valid: true, status: 'granted' }))).toContain('approved');
    expect(approvalLine(a({ valid: true, status: 'granted', decidedByName: 'Maya Cohen' }))).toContain('by Maya Cohen');
    expect(approvalLine(a({ status: 'granted', needsReapproval: true }))).toBe(AUTOPAGE_REAPPROVAL);
    expect(approvalLine(a({ status: 'revoked' }))).toContain('revoked');
    expect(approvalLine(a({}))).toContain('not been approved');
  });
});

describe('RoutingRulesPanel', () => {
  it('lists rules in order with the catch-all last', () => {
    const h = html(<RoutingRulesPanel {...panelProps()} />);
    expect(h.indexOf('Checkout critical')).toBeLessThan(h.indexOf('Night noise'));
    expect(h.indexOf('Night noise')).toBeLessThan(h.indexOf('Everything else'));
    expect(h).toContain('catch-all');
    expect(h).toContain('Pages Platform, high urgency');
    expect(h).not.toContain('p1');
  });
  it('an admin gets move, toggle, edit, delete and the tester; the first cannot move up', () => {
    const p = panelProps();
    const h = html(<RoutingRulesPanel {...p} />);
    expect(h).toContain('New rule');
    expect(h).toContain('Test rules');
    click(<RoutingRulesPanel {...p} />, 'Move Checkout critical down');
    expect(p.onMove).toHaveBeenCalledWith('r1', 1);
    expect(buttonsLabelled(<RoutingRulesPanel {...p} />, 'Move Checkout critical up')[0].props.disabled).toBe(true);
    click(<RoutingRulesPanel {...p} />, 'Delete');
    expect(p.onDelete).toHaveBeenCalledWith('r1');
    click(<RoutingRulesPanel {...p} />, 'New rule');
    expect(p.onEdit).toHaveBeenCalledWith('new');
  });
  it('a member is read-only', () => {
    const h = html(<RoutingRulesPanel {...panelProps({ isAdmin: false })} />);
    expect(h).toContain('Checkout critical');
    for (const t of ['New rule', 'Delete', 'Edit', 'Test rules', 'Add a catch-all']) expect(h).not.toContain(t);
  });
  it('offers a catch-all only when there is none', () => {
    expect(html(<RoutingRulesPanel {...panelProps({ rules: [RULE_A] })} />)).toContain('Add a catch-all');
    expect(html(<RoutingRulesPanel {...panelProps()} />)).not.toContain('Add a catch-all');
  });
  it('the editor shows conditions, urgency and hours; save is blocked by errors', () => {
    const base = { rule: blankRule(), isCatchAll: false, policies: POLICIES, pagerDutySource: false, zones: ['UTC'], defaultZone: 'UTC', onChange: jest.fn(), onSave: jest.fn(), onCancel: jest.fn() };
    const h = html(<RuleEditor {...base} />);
    for (const t of ['Source', 'Severity', 'Category', 'Add a tag', 'Urgency', 'Add support hours', 'Choose which policy to page.']) expect(h).toContain(t);
    expect(buttonsLabelled(<RuleEditor {...base} />, 'Save rule')[0].props.disabled).toBe(true);
    expect(html(<RuleEditor {...base} isCatchAll />)).not.toContain('Add a tag');
    expect(html(<RuleEditor {...base} pagerDutySource />)).toContain('PagerDuty');
    expect(html(<RuleEditor {...base} rule={{ ...blankRule(), action: { policy: { provider: 'pagerduty', id: '' }, urgency: 'high' } }} />)).toContain('never writes anything to PagerDuty');
  });
  it('the tester runs a sample and shows the sentence', () => {
    const onTest = jest.fn();
    click(<RuleTester policies={POLICIES} onTest={onTest} />, 'Test rules');
    expect(onTest).toHaveBeenCalledWith({ source: 'datadog' });
    const result: RoutingTestResult = { ruleId: 'r1', ruleName: 'Checkout critical', policy: { provider: 'native', id: 'p1' }, hours: 'open', effectiveUrgency: 'high', outcome: 'paged' };
    expect(html(<RuleTester policies={POLICIES} onTest={onTest} result={result} />)).toContain("Matches &#x27;Checkout critical&#x27;: pages Platform now.");
  });
});

describe('auto-page approval card', () => {
  const src = { source: 'landfall', defaultPolicyId: 'p1', complete: true, derivedProvider: null } as const;
  const props = (over: Partial<SourcePanelProps> = {}): SourcePanelProps => ({ source: src, policies: POLICIES, onSave: jest.fn(), onGrant: jest.fn(), onRevoke: jest.fn(), onGrantAutoPage: jest.fn(), onRevokeAutoPage: jest.fn(), ...over });
  it('names the effect and offers approve when not approved', () => {
    const p = props({ autoPageApproval: { valid: false, status: 'none', needsReapproval: false } });
    const h = html(<SourcePanel {...p} />);
    expect(h).toContain(AUTOPAGE_COPY);
    click(<SourcePanel {...p} />, 'Approve auto-paging');
    expect(p.onGrantAutoPage).toHaveBeenCalled();
    expect(buttonsLabelled(<SourcePanel {...p} />, 'Revoke auto-paging')[0].props.disabled).toBe(true);
  });
  it('shows re-approval and allows revoke when granted but stale', () => {
    const p = props({ autoPageApproval: { valid: false, status: 'granted', needsReapproval: true } });
    expect(html(<SourcePanel {...p} />)).toContain('Rules changed, approve again');
    click(<SourcePanel {...p} />, 'Revoke auto-paging');
    expect(p.onRevokeAutoPage).toHaveBeenCalled();
  });
  it('the escalation re-approval note shows only when that approval is not valid', () => {
    const esc = (valid: boolean): SourcePanelProps => props({ approval: valid ? { valid: true, version: 'v', approvedByUserId: 'u', approvedByName: 'Ann', approvedAt: '2026-10-17T00:00:00Z' } : { valid: false, reason: 'no-approval' } });
    expect(html(<SourcePanel {...esc(true)} />)).not.toContain('stays paused');
    expect(html(<SourcePanel {...esc(false)} />)).toContain('stays paused');
  });
  it('valid approval disables approve', () => {
    const p = props({ autoPageApproval: { valid: true, status: 'granted', needsReapproval: false } });
    expect(buttonsLabelled(<SourcePanel {...p} />, 'Approve auto-paging')[0].props.disabled).toBe(true);
  });
});
