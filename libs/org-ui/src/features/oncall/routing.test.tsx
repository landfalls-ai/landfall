// routing.test.tsx — specs/20261017-oncall-routing-autopage (T014, T015).
//
// No jsdom in this repo. The views are pure, so they are rendered to a string for
// what they show; for what their buttons do the element tree is expanded by hand
// (function components are called, `useState` is pinned to its initial value) and
// the `onClick` of the button with a given label is invoked.
//
// specs/20261018-ui-overhaul (T059): the design-system components that use hooks
// (Menu, InfoTip, Drawer, Field, ...) cannot be called outside a render, so the
// walker leaves them as elements and still walks their children; a test reads a
// menu's `items` or an info tip's text from the element's props. Drawer footers are
// small components of their own, rendered directly.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Choice, DataTable, Drawer, Field, InfoTip, Menu, Modal, Popover, SortableList, Tabs, type MenuItemSpec } from '@landfall/warroom-ui';

type El = React.ReactElement<{ children?: React.ReactNode; onClick?: () => void; disabled?: boolean; onChange?: (e: unknown) => void; 'aria-label'?: string; items?: MenuItemSpec[]; label?: string; open?: boolean }>;

/** Components that call hooks: left as elements (their children are still walked). */
const OPAQUE = new Set<unknown>([Choice, DataTable, Drawer, Field, InfoTip, Menu, Modal, Popover, SortableList, Tabs]);

function expand(node: React.ReactNode): React.ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!React.isValidElement(node)) return node;
  const el = node as El;
  if (OPAQUE.has(el.type)) return { ...el, props: { ...el.props, children: expand(el.props.children) } };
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
  // The panels are expanded outside a renderer, so every hook they call is stubbed to its first-render value.
  const spies = [
    jest
      .spyOn(React, 'useState')
      .mockImplementation(((init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, jest.fn()]) as never),
    jest.spyOn(React, 'useRef').mockImplementation(((init: unknown) => ({ current: init ?? null })) as never),
    jest.spyOn(React, 'useEffect').mockImplementation((() => undefined) as never),
    jest.spyOn(React, 'useCallback').mockImplementation(((fn: unknown) => fn) as never),
  ];
  try {
    return expand(element);
  } finally {
    spies.forEach((spy) => spy.mockRestore());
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
/** Every Menu in the tree, as `label -> items`. */
function menusOf(element: React.ReactElement): Map<string, MenuItemSpec[]> {
  return new Map(find(treeOf(element), (el) => el.type === Menu).map((m) => [String(m.props.label), m.props.items ?? []]));
}
const menuIds = (element: React.ReactElement, label: string): string[] => (menusOf(element).get(label) ?? []).filter((i) => !i.disabled).map((i) => i.id);
function pick(element: React.ReactElement, label: string, id: string): void {
  const item = (menusOf(element).get(label) ?? []).find((i) => i.id === id);
  if (!item || item.disabled) throw new Error(`no "${id}" item in "${label}"`);
  item.onSelect();
}
function tipText(element: React.ReactElement, label: string): string | undefined {
  const tip = find(treeOf(element), (el) => el.type === InfoTip && el.props.label === label)[0];
  return tip ? textOf(tip) : undefined;
}
const wordCount = (t: string): number => t.split(/\s+/).filter(Boolean).length;
const longestParagraph = (out: string): number => Math.max(0, ...[...out.matchAll(/<p[^>]*>([^<]*)<\/p>/g)].map((m) => wordCount(m[1])));

import type { AutoPageApprovalView, PolicyView, RoutingRuleInput, RoutingRuleView, RoutingTestResult } from '../../api/nativeOnCall';
import {
  PAGERDUTY_ID_HINT,
  PAGERDUTY_INFO,
  RULES_INFO,
  RoutingRulesPanel,
  RuleDrawerFooter,
  RuleEditor,
  RuleTester,
  TEST_DRAWER_DESCRIPTION,
  deleteRuleMessage,
  ruleMenuItems,
  type RoutingRulesPanelProps,
} from './RoutingRulesPanel';
import { AutoPageApprovalRow } from './SourcePanel';
import { RULE_SAVE_NOTE } from './model';
import {
  AUTOPAGE_COPY,
  AUTOPAGE_PARAGRAPHS,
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

  it('has no form on the page until asked for: the editor and the tester are closed drawers', () => {
    const h = html(<RoutingRulesPanel {...panelProps()} />);
    expect(h).not.toContain('data-testid="oc-rule-editor"');
    expect(h).not.toContain('data-testid="oc-rule-tester"');
    expect(h).not.toContain('Tag name');
    expect(h).not.toContain('Alert state');
    expect(h).not.toContain('role="dialog"');
  });

  it('an admin gets Test rules, New rule and a menu; the intro is an info tip', () => {
    const el = <RoutingRulesPanel {...panelProps()} />;
    const h = html(el);
    expect(h.match(/>New rule</g)).toHaveLength(1);
    expect(h.match(/>Test rules</g)).toHaveLength(1);
    expect(tipText(el, 'About routing rules')).toBe(RULES_INFO);
    expect(h).not.toContain(RULES_INFO);
    expect(h).not.toContain('Rules decide which policy an alert pages');
    expect(longestParagraph(h)).toBeLessThanOrEqual(20);
  });

  it('New rule opens the editor and Test rules opens the tester', () => {
    const p = panelProps({ onTestOpenChange: jest.fn() });
    click(<RoutingRulesPanel {...p} />, 'New rule');
    expect(p.onEdit).toHaveBeenCalledWith('new');
    click(<RoutingRulesPanel {...p} />, 'Test rules');
    expect(p.onTestOpenChange).toHaveBeenCalledWith(true);
  });

  it('a rule row is a switch, Edit and a menu: no Up, Down, On or Delete buttons', () => {
    const p = panelProps();
    const el = <RoutingRulesPanel {...p} />;
    for (const gone of ['Up', 'Down', 'On', 'Delete']) expect(buttonsLabelled(el, gone)).toHaveLength(0);
    expect(buttonsLabelled(el, 'Edit')).toHaveLength(3);
    // The switch keeps its accessible name and calls back with the new state.
    const sw = find(treeOf(el), (e) => e.type === 'button' && e.props['aria-label'] === 'Rule Checkout critical enabled')[0];
    expect(sw).toBeDefined();
    sw.props.onClick?.();
    expect(p.onToggle).toHaveBeenCalledWith('r1', false);
    const off = find(treeOf(el), (e) => e.type === 'button' && e.props['aria-label'] === 'Rule Night noise enabled')[0];
    off.props.onClick?.();
    expect(p.onToggle).toHaveBeenCalledWith('r2', true);
    click(el, 'Edit', 0);
    expect(p.onEdit).toHaveBeenCalledWith('r1');
  });

  it('the row menu has Move up, Move down and Delete last; the ends have nothing to move into', () => {
    const el = <RoutingRulesPanel {...panelProps()} />;
    expect(menuIds(el, 'Actions for Checkout critical')).toEqual(['down', 'delete']);
    expect(menuIds(el, 'Actions for Night noise')).toEqual(['up', 'delete']);
    expect((menusOf(el).get('Actions for Night noise') ?? []).find((i) => i.id === 'delete')?.separatorBefore).toBe(true);
  });

  it('a catch-all has a switch and Edit but no menu: it cannot move or be deleted', () => {
    const el = <RoutingRulesPanel {...panelProps()} />;
    expect(menusOf(el).has('Actions for Everything else')).toBe(false);
    expect(ruleMenuItems(CATCH, 2, 2, { onMove: jest.fn(), onDelete: jest.fn() })).toEqual([]);
  });

  it('Move up and Move down call onMove with the rule and the direction', () => {
    const p = panelProps();
    pick(<RoutingRulesPanel {...p} />, 'Actions for Checkout critical', 'down');
    expect(p.onMove).toHaveBeenCalledWith('r1', 1);
    pick(<RoutingRulesPanel {...p} />, 'Actions for Night noise', 'up');
    expect(p.onMove).toHaveBeenCalledWith('r2', -1);
  });

  it('Delete asks first: the menu item opens a question and deletes nothing', () => {
    const p = panelProps();
    pick(<RoutingRulesPanel {...p} />, 'Actions for Checkout critical', 'delete');
    expect(p.onDelete).not.toHaveBeenCalled();
    expect(deleteRuleMessage('Checkout critical')).toBe('Delete Checkout critical? Its alerts go to the next matching rule.');
  });

  it('"Add a catch-all" is a menu item, offered only when there is none', () => {
    expect(menuIds(<RoutingRulesPanel {...panelProps({ rules: [RULE_A] })} />, 'More rule actions')).toEqual(['catch-all']);
    expect(menusOf(<RoutingRulesPanel {...panelProps()} />).has('More rule actions')).toBe(false);
    const p = panelProps({ rules: [RULE_A] });
    pick(<RoutingRulesPanel {...p} />, 'More rule actions', 'catch-all');
    expect(p.onEdit).toHaveBeenCalledWith('new-catchall');
    expect(html(<RoutingRulesPanel {...panelProps({ rules: [RULE_A] })} />)).not.toContain('>Add a catch-all<');
  });

  it('an empty list is an empty state with New rule once, and the menu still reaches the catch-all', () => {
    const el = <RoutingRulesPanel {...panelProps({ rules: [] })} />;
    const h = html(el);
    expect(h).toContain('No routing rules yet');
    expect(h).toContain('Alerts page no one automatically.');
    expect(h.match(/>New rule</g)).toHaveLength(1);
    expect(h).not.toContain('>Test rules<');
    expect(menuIds(el, 'More rule actions')).toEqual(['catch-all']);
  });

  it('a member is read-only: no actions, no drawers, no menu', () => {
    const el = <RoutingRulesPanel {...panelProps({ isAdmin: false })} />;
    const h = html(el);
    expect(h).toContain('Checkout critical');
    for (const t of ['New rule', 'Delete', '>Edit<', 'Test rules', 'Add a catch-all', 'role="switch"', 'Move up']) expect(h).not.toContain(t);
    expect(menusOf(el).size).toBe(0);
    expect(h).toContain('>off<');
  });

  it('an open editor is a drawer titled for what it edits, with the save consequence as a visible line', () => {
    const open = (over: Partial<RoutingRulesPanelProps>): string => html(<RoutingRulesPanel {...panelProps(over)} />);
    const fresh = open({ editing: blankRule(), editingId: 'new' });
    expect(fresh).toContain('role="dialog"');
    expect(fresh).toContain('New rule');
    expect(fresh).toContain('data-testid="oc-rule-editor"');
    expect(fresh).toContain(RULE_SAVE_NOTE);
    expect(open({ editing: blankRule(true), editingId: 'new-catchall' })).toContain('New catch-all');
    expect(open({ editing: { ...blankRule(), name: 'x' }, editingId: 'r1' })).toContain('Edit rule');
    expect(open({ editing: { ...blankRule(true), name: 'x' }, editingId: 'r3' })).toContain('Edit catch-all');
    expect(open({ editing: blankRule(), editingId: 'new', saving: true })).toContain('Saving…');
  });

  it('the editor shows conditions, urgency and hours; the footer blocks Save on errors', () => {
    const base = { rule: blankRule(), isCatchAll: false, policies: POLICIES, pagerDutySource: false, zones: ['UTC'], defaultZone: 'UTC', onChange: jest.fn() };
    const h = html(<RuleEditor {...base} />);
    for (const t of ['Source', 'Severity', 'Category', 'Add a tag', 'Urgency', 'Add support hours', 'Choose which policy to page.']) expect(h).toContain(t);
    expect(h).toContain(RULE_SAVE_NOTE);
    expect(html(<RuleEditor {...base} isCatchAll />)).not.toContain('Add a tag');
    expect(html(<RuleEditor {...base} pagerDutySource />)).toContain('PagerDuty');
    const footer = (rule: RoutingRuleInput, isCatchAll = false) => <RuleDrawerFooter rule={rule} isCatchAll={isCatchAll} onSave={jest.fn()} onCancel={jest.fn()} />;
    expect(buttonsLabelled(footer(blankRule()), 'Save rule')[0].props.disabled).toBe(true);
    const good = { ...blankRule(true), action: { policy: { provider: 'native' as const, id: 'p1' }, urgency: 'high' as const } };
    expect(buttonsLabelled(footer(good, true), 'Save rule')[0].props.disabled).toBeFalsy();
  });

  it('the footer saves and cancels through its callbacks', () => {
    const onSave = jest.fn();
    const onCancel = jest.fn();
    const good = { ...blankRule(true), action: { policy: { provider: 'native' as const, id: 'p1' }, urgency: 'high' as const } };
    click(<RuleDrawerFooter rule={good} isCatchAll onSave={onSave} onCancel={onCancel} />, 'Save rule');
    click(<RuleDrawerFooter rule={good} isCatchAll onSave={onSave} onCancel={onCancel} />, 'Cancel');
    expect(onSave).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });

  it('a PagerDuty rule says Landfall never writes to PagerDuty, in an info tip beside the field', () => {
    const el = <RuleEditor rule={{ ...blankRule(), action: { policy: { provider: 'pagerduty', id: '' }, urgency: 'high' } }} isCatchAll={false} policies={POLICIES} pagerDutySource zones={['UTC']} defaultZone="UTC" onChange={jest.fn()} />;
    // The tip is the Field's `info`, beside its label.
    const field = find(treeOf(el), (e) => e.type === Field && (e.props as { label?: unknown }).label === 'PagerDuty escalation policy id')[0];
    const info = (field.props as unknown as { info: React.ReactElement<{ label: string; children: string }> }).info;
    expect(info.props.label).toBe('About PagerDuty policies');
    expect(info.props.children).toBe(PAGERDUTY_INFO);
    expect(html(el)).not.toContain(PAGERDUTY_INFO);
    expect(html(el)).not.toContain('never writes anything to PagerDuty');
    expect(html(el)).toContain('PagerDuty escalation policy id');
  });

  it('keeps the meaning of the PagerDuty id as a visible line under the field, not only in a tip', () => {
    const el = <RuleEditor rule={{ ...blankRule(), action: { policy: { provider: 'pagerduty', id: '' }, urgency: 'high' } }} isCatchAll={false} policies={POLICIES} pagerDutySource zones={['UTC']} defaultZone="UTC" onChange={jest.fn()} />;
    const field = find(treeOf(el), (e) => e.type === Field && (e.props as { label?: unknown }).label === 'PagerDuty escalation policy id')[0];
    expect((field.props as unknown as { hint?: string }).hint).toBe(PAGERDUTY_ID_HINT);
    expect(PAGERDUTY_ID_HINT).toBe("The id only names which policy's people to page.");
    expect(html(el)).toContain('class="ds-field-hint"');
  });

  it('the tester is a drawer that says nothing is paged, and is on the page only when open', () => {
    const open = html(<RoutingRulesPanel {...panelProps({ testOpen: true })} />);
    expect(open).toContain('role="dialog"');
    expect(open).toContain('Test rules');
    expect(open).toContain(TEST_DRAWER_DESCRIPTION);
    expect(open).toContain('Nothing is paged.');
    expect(open).toContain('data-testid="oc-rule-tester"');
    const closed = html(<RoutingRulesPanel {...panelProps()} />);
    expect(closed).not.toContain('Nothing is paged.');
    expect(closed).not.toContain('data-testid="oc-rule-tester"');
    // A member never gets the tester.
    expect(html(<RoutingRulesPanel {...panelProps({ isAdmin: false, testOpen: true })} />)).not.toContain('Nothing is paged.');
  });

  it('the tester runs a sample and shows the sentence', () => {
    const onTest = jest.fn();
    click(<RuleTester policies={POLICIES} onTest={onTest} />, 'Run test');
    expect(onTest).toHaveBeenCalledWith({ source: 'datadog' });
    const result: RoutingTestResult = { ruleId: 'r1', ruleName: 'Checkout critical', policy: { provider: 'native', id: 'p1' }, hours: 'open', effectiveUrgency: 'high', outcome: 'paged' };
    expect(html(<RuleTester policies={POLICIES} onTest={onTest} result={result} />)).toContain("Matches &#x27;Checkout critical&#x27;: pages Platform now.");
  });

  it('a save or delete problem is visible when the editor is closed', () => {
    expect(html(<RoutingRulesPanel {...panelProps({ notice: 'Could not delete the rule.' })} />)).toContain('Could not delete the rule.');
  });
});

describe('auto-page approval row', () => {
  const NONE: AutoPageApprovalView = { valid: false, status: 'none', needsReapproval: false };
  const row = (approval: AutoPageApprovalView | undefined, over: Partial<React.ComponentProps<typeof AutoPageApprovalRow>> = {}): React.ReactElement => (
    <AutoPageApprovalRow approval={approval} onGrant={jest.fn()} onRevoke={jest.fn()} {...over} />
  );

  it('is a status row atop the Routing tab, and the long explanation is only in the confirmation', () => {
    const out = html(row(NONE));
    expect(out).toContain('data-testid="oc-autopage-approval"');
    expect(out).toContain('Automatic paging has not been approved');
    expect(out).not.toContain(AUTOPAGE_COPY);
    expect(AUTOPAGE_COPY).toContain('without anyone clicking');
    // The confirmation shows it as short paragraphs, none over 20 words.
    expect(AUTOPAGE_PARAGRAPHS.join(' ')).toBe(AUTOPAGE_COPY);
    for (const p of AUTOPAGE_PARAGRAPHS) expect(wordCount(p)).toBeLessThanOrEqual(20);
  });

  it('Approve asks before it grants, and Revoke is off when nothing was granted', () => {
    const p = { onGrant: jest.fn(), onRevoke: jest.fn() };
    click(row(NONE, p), 'Approve auto-paging');
    expect(p.onGrant).not.toHaveBeenCalled();
    expect(buttonsLabelled(row(NONE), 'Revoke auto-paging')).toHaveLength(0);
  });

  it('shows re-approval and allows revoke when granted but stale', () => {
    const p = { onGrant: jest.fn(), onRevoke: jest.fn() };
    const stale: AutoPageApprovalView = { valid: false, status: 'granted', needsReapproval: true };
    expect(html(row(stale))).toContain('Rules changed, approve again');
    click(row(stale, p), 'Revoke auto-paging');
    expect(p.onRevoke).toHaveBeenCalled();
  });

  it('a valid approval offers only Revoke', () => {
    const valid: AutoPageApprovalView = { valid: true, status: 'granted', needsReapproval: false };
    expect(buttonsLabelled(row(valid), 'Approve auto-paging')).toHaveLength(0);
    expect(buttonsLabelled(row(valid), 'Revoke auto-paging')).toHaveLength(1);
  });
});
