// oncall.test.tsx — specs/20261017-130858-native-oncall (T016).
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

import type { AutoPageApprovalView, LayerInput, OnCallSourceView, PolicyInput, PolicyView, ScheduleSummary, ShiftSegment, StandingApprovalView } from '../../api/nativeOnCall';
import { LAYERS_INTRO, LayersDrawerFooter, LayersEditor, LayersForm, layerSummary, type LayersEditorProps, type LayersFormProps } from './LayersEditor';
import { POLICIES_INFO, PoliciesPanel, PolicyDrawerFooter, PolicyEditor, archiveDefaultPolicyMessage, archivePolicyMessage, repeatSummary, stepSummary } from './PoliciesPanel';
import { GAP_NOW, NO_SCHEDULES, ScheduleList } from './ScheduleList';
import { ScheduleDrawerFooter, ScheduleForm, scheduleErrors } from './ScheduleEditor';
import { NOBODY_ON_CALL, OVERRIDES_INFO, OverrideDrawerFooter, OverrideForm, OverridesPanel, ShiftsList, checkOverride, type OverridesPanelProps } from './ShiftsAndOverrides';
import { AutoPageApprovalRow, EscalationApprovalRow, INCOMPLETE_WARNING, SourceChip, SourceForm, type SourceFormProps } from './SourcePanel';
import { AUTOPAGE_COPY } from './routingModel';
import {
  REAPPROVAL_NOTE,
  RULE_SAVE_NOTE,
  SAVE_WARNING,
  TIME_ZONE_NOTE,
  approvalSentence,
  blankLayer,
  blankPolicy,
  buildOverrideWindow,
  cleanLayer,
  layerErrors,
  moveItem,
  parseOnCallTab,
  policyErrors,
  toggleDay,
  providerDisplayName,
  sourceChipLabel,
  visibleOnCallTabs,
} from './model';

type El = React.ReactElement<{ children?: React.ReactNode; onClick?: () => void; disabled?: boolean; onChange?: (e: unknown) => void; 'aria-label'?: string; items?: MenuItemSpec[]; label?: string }>;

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
/** The ids of the items in the menu with this label ([] when there is no such menu). */
const menuIds = (element: React.ReactElement, label: string): string[] => (menusOf(element).get(label) ?? []).filter((i) => !i.disabled).map((i) => i.id);
/** Pick an item of a menu, as a person would. */
function pick(element: React.ReactElement, label: string, id: string): void {
  const item = (menusOf(element).get(label) ?? []).find((i) => i.id === id);
  if (!item || item.disabled) throw new Error(`no "${id}" item in "${label}"`);
  item.onSelect();
}
/** The text of the info tip with this label. */
function tipText(element: React.ReactElement, label: string): string | undefined {
  const tip = find(treeOf(element), (el) => el.type === InfoTip && el.props.label === label)[0];
  return tip ? textOf(tip) : undefined;
}
const wordCount = (t: string): number => t.split(/\s+/).filter(Boolean).length;
const longestParagraph = (out: string): number => Math.max(0, ...[...out.matchAll(/<p[^>]*>([^<]*)<\/p>/g)].map((m) => wordCount(m[1])));

const MEMBERS = [
  { userId: 'u-ann', displayName: 'Ann Lee', role: 'member' },
  { userId: 'u-bo', displayName: 'Bo Kim', role: 'member' },
  { userId: 'u-cy', displayName: 'Cy Park', role: 'admin' },
];

const LAYER: LayerInput = {
  id: 'layer-1',
  name: 'Primary',
  startsAtLocal: '2026-10-05T00:00',
  endsAtLocal: null,
  shift: { kind: 'weekly' },
  handoffTime: '09:00',
  memberUserIds: ['u-ann', 'u-bo'],
  restrictions: [],
};

// ---- model ----------------------------------------------------------------
describe('model', () => {
  it('moveItem swaps neighbours and ignores moves off the ends', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });

  it('toggleDay keeps week order', () => {
    expect(toggleDay(['mon', 'wed'], 'tue')).toEqual(['mon', 'tue', 'wed']);
    expect(toggleDay(['mon', 'tue'], 'mon')).toEqual(['tue']);
  });

  it('a good layer has no errors; each rule is caught in words', () => {
    expect(layerErrors(LAYER)).toEqual([]);
    expect(layerErrors({ ...LAYER, name: ' ' })).toContain('Give the layer a name.');
    expect(layerErrors({ ...LAYER, memberUserIds: [] })).toContain('Add at least one person to the rotation.');
    expect(layerErrors({ ...LAYER, endsAtLocal: '2026-10-04T00:00' })).toContain('The end must be after the start.');
    expect(layerErrors({ ...LAYER, shift: { kind: 'hours' } }).join(' ')).toContain('1 to 336');
    expect(layerErrors({ ...LAYER, shift: { kind: 'hours', hours: 12 } })).toEqual([]);
    expect(layerErrors({ ...LAYER, restrictions: [{ days: [], from: '09:00', to: '17:00' }] })[0]).toContain('choose at least one day');
    expect(layerErrors({ ...LAYER, restrictions: [{ days: ['mon'], from: '09:00', to: '09:00' }] })[0]).toContain('must differ');
  });

  it('cleanLayer drops an empty end and hours on a non-hours shift', () => {
    const out = cleanLayer({ ...LAYER, endsAtLocal: null, shift: { kind: 'daily', hours: 8 } });
    expect(out).not.toHaveProperty('endsAtLocal');
    expect(out.shift).toEqual({ kind: 'daily' });
  });

  it('blankLayer starts today in the schedule zone', () => {
    // 2026-10-20 23:30 UTC is already the 21st in Tokyo.
    const now = Date.parse('2026-10-20T23:30:00Z');
    expect(blankLayer('Asia/Tokyo', now, 2).startsAtLocal).toBe('2026-10-21T00:00');
    expect(blankLayer('UTC', now, 2).name).toBe('Layer 2');
  });

  it('override times typed in the schedule zone become UTC instants', () => {
    const w = buildOverrideWindow('2026-10-20T09:00', '2026-10-20T17:00', 'Europe/London');
    expect(w).toEqual({ ok: true, startsAt: '2026-10-20T08:00:00.000Z', endsAt: '2026-10-20T16:00:00.000Z' });
  });

  it('override windows are refused when empty, backwards or longer than 31 days', () => {
    expect(buildOverrideWindow('', '', 'UTC')).toMatchObject({ ok: false });
    expect(buildOverrideWindow('2026-10-20T17:00', '2026-10-20T09:00', 'UTC')).toMatchObject({ ok: false, error: 'The end must be after the start.' });
    expect(buildOverrideWindow('2026-10-01T00:00', '2026-11-05T00:00', 'UTC')).toMatchObject({ ok: false });
    expect(buildOverrideWindow('2026-10-01T00:00', '2026-11-01T00:00', 'UTC')).toMatchObject({ ok: true });
  });

  it('policy rules: steps need targets, waits 1 to 60, repeat 0 to 5', () => {
    const good: PolicyInput = { name: 'Main', steps: [{ targets: [{ kind: 'schedule', id: 's1' }], waitMinutes: 10 }], repeat: 2 };
    expect(policyErrors(good)).toEqual([]);
    expect(policyErrors(blankPolicy())).toEqual(expect.arrayContaining(['Give the policy a name.', 'Step 1: choose who to page.']));
    expect(policyErrors({ ...good, steps: [{ ...good.steps[0], waitMinutes: 61 }] })[0]).toContain('1 to 60');
    expect(policyErrors({ ...good, repeat: 6 })).toContain('Repeat from 0 to 5 times.');
  });

  it('approvalSentence says on or off, then why, in one short line', () => {
    expect(approvalSentence({ valid: true, version: 'v', approvedByUserId: 'u', approvedByName: 'Cy Park', approvedAt: 'x' })).toBe('Auto-escalation on: approved by Cy Park.');
    expect(approvalSentence({ valid: false, reason: 'approval-version-mismatch' })).toBe('Auto-escalation off: the setup changed, so it needs approval again.');
    expect(approvalSentence({ valid: false, reason: 'approval-revoked' })).toBe('Auto-escalation off: approval revoked.');
    expect(approvalSentence({ valid: false, reason: 'no-approval' })).toBe('Auto-escalation off: not approved.');
  });

  it('every consequence is one short line', () => {
    expect(SAVE_WARNING).toBe('Saving can change who is on call right now.');
    expect(TIME_ZONE_NOTE).toBe('Changing the time zone moves every shift boundary.');
    expect(RULE_SAVE_NOTE).toBe('Saving a rule pauses auto-paging until re-approved.');
    for (const line of [SAVE_WARNING, TIME_ZONE_NOTE, RULE_SAVE_NOTE, REAPPROVAL_NOTE, INCOMPLETE_WARNING, LAYERS_INTRO, POLICIES_INFO, OVERRIDES_INFO]) {
      expect(wordCount(line)).toBeLessThanOrEqual(20);
      expect(line).not.toContain('—');
    }
  });

  it('the source chip says where on-call comes from in a few words', () => {
    expect(sourceChipLabel(undefined)).toBe('Source');
    expect(sourceChipLabel({ source: 'derived', defaultPolicyId: null, complete: false, derivedProvider: 'pagerduty' })).toBe('Source: PagerDuty');
    expect(sourceChipLabel({ source: 'derived', defaultPolicyId: null, complete: false, derivedProvider: null })).toBe('Source: connected provider');
    expect(sourceChipLabel({ source: 'landfall', defaultPolicyId: 'p', complete: true, derivedProvider: null })).toBe('Source: Landfall schedules');
  });

  it('an admin has three tabs; a member has Schedules, and Routing only once there are rules', () => {
    expect(visibleOnCallTabs(true, false).map((t) => t.id)).toEqual(['schedules', 'escalation', 'routing']);
    expect(visibleOnCallTabs(false, false).map((t) => t.id)).toEqual(['schedules']);
    expect(visibleOnCallTabs(false, true).map((t) => t.id)).toEqual(['schedules', 'routing']);
  });

  it('the oncall query picks the tab, and anything unknown or not allowed falls back to the first', () => {
    const admin = visibleOnCallTabs(true, false);
    const member = visibleOnCallTabs(false, false);
    expect(parseOnCallTab('routing', admin)).toBe('routing');
    expect(parseOnCallTab('escalation', admin)).toBe('escalation');
    expect(parseOnCallTab(undefined, admin)).toBe('schedules');
    expect(parseOnCallTab('nonsense', admin)).toBe('schedules');
    expect(parseOnCallTab('escalation', member)).toBe('schedules');
    expect(parseOnCallTab('routing', member)).toBe('schedules');
  });
});

// ---- schedule list ---------------------------------------------------------
const SCHEDULE: ScheduleSummary = {
  id: 'sched-uuid-1',
  name: 'Platform primary',
  timeZone: 'Europe/London',
  now: { userId: 'u-ann', displayName: 'Ann Lee', until: '2026-10-26T08:00:00.000Z' },
  next: { userId: 'u-bo', displayName: 'Bo Kim', until: '2026-11-02T09:00:00.000Z' },
  gapNow: false,
};

describe('ScheduleList', () => {
  it('shows now and next by name, in the schedule zone, and never an id', () => {
    const out = html(<ScheduleList schedules={[SCHEDULE]} selectedId={null} onSelect={() => undefined} />);
    expect(out).toContain('Platform primary');
    expect(out).toContain('On call now: Ann Lee');
    expect(out).toContain('Next: Bo Kim');
    expect(out).toContain('Europe/London');
    expect(out).not.toContain('sched-uuid-1');
    expect(out).not.toContain('u-ann');
  });

  it('says so when nobody is on call now, and when there are no schedules', () => {
    expect(html(<ScheduleList schedules={[{ ...SCHEDULE, now: null, gapNow: true }]} selectedId={null} onSelect={() => undefined} />)).toContain(GAP_NOW);
    expect(html(<ScheduleList schedules={[]} selectedId={null} onSelect={() => undefined} />)).toContain(NO_SCHEDULES);
  });

  it('an empty list offers New schedule to an admin and tells a member who can create one', () => {
    const onCreate = jest.fn();
    const admin = <ScheduleList schedules={[]} selectedId={null} onSelect={() => undefined} onCreate={onCreate} />;
    expect(html(admin)).toContain('New schedule');
    click(admin, 'New schedule');
    expect(onCreate).toHaveBeenCalled();
    const member = html(<ScheduleList schedules={[]} selectedId={null} onSelect={() => undefined} />);
    expect(member).toContain('An admin can create one.');
    expect(member).not.toContain('New schedule');
  });

  it('selecting a schedule calls back with its id', () => {
    const onSelect = jest.fn();
    const el = <ScheduleList schedules={[SCHEDULE]} selectedId={null} onSelect={onSelect} />;
    const row = find(treeOf(el), (e) => e.type === 'button')[0];
    row.props.onClick?.();
    expect(onSelect).toHaveBeenCalledWith('sched-uuid-1');
  });
});

// ---- shifts ----------------------------------------------------------------
const SEGMENTS: ShiftSegment[] = [
  { start: '2026-10-20T08:00:00.000Z', end: '2026-10-22T08:00:00.000Z', userId: 'u-ann', displayName: 'Ann Lee', source: 'layer' },
  { start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T16:00:00.000Z', userId: null, displayName: null, source: 'gap' },
  { start: '2026-10-22T16:00:00.000Z', end: '2026-10-23T08:00:00.000Z', userId: 'u-bo', displayName: 'Bo Kim', source: 'override' },
];

describe('ShiftsList', () => {
  it('shows each shift in the schedule zone, a gap as a visible row, and an override tag', () => {
    const out = html(<ShiftsList segments={SEGMENTS} scheduleZone="Europe/London" viewerZone="Europe/London" />);
    expect(out).toContain('Ann Lee');
    expect(out).toContain('09:00');
    expect(out).toContain(NOBODY_ON_CALL);
    expect(out).toContain('oc-shift--gap');
    expect(out).toContain('1 gap');
    expect(out).toContain('override');
    expect(out).not.toContain('your time');
  });

  it('puts the viewer zone alongside when the zones differ', () => {
    const out = html(<ShiftsList segments={SEGMENTS} scheduleZone="Europe/London" viewerZone="Asia/Tokyo" />);
    expect(out).toContain('your time:');
    expect(out).toContain('17:00');
    expect(out).toContain('Asia/Tokyo');
  });

  it('is calm when there is nothing in the window', () => {
    expect(html(<ShiftsList segments={[]} scheduleZone="UTC" viewerZone="UTC" />)).toContain('Nothing scheduled');
  });
});

// ---- overrides -------------------------------------------------------------
function overridesProps(over: Partial<OverridesPanelProps> = {}): OverridesPanelProps {
  return {
    overrides: [
      { id: 'o1', userId: 'u-bo', displayName: 'Bo Kim', startsAt: '2026-10-21T08:00:00.000Z', endsAt: '2026-10-21T16:00:00.000Z', mine: false },
      { id: 'o2', userId: 'u-ann', displayName: 'Ann Lee', startsAt: '2026-10-22T08:00:00.000Z', endsAt: '2026-10-22T16:00:00.000Z', mine: true },
    ],
    scheduleZone: 'Europe/London',
    members: MEMBERS,
    isAdmin: false,
    selfUserId: 'u-ann',
    onAdd: jest.fn(),
    onRemove: jest.fn(),
    ...over,
  };
}

describe('OverridesPanel', () => {
  it('lists the overrides and opens the add form from a button, not an always-open row', () => {
    const out = html(<OverridesPanel {...overridesProps()} />);
    expect(out).toContain('>Add override<');
    expect(out).toContain('Bo Kim');
    // The form is in the drawer, which is closed until the button is pressed.
    expect(out).not.toContain('Who covers');
    expect(out).not.toContain('datetime-local');
  });

  it('a member can remove only their own', () => {
    const removes = buttonsLabelled(<OverridesPanel {...overridesProps()} />, 'Remove');
    expect(removes).toHaveLength(1);
    removes[0].props.onClick?.();
  });

  it('removing an override reports its id', () => {
    const p = overridesProps();
    click(<OverridesPanel {...p} />, 'Remove');
    expect(p.onRemove).toHaveBeenCalledWith('o2');
  });

  it('an admin may remove any override', () => {
    expect(buttonsLabelled(<OverridesPanel {...overridesProps({ isAdmin: true })} />, 'Remove')).toHaveLength(2);
  });

  it('a member whose identity is unknown is pointed at an admin, not given a button', () => {
    const out = html(<OverridesPanel {...overridesProps({ selfUserId: undefined })} />);
    expect(out).toContain('An admin can add an override for you.');
    expect(out).not.toContain('Add override');
  });

  it('a failure to remove is a Notice on the section', () => {
    expect(html(<OverridesPanel {...overridesProps({ notice: 'Could not remove the override.' })} />)).toContain('Could not remove the override.');
  });

  it('shows the times in the schedule zone and never an id', () => {
    const out = html(<OverridesPanel {...overridesProps()} />);
    expect(out).toContain('09:00');
    expect(out).not.toContain('u-bo');
  });
});

describe('Add override drawer', () => {
  const form = (over: Partial<React.ComponentProps<typeof OverrideForm>> = {}): React.ReactElement => (
    <OverrideForm draft={{ who: '', start: '', end: '' }} onChange={jest.fn()} scheduleZone="Europe/London" candidates={MEMBERS} isAdmin={false} {...over} />
  );

  it('a member covers for themselves only', () => {
    const out = html(form({ candidates: [MEMBERS[0]] }));
    expect(out).toContain('Who covers');
    expect(out).toContain('You');
    expect(out).not.toContain('Choose a person');
    expect(out).toContain('From (Europe/London)');
    expect(out).toContain('Until (Europe/London)');
  });

  it('an admin picks anyone', () => {
    const out = html(form({ isAdmin: true }));
    expect(out).toContain('Choose a person');
    expect(out).toContain('Cy Park');
  });

  it('shows what was refused, or the failure of the save, in words', () => {
    expect(html(form({ error: 'Choose who covers.' }))).toContain('Choose who covers.');
  });

  it('checks the form before anything is sent', () => {
    expect(checkOverride('', '', '', 'Europe/London')).toEqual({ ok: false, error: 'Choose who covers.' });
    expect(checkOverride('u-ann', '', '', 'Europe/London')).toEqual({ ok: false, error: 'Choose a start and an end.' });
    expect(checkOverride('u-ann', '2026-10-20T17:00', '2026-10-20T09:00', 'Europe/London')).toEqual({ ok: false, error: 'The end must be after the start.' });
    expect(checkOverride('u-ann', '2026-10-20T09:00', '2026-10-20T17:00', 'Europe/London')).toEqual({
      ok: true,
      input: { userId: 'u-ann', startsAt: '2026-10-20T08:00:00.000Z', endsAt: '2026-10-20T16:00:00.000Z' },
    });
  });

  it('the footer is Cancel and the one primary, which says it is working while it saves', () => {
    const onSave = jest.fn();
    const onCancel = jest.fn();
    const el = <OverrideDrawerFooter onSave={onSave} onCancel={onCancel} />;
    click(el, 'Add override');
    click(el, 'Cancel');
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    const busy = html(<OverrideDrawerFooter saving onSave={onSave} onCancel={onCancel} />);
    expect(busy).toContain('Adding…');
    expect(busy).toContain('aria-busy="true"');
  });
});

// ---- layers ----------------------------------------------------------------
function layersProps(over: Partial<LayersEditorProps> = {}): LayersEditorProps {
  return { layers: [LAYER], zone: 'Europe/London', members: MEMBERS, onChange: jest.fn(), onSave: jest.fn(), nowMs: Date.parse('2026-10-20T12:00:00Z'), ...over };
}
function layersFormProps(over: Partial<LayersFormProps> = {}): LayersFormProps {
  return { layers: [LAYER], zone: 'Europe/London', members: MEMBERS, onChange: jest.fn(), nowMs: Date.parse('2026-10-20T12:00:00Z'), ...over };
}

describe('LayersEditor (the section)', () => {
  const section = (over: Partial<LayersEditorProps> = {}): React.ReactElement => (
    <LayersEditor {...layersProps({ onOpenChange: jest.fn(), ...over })} />
  );

  it('lists the saved layers in short lines and keeps the editor off the page until asked', () => {
    const out = html(section());
    expect(out).toContain('>Edit layers<');
    expect(out).toContain('Highest precedence');
    expect(out).toContain('Primary');
    expect(out).toContain('Weekly, handoff 09:00. Ann Lee, Bo Kim.');
    expect(out).not.toContain('Add a layer');
    expect(out).not.toContain('Layer name');
  });

  it('lists the saved layers, not the draft being edited', () => {
    const out = html(section({ saved: [LAYER], layers: [{ ...LAYER, name: 'Typed but not saved' }] }));
    expect(out).toContain('Primary');
    expect(out).not.toContain('Typed but not saved');
  });

  it('the precedence rule is an info tip beside the heading, not a paragraph', () => {
    const el = section();
    expect(tipText(el, 'About layers')).toBe(LAYERS_INTRO);
    expect(html(el)).not.toContain(LAYERS_INTRO);
    expect(longestParagraph(html(el))).toBeLessThanOrEqual(20);
  });

  it('Edit layers asks the page to open the drawer', () => {
    const onOpenChange = jest.fn();
    click(section({ onOpenChange }), 'Edit layers');
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('says nobody is on call when there are no layers', () => {
    const out = html(section({ saved: [], layers: [] }));
    expect(out).toContain('No layers yet');
    expect(out).toContain('Without one, nobody is on call.');
  });

  it('opens with the editor and its footer in a drawer', () => {
    const out = html(section({ open: true }));
    expect(out).toContain('Layer name');
    expect(out).toContain('Add a layer');
    expect(out).toContain('>Save layers<');
    expect(out).toContain('>Cancel<');
  });

  it('warns on the page when someone in the layers left the organization', () => {
    expect(html(section({ hasMemberIssues: true }))).toContain('no longer in the organization');
  });

  it('summarises a layer: the rotation, the handoff, who, and whether it only covers some times', () => {
    expect(layerSummary(LAYER, MEMBERS)).toBe('Weekly, handoff 09:00. Ann Lee, Bo Kim.');
    expect(layerSummary({ ...LAYER, shift: { kind: 'hours', hours: 12 }, memberUserIds: ['u-gone'] }, MEMBERS)).toBe('Every 12 hours, handoff 09:00. Former member.');
    expect(layerSummary({ ...LAYER, restrictions: [{ days: ['mon'], from: '09:00', to: '17:00' }] }, MEMBERS)).toContain('Some times only.');
  });

  it('without a drawer to open it is the form alone', () => {
    expect(html(<LayersEditor {...layersProps()} />)).toBe(html(<LayersForm {...layersFormProps()} />));
  });
});

describe('LayersForm (the drawer body)', () => {
  it('shows names, never ids, the precedence rule and the warning that saving can change who is on call', () => {
    const out = html(<LayersForm {...layersFormProps()} />);
    expect(out).toContain('Ann Lee');
    expect(out).toContain('Bo Kim');
    expect(out).not.toContain('u-ann');
    expect(out).toContain('Highest precedence');
    expect(out).toContain(SAVE_WARNING);
    expect(out).toContain('Starts (Europe/London)');
  });

  it('the save consequence is one visible line at the foot of the form', () => {
    const out = html(<LayersForm {...layersFormProps()} />);
    expect(out.indexOf('Add a layer')).toBeLessThan(out.indexOf(SAVE_WARNING));
  });

  it('a person who left reads as Former member', () => {
    const out = html(<LayersForm {...layersFormProps({ layers: [{ ...LAYER, memberUserIds: ['u-gone'] }] })} />);
    expect(out).toContain('Former member');
    expect(out).not.toContain('u-gone');
  });

  it('gives the reasons the save is off', () => {
    expect(html(<LayersForm {...layersFormProps({ layers: [{ ...LAYER, memberUserIds: [] }] })} />)).toContain('Add at least one person');
  });

  it('up and down change layer order; the ends are disabled', () => {
    const second: LayerInput = { ...LAYER, id: 'layer-2', name: 'Weekdays' };
    const p = layersFormProps({ layers: [LAYER, second] });
    const el = <LayersForm {...p} />;
    expect(buttonsLabelled(el, 'Move up')[0].props.disabled).toBe(true);
    expect(buttonsLabelled(el, 'Move down')[1].props.disabled).toBe(true);
    click(el, 'Move down', 0);
    expect(p.onChange).toHaveBeenCalledWith([second, LAYER]);
    expect(html(el)).toContain('Precedence 2');
  });

  it('adding a layer appends a weekly one starting today in the schedule zone', () => {
    const p = layersFormProps();
    click(<LayersForm {...p} />, 'Add a layer');
    const next = (p.onChange as jest.Mock).mock.calls[0][0] as LayerInput[];
    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ name: 'Layer 2', startsAtLocal: '2026-10-20T00:00', shift: { kind: 'weekly' }, handoffTime: '09:00' });
  });

  it('member order is changed with buttons, not drag and drop', () => {
    const p = layersFormProps();
    click(<LayersForm {...p} />, 'Move Ann Lee later');
    expect(p.onChange).toHaveBeenCalledWith([{ ...LAYER, memberUserIds: ['u-bo', 'u-ann'] }]);
  });

  it('a restriction row has day checkboxes and a from and to time', () => {
    const out = html(<LayersForm {...layersFormProps({ layers: [{ ...LAYER, restrictions: [{ days: ['mon', 'tue'], from: '09:00', to: '17:00' }] }] })} />);
    expect(out).toContain('Days for restriction 1');
    expect(out).toContain('Only cover these times');
    expect(out).toContain('value="09:00"');
    expect(out).toContain('value="17:00"');
  });

  it('warns when someone is no longer in the organization', () => {
    expect(html(<LayersForm {...layersFormProps({ hasMemberIssues: true })} />)).toContain('no longer in the organization');
  });

  it('shows a failed save in the drawer', () => {
    expect(html(<LayersForm {...layersFormProps({ notice: 'Could not save the layers.' })} />)).toContain('Could not save the layers.');
  });
});

describe('LayersDrawerFooter', () => {
  it('save is off until the layers are valid', () => {
    const noOne = [{ ...LAYER, memberUserIds: [] }];
    expect(buttonsLabelled(<LayersDrawerFooter layers={noOne} onSave={jest.fn()} onCancel={jest.fn()} />, 'Save layers')[0].props.disabled).toBe(true);
    expect(buttonsLabelled(<LayersDrawerFooter layers={[LAYER]} onSave={jest.fn()} onCancel={jest.fn()} />, 'Save layers')[0].props.disabled).toBeFalsy();
  });

  it('save and cancel call back', () => {
    const onSave = jest.fn();
    const onCancel = jest.fn();
    const el = <LayersDrawerFooter layers={[LAYER]} onSave={onSave} onCancel={onCancel} />;
    click(el, 'Save layers');
    click(el, 'Cancel');
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('says it is saving and keeps its fill while it does', () => {
    const out = html(<LayersDrawerFooter layers={[LAYER]} saving onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(out).toContain('Saving…');
    expect(out).toContain('aria-busy="true"');
  });
});

// ---- policies --------------------------------------------------------------
const SCHEDULES: ScheduleSummary[] = [SCHEDULE, { ...SCHEDULE, id: 's2', name: 'Platform secondary' }];
const POLICY: PolicyView = { id: 'pol-uuid', name: 'Main', repeat: 2, steps: [{ targets: [{ kind: 'schedule', id: 'sched-uuid-1' }], waitMinutes: 10 }, { targets: [{ kind: 'user', id: 'u-cy' }], waitMinutes: 1 }] };

describe('Policies', () => {
  it('summarises steps by name, and the repeat', () => {
    expect(stepSummary(POLICY.steps[0], 0, SCHEDULES, MEMBERS)).toBe('Step 1: page Platform primary, then wait 10 minutes');
    expect(stepSummary(POLICY.steps[1], 1, SCHEDULES, MEMBERS)).toBe('Step 2: page Cy Park, then wait 1 minute');
    expect(repeatSummary(0)).toBe('Does not repeat.');
    expect(repeatSummary(1)).toBe('Repeats 1 more time if nobody answers.');
    expect(repeatSummary(3)).toBe('Repeats 3 more times if nobody answers.');
  });

  const panel = (over: Partial<React.ComponentProps<typeof PoliciesPanel>> = {}): React.ReactElement => (
    <PoliciesPanel policies={[POLICY]} schedules={SCHEDULES} members={MEMBERS} defaultPolicyId="pol-uuid" editing={null} editingId={null} onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onArchive={jest.fn()} {...over} />
  );

  it('lists policies with the default tagged, and never an id', () => {
    const out = html(panel());
    expect(out).toContain('Main');
    expect(out).toContain('default');
    expect(out).toContain('Repeats 2 more times');
    expect(out).not.toContain('pol-uuid');
    expect(out).not.toContain('sched-uuid-1');
  });

  it('has no form on the page until asked for: the editor is a drawer that is closed', () => {
    const out = html(panel());
    expect(out).not.toContain('data-testid="oc-policy-editor"');
    expect(out).not.toContain('Policy name');
    expect(out).not.toContain('role="dialog"');
  });

  it('the intro is an info tip, and one "New policy" button is the primary', () => {
    expect(tipText(panel(), 'About escalation policies')).toBe(POLICIES_INFO);
    const out = html(panel());
    expect(out).not.toContain(POLICIES_INFO);
    expect(out.match(/>New policy</g)).toHaveLength(1);
    click(panel(), 'New policy');
  });

  it('New policy and Edit open the editor through onEdit', () => {
    const onEdit = jest.fn();
    click(panel({ onEdit }), 'New policy');
    expect(onEdit).toHaveBeenCalledWith('new');
    click(panel({ onEdit }), 'Edit');
    expect(onEdit).toHaveBeenCalledWith('pol-uuid');
  });

  it('an empty list is an empty state whose one action is New policy', () => {
    const out = html(panel({ policies: [] }));
    expect(out).toContain('No escalation policies yet');
    expect(out.match(/>New policy</g)).toHaveLength(1);
    expect(out).not.toContain('No policies yet.');
  });

  it('every policy has a menu with Archive and nothing else, the default one too: it says why it cannot be archived', () => {
    expect(menuIds(panel(), 'Actions for Main')).toEqual(['archive']);
    const other = panel({ defaultPolicyId: null });
    expect(menuIds(other, 'Actions for Main')).toEqual(['archive']);
    expect(archiveDefaultPolicyMessage('Main')).toBe('Main is the default policy, so it cannot be archived. Choose another default first.');
  });

  it('Archive asks first: the menu item only opens the question, and the question states the consequence', () => {
    const onArchive = jest.fn();
    pick(panel({ defaultPolicyId: null, onArchive }), 'Actions for Main', 'archive');
    expect(onArchive).not.toHaveBeenCalled();
    expect(archivePolicyMessage('Main')).toBe('Archive Main? It will no longer be used for paging.');
  });

  it('an open editor is a drawer titled New policy or Edit policy, and warns when it edits the default', () => {
    const draft = { name: POLICY.name, steps: POLICY.steps, repeat: POLICY.repeat };
    const edit = html(panel({ editing: draft, editingId: 'pol-uuid' }));
    expect(edit).toContain('role="dialog"');
    expect(edit).toContain('Edit policy');
    expect(edit).toContain(REAPPROVAL_NOTE);
    expect(edit).toContain('Save policy');
    const fresh = html(panel({ editing: blankPolicy(), editingId: 'new' }));
    expect(fresh).toContain('New policy');
    expect(fresh).not.toContain(REAPPROVAL_NOTE);
    // editing a policy that is not the default says nothing about re-approval
    expect(html(panel({ defaultPolicyId: null, editing: draft, editingId: 'pol-uuid' }))).not.toContain(REAPPROVAL_NOTE);
  });

  it('a save or archive problem is visible when the drawer is closed', () => {
    expect(html(panel({ notice: 'Could not archive the policy. It may be the default.' }))).toContain('Could not archive the policy.');
  });

  it('a new policy editor offers steps, waits and repeat', () => {
    const p: PolicyInput = blankPolicy();
    const el = <PolicyEditor policy={p} schedules={SCHEDULES} members={MEMBERS} onChange={jest.fn()} />;
    const out = html(el);
    expect(out).toContain('Wait before the next step (minutes)');
    expect(out).toContain('Repeat the whole policy (0 to 5 times)');
    expect(out).toContain('Platform secondary');
    expect(out).toContain('choose who to page');
    expect(out).not.toContain(REAPPROVAL_NOTE);
  });

  it('the drawer footer saves only a valid policy, and Cancel calls back', () => {
    const onSave = jest.fn();
    const onCancel = jest.fn();
    const bad = <PolicyDrawerFooter policy={blankPolicy()} onSave={onSave} onCancel={onCancel} />;
    expect(buttonsLabelled(bad, 'Save policy')[0].props.disabled).toBe(true);
    const good = <PolicyDrawerFooter policy={{ name: 'Main', steps: [{ targets: [{ kind: 'schedule', id: 's1' }], waitMinutes: 5 }], repeat: 0 }} onSave={onSave} onCancel={onCancel} />;
    expect(buttonsLabelled(good, 'Save policy')[0].props.disabled).toBeFalsy();
    click(good, 'Save policy');
    click(good, 'Cancel');
    expect(onSave).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
    expect(buttonsLabelled(<PolicyDrawerFooter policy={blankPolicy()} saving onSave={onSave} onCancel={onCancel} />, 'Saving…')[0].props.disabled).toBe(true);
  });

  it('adding a step appends one with a five minute wait', () => {
    const onChange = jest.fn();
    click(<PolicyEditor policy={blankPolicy()} schedules={SCHEDULES} members={MEMBERS} onChange={onChange} />, 'Add a step');
    expect((onChange.mock.calls[0][0] as PolicyInput).steps).toHaveLength(2);
    expect((onChange.mock.calls[0][0] as PolicyInput).steps[1]).toEqual({ targets: [], waitMinutes: 5 });
  });
});

// ---- schedule form ---------------------------------------------------------
describe('ScheduleForm', () => {
  const zones = ['UTC', 'Europe/London'];
  it('names the schedule and its time zone, and only an edit warns about the zone', () => {
    const fresh = html(<ScheduleForm mode="new" draft={{ name: '', timeZone: 'UTC' }} zones={zones} onChange={jest.fn()} />);
    expect(fresh).toContain('>Name<');
    expect(fresh).toContain('>Time zone<');
    expect(fresh).not.toContain(TIME_ZONE_NOTE);
    const edit = html(<ScheduleForm mode="edit" draft={{ name: 'Platform', timeZone: 'Asia/Tokyo' }} zones={zones} onChange={jest.fn()} />);
    expect(edit).toContain(TIME_ZONE_NOTE);
    // a saved zone that is not in the list is kept
    expect(edit).toContain('<option value="Asia/Tokyo" selected="">Asia/Tokyo</option>');
  });

  it('shows a save problem as an alert', () => {
    expect(html(<ScheduleForm mode="new" draft={{ name: 'x', timeZone: 'UTC' }} zones={zones} onChange={jest.fn()} notice="Could not create the schedule." />)).toMatch(/role="alert"[^]*Could not create the schedule\./);
  });

  it('needs a name; an edit also needs something changed', () => {
    expect(scheduleErrors({ name: '  ', timeZone: 'UTC' })).toEqual(['Give the schedule a name.']);
    expect(scheduleErrors({ name: 'a', timeZone: 'UTC' })).toEqual([]);
    const d = { name: 'a', timeZone: 'UTC' };
    const footer = (mode: 'new' | 'edit', changed: boolean, draft = d) => <ScheduleDrawerFooter mode={mode} draft={draft} changed={changed} onSave={jest.fn()} onCancel={jest.fn()} />;
    expect(buttonsLabelled(footer('new', false), 'Create schedule')[0].props.disabled).toBeFalsy();
    expect(buttonsLabelled(footer('new', false, { name: '', timeZone: 'UTC' }), 'Create schedule')[0].props.disabled).toBe(true);
    expect(buttonsLabelled(footer('edit', false), 'Save')[0].props.disabled).toBe(true);
    expect(buttonsLabelled(footer('edit', true), 'Save')[0].props.disabled).toBeFalsy();
  });
});

// ---- source ----------------------------------------------------------------
const SOURCE: OnCallSourceView = { source: 'derived', defaultPolicyId: null, complete: false, derivedProvider: 'PagerDuty' };
const VALID: StandingApprovalView = { valid: true, version: 'v1', approvedByUserId: 'u-cy', approvedByName: 'Cy Park', approvedAt: '2026-10-17T10:00:00.000Z' };
const MISMATCH: StandingApprovalView = { valid: false, reason: 'approval-version-mismatch' };

function formProps(over: Partial<SourceFormProps> = {}): SourceFormProps {
  return { source: SOURCE, policies: [POLICY], onSave: jest.fn(), ...over };
}

describe('SourceChip', () => {
  const chip = (isAdmin: boolean, source: OnCallSourceView | undefined = SOURCE): React.ReactElement => (
    <SourceChip source={source} isAdmin={isAdmin} open={false} onOpenChange={jest.fn()}>
      <SourceForm {...formProps()} />
    </SourceChip>
  );

  it('an admin gets "Source: PagerDuty" as a button that opens the form; the form is not on the page until then', () => {
    const out = html(chip(true));
    expect(out).toContain('data-testid="oc-source-chip"');
    expect(out).toContain('Source: PagerDuty');
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain('data-testid="oc-source"');
    expect(out).not.toContain('Default escalation policy');
  });

  it('a member sees where on-call comes from as a plain label, with no form', () => {
    const out = html(chip(false));
    expect(out).toContain('Source: PagerDuty');
    expect(out).toContain('oc-source-chip--static');
    expect(out).not.toContain('<button');
  });

  it('replaces the lead line that contradicted itself', () => {
    expect(html(chip(true))).not.toContain('Build schedules and escalation policies here');
    expect(html(chip(true))).not.toContain('On-call comes from');
  });

  it('shows the form with the source and the default policy when open', () => {
    const open = html(
      <SourceChip source={SOURCE} isAdmin open onOpenChange={jest.fn()}>
        <SourceForm {...formProps()} />
      </SourceChip>,
    );
    expect(open).toContain('role="dialog"');
    expect(open).toContain('Default escalation policy');
    expect(open).toContain('Connected provider (PagerDuty)');
    expect(open).toContain('Landfall schedules');
    expect(open).not.toContain('pagerduty');
  });
});

describe('SourceForm', () => {
  it('Save is off until something changes, and a change says that it ends the approval', () => {
    expect(buttonsLabelled(<SourceForm {...formProps()} />, 'Save')[0].props.disabled).toBe(true);
    expect(html(<SourceForm {...formProps()} />)).not.toContain(REAPPROVAL_NOTE);
  });

  it('warns when Landfall is the source but the setup is incomplete', () => {
    const out = html(<SourceForm {...formProps({ source: { source: 'landfall', defaultPolicyId: null, complete: false, derivedProvider: null } })} />);
    expect(out).toContain(INCOMPLETE_WARNING);
    expect(out).toContain('data-testid="oc-incomplete"');
  });

  it('shows a save problem and a busy state', () => {
    expect(html(<SourceForm {...formProps({ notice: 'Could not change the source.' })} />)).toMatch(/role="alert"[^]*Could not change the source\./);
    expect(html(<SourceForm {...formProps({ busy: true })} />)).toContain('Saving…');
  });

  it('shows the display name in the select, never the raw provider id', () => {
    const src = { source: 'derived', defaultPolicyId: null, complete: false, derivedProvider: 'pagerduty' } as const;
    const out = html(<SourceForm {...formProps({ source: src })} />);
    expect(out).toContain('Connected provider (PagerDuty)');
    expect(out).not.toContain('pagerduty');
  });
});

describe('EscalationApprovalRow', () => {
  const row = (approval: StandingApprovalView | undefined, over: Partial<React.ComponentProps<typeof EscalationApprovalRow>> = {}): React.ReactElement => (
    <EscalationApprovalRow approval={approval} onGrant={jest.fn()} onRevoke={jest.fn()} {...over} />
  );

  it('is one line: off and not approved, with the one button that fits', () => {
    const el = row({ valid: false, reason: 'no-approval' });
    const out = html(el);
    expect(out).toContain('Auto-escalation off: not approved.');
    expect(out).not.toContain('Automatic escalation has not been approved');
    expect(buttonsLabelled(el, 'Approve this setup')).toHaveLength(1);
    expect(buttonsLabelled(el, 'Revoke approval')).toHaveLength(0);
  });

  it('says who approved, and offers Revoke only then', () => {
    const el = row(VALID);
    expect(html(el)).toContain('Auto-escalation on: approved by Cy Park.');
    expect(buttonsLabelled(el, 'Revoke approval')).toHaveLength(1);
    expect(buttonsLabelled(el, 'Approve this setup')).toHaveLength(0);
  });

  it('a changed setup reads as needing approval again', () => {
    expect(html(row(MISMATCH))).toContain('the setup changed, so it needs approval again');
  });

  it('grant and revoke call back', () => {
    const onGrant = jest.fn();
    const onRevoke = jest.fn();
    click(row(MISMATCH, { onGrant }), 'Approve this setup');
    click(row(VALID, { onRevoke }), 'Revoke approval');
    expect(onGrant).toHaveBeenCalled();
    expect(onRevoke).toHaveBeenCalled();
  });

  it('says so while the approval is still loading, and shows a problem', () => {
    expect(html(row(undefined))).toContain('Checking the approval');
    expect(html(row(MISMATCH, { notice: 'Could not approve.' }))).toMatch(/role="alert"[^]*Could not approve\./);
  });
});

describe('AutoPageApprovalRow', () => {
  const NONE: AutoPageApprovalView = { valid: false, status: 'none', needsReapproval: false };
  const row = (approval: AutoPageApprovalView | undefined, over: Partial<React.ComponentProps<typeof AutoPageApprovalRow>> = {}): React.ReactElement => (
    <AutoPageApprovalRow approval={approval} onGrant={jest.fn()} onRevoke={jest.fn()} {...over} />
  );

  it('does not approve on one click: Approve asks first, and the question says what approving does', () => {
    const onGrant = jest.fn();
    click(row(NONE, { onGrant }), 'Approve auto-paging');
    expect(onGrant).not.toHaveBeenCalled();
    expect(AUTOPAGE_COPY).toContain('page the people in the routed policy automatically');
    expect(html(row(NONE))).not.toContain(AUTOPAGE_COPY);
  });

  it('offers Revoke when granted, even when the rules have changed since', () => {
    const onRevoke = jest.fn();
    const stale: AutoPageApprovalView = { valid: false, status: 'granted', needsReapproval: true };
    expect(html(row(stale))).toContain('Rules changed, approve again');
    expect(buttonsLabelled(row(stale), 'Revoke auto-paging')).toHaveLength(1);
    expect(buttonsLabelled(row(stale), 'Approve auto-paging')).toHaveLength(1);
    click(row(stale, { onRevoke }), 'Revoke auto-paging');
    expect(onRevoke).toHaveBeenCalled();
  });

  it('a valid approval offers only Revoke', () => {
    const el = row({ valid: true, status: 'granted', needsReapproval: false, decidedByName: 'Maya Cohen' });
    expect(html(el)).toContain('by Maya Cohen');
    expect(buttonsLabelled(el, 'Approve auto-paging')).toHaveLength(0);
    expect(buttonsLabelled(el, 'Revoke auto-paging')).toHaveLength(1);
  });
});

// ---- copy -------------------------------------------------------------------
describe('copy', () => {
  it('has no em dashes anywhere in what the tab renders', () => {
    const all = [
      html(<LayersEditor {...layersProps({ onOpenChange: jest.fn(), open: true })} />),
      html(<OverrideForm draft={{ who: '', start: '', end: '' }} onChange={jest.fn()} scheduleZone="UTC" candidates={MEMBERS} isAdmin error="Choose who covers." />),
      html(<ShiftsList segments={SEGMENTS} scheduleZone="UTC" viewerZone="Asia/Tokyo" />),
      html(<OverridesPanel {...overridesProps({ isAdmin: true })} />),
      html(<SourceForm {...formProps()} />),
      html(<EscalationApprovalRow approval={MISMATCH} onGrant={jest.fn()} onRevoke={jest.fn()} />),
      html(<PoliciesPanel policies={[POLICY]} schedules={SCHEDULES} members={MEMBERS} defaultPolicyId={null} editing={null} editingId={null} onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onArchive={jest.fn()} />),
    ].join('\n');
    expect(all).not.toContain('—');
  });

  it('keeps each panel inside the text budget: no paragraph over 20 words', () => {
    for (const out of [
      html(<LayersEditor {...layersProps({ onOpenChange: jest.fn(), open: true })} />),
      html(<OverridesPanel {...overridesProps({ isAdmin: true })} />),
      html(<PoliciesPanel policies={[POLICY]} schedules={SCHEDULES} members={MEMBERS} defaultPolicyId={null} editing={null} editingId={null} onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onArchive={jest.fn()} />),
      html(<ScheduleList schedules={[SCHEDULE]} selectedId={null} onSelect={() => undefined} />),
    ]) {
      expect(longestParagraph(out)).toBeLessThanOrEqual(20);
    }
  });

  it('the overrides intro is an info tip', () => {
    const el = <OverridesPanel {...overridesProps()} />;
    expect(tipText(el, 'About overrides')).toBe(OVERRIDES_INFO);
    expect(html(el)).not.toContain('An override puts one person on call');
  });
});

describe('provider display names', () => {
  it('maps ids to names a person knows', () => {
    expect(providerDisplayName('pagerduty')).toBe('PagerDuty');
    expect(providerDisplayName('PagerDuty')).toBe('PagerDuty');
    expect(providerDisplayName('opsgenie')).toBe('Opsgenie');
    expect(providerDisplayName('memory')).toBe('In-memory (test)');
    expect(providerDisplayName('splunk_on_call')).toBe('Splunk On Call');
  });
});
