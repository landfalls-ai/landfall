// oncall.test.tsx — specs/20261017-130858-native-oncall (T016).
//
// No jsdom in this repo. The views are pure, so they are rendered to a string for
// what they show; for what their buttons do the element tree is expanded by hand
// (function components are called, `useState` is pinned to its initial value) and
// the `onClick` of the button with a given label is invoked.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { LayerInput, OnCallSourceView, PolicyInput, PolicyView, ScheduleSummary, ShiftSegment, StandingApprovalView } from '../../api/nativeOnCall';
import { LayersEditor, type LayersEditorProps } from './LayersEditor';
import { PoliciesPanel, PolicyEditor, repeatSummary, stepSummary } from './PoliciesPanel';
import { GAP_NOW, NO_SCHEDULES, ScheduleList } from './ScheduleList';
import { NOBODY_ON_CALL, OverridesPanel, ShiftsList, type OverridesPanelProps } from './ShiftsAndOverrides';
import { INCOMPLETE_WARNING, SourcePanel, type SourcePanelProps } from './SourcePanel';
import {
  REAPPROVAL_NOTE,
  SAVE_WARNING,
  approvalSentence,
  blankLayer,
  blankPolicy,
  buildOverrideWindow,
  cleanLayer,
  layerErrors,
  moveItem,
  policyErrors,
  toggleDay,
  providerDisplayName,
} from './model';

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

  it('approvalSentence names what to do', () => {
    expect(approvalSentence({ valid: true, version: 'v', approvedByUserId: 'u', approvedByName: 'Cy Park', approvedAt: 'x' })).toContain('Cy Park');
    expect(approvalSentence({ valid: false, reason: 'approval-version-mismatch' })).toContain('approves it again');
    expect(approvalSentence({ valid: false, reason: 'no-approval' })).toContain('has not been approved');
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
  it('a member can add for themselves only, and remove only their own', () => {
    const out = html(<OverridesPanel {...overridesProps()} />);
    expect(out).toContain('Who covers');
    expect(out).toContain('You');
    expect(out).not.toContain('Choose a person');
    const removes = buttonsLabelled(<OverridesPanel {...overridesProps()} />, 'Remove');
    expect(removes).toHaveLength(1);
    removes[0].props.onClick?.();
  });

  it('removing an override reports its id', () => {
    const p = overridesProps();
    click(<OverridesPanel {...p} />, 'Remove');
    expect(p.onRemove).toHaveBeenCalledWith('o2');
  });

  it('an admin picks anyone and may remove any override', () => {
    const p = overridesProps({ isAdmin: true });
    const out = html(<OverridesPanel {...p} />);
    expect(out).toContain('Choose a person');
    expect(out).toContain('Cy Park');
    expect(buttonsLabelled(<OverridesPanel {...p} />, 'Remove')).toHaveLength(2);
  });

  it('a member whose identity is unknown is pointed at an admin, not given a picker', () => {
    const out = html(<OverridesPanel {...overridesProps({ selfUserId: undefined })} />);
    expect(out).toContain('An admin can add an override for you.');
    expect(out).not.toContain('Add override');
  });

  it('adding with nothing typed shows a message and sends nothing', () => {
    const p = overridesProps();
    click(<OverridesPanel {...p} />, 'Add override');
    expect(p.onAdd).not.toHaveBeenCalled();
  });

  it('shows the times in the schedule zone and never an id', () => {
    const out = html(<OverridesPanel {...overridesProps()} />);
    expect(out).toContain('09:00');
    expect(out).not.toContain('u-bo');
  });
});

// ---- layers ----------------------------------------------------------------
function layersProps(over: Partial<LayersEditorProps> = {}): LayersEditorProps {
  return { layers: [LAYER], zone: 'Europe/London', members: MEMBERS, onChange: jest.fn(), onSave: jest.fn(), nowMs: Date.parse('2026-10-20T12:00:00Z'), ...over };
}

describe('LayersEditor', () => {
  it('shows names, never ids, the precedence rule and the warning that saving can change who is on call', () => {
    const out = html(<LayersEditor {...layersProps()} />);
    expect(out).toContain('Ann Lee');
    expect(out).toContain('Bo Kim');
    expect(out).not.toContain('u-ann');
    expect(out).toContain('Highest precedence');
    expect(out).toContain('the higher one wins');
    expect(out).toContain(SAVE_WARNING);
    expect(out).toContain('Starts (Europe/London)');
  });

  it('a person who left reads as Former member', () => {
    const out = html(<LayersEditor {...layersProps({ layers: [{ ...LAYER, memberUserIds: ['u-gone'] }] })} />);
    expect(out).toContain('Former member');
    expect(out).not.toContain('u-gone');
  });

  it('save is off, with the reasons, until the layers are valid', () => {
    const bad = html(<LayersEditor {...layersProps({ layers: [{ ...LAYER, memberUserIds: [] }] })} />);
    expect(bad).toContain('Add at least one person');
    const saveBad = buttonsLabelled(<LayersEditor {...layersProps({ layers: [{ ...LAYER, memberUserIds: [] }] })} />, 'Save layers')[0];
    expect(saveBad.props.disabled).toBe(true);
    const saveGood = buttonsLabelled(<LayersEditor {...layersProps()} />, 'Save layers')[0];
    expect(saveGood.props.disabled).toBeFalsy();
  });

  it('save calls back', () => {
    const p = layersProps();
    click(<LayersEditor {...p} />, 'Save layers');
    expect(p.onSave).toHaveBeenCalled();
  });

  it('up and down change layer order; the ends are disabled', () => {
    const second: LayerInput = { ...LAYER, id: 'layer-2', name: 'Weekdays' };
    const p = layersProps({ layers: [LAYER, second] });
    const el = <LayersEditor {...p} />;
    expect(buttonsLabelled(el, 'Move up')[0].props.disabled).toBe(true);
    expect(buttonsLabelled(el, 'Move down')[1].props.disabled).toBe(true);
    click(el, 'Move down', 0);
    expect(p.onChange).toHaveBeenCalledWith([second, LAYER]);
    expect(html(el)).toContain('Precedence 2');
  });

  it('adding a layer appends a weekly one starting today in the schedule zone', () => {
    const p = layersProps();
    click(<LayersEditor {...p} />, 'Add a layer');
    const next = (p.onChange as jest.Mock).mock.calls[0][0] as LayerInput[];
    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ name: 'Layer 2', startsAtLocal: '2026-10-20T00:00', shift: { kind: 'weekly' }, handoffTime: '09:00' });
  });

  it('member order is changed with buttons, not drag and drop', () => {
    const p = layersProps();
    click(<LayersEditor {...p} />, 'Move Ann Lee later');
    expect(p.onChange).toHaveBeenCalledWith([{ ...LAYER, memberUserIds: ['u-bo', 'u-ann'] }]);
  });

  it('a restriction row has day checkboxes and a from and to time', () => {
    const out = html(<LayersEditor {...layersProps({ layers: [{ ...LAYER, restrictions: [{ days: ['mon', 'tue'], from: '09:00', to: '17:00' }] }] })} />);
    expect(out).toContain('Days for restriction 1');
    expect(out).toContain('Only cover these times');
    expect(out).toContain('value="09:00"');
    expect(out).toContain('value="17:00"');
  });

  it('warns when someone is no longer in the organization', () => {
    expect(html(<LayersEditor {...layersProps({ hasMemberIssues: true })} />)).toContain('no longer in the organization');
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

  it('the default policy cannot be archived', () => {
    expect(buttonsLabelled(panel(), 'Archive')[0].props.disabled).toBe(true);
    expect(buttonsLabelled(panel({ defaultPolicyId: null }), 'Archive')[0].props.disabled).toBeFalsy();
  });

  it('editing the default policy warns that approval must be renewed', () => {
    const out = html(panel({ editing: { name: POLICY.name, steps: POLICY.steps, repeat: POLICY.repeat }, editingId: 'pol-uuid' }));
    expect(out).toContain(REAPPROVAL_NOTE);
    expect(out).toContain('Save policy');
  });

  it('a new policy editor offers steps, waits and repeat, and refuses an empty one', () => {
    const p: PolicyInput = blankPolicy();
    const onSave = jest.fn();
    const el = <PolicyEditor policy={p} schedules={SCHEDULES} members={MEMBERS} onChange={jest.fn()} onSave={onSave} onCancel={jest.fn()} />;
    const out = html(el);
    expect(out).toContain('Wait before the next step (minutes)');
    expect(out).toContain('Repeat the whole policy (0 to 5 times)');
    expect(out).toContain('Platform secondary');
    expect(buttonsLabelled(el, 'Save policy')[0].props.disabled).toBe(true);
    expect(out).not.toContain(REAPPROVAL_NOTE);
  });

  it('adding a step appends one with a five minute wait', () => {
    const onChange = jest.fn();
    click(<PolicyEditor policy={blankPolicy()} schedules={SCHEDULES} members={MEMBERS} onChange={onChange} onSave={jest.fn()} onCancel={jest.fn()} />, 'Add a step');
    expect((onChange.mock.calls[0][0] as PolicyInput).steps).toHaveLength(2);
    expect((onChange.mock.calls[0][0] as PolicyInput).steps[1]).toEqual({ targets: [], waitMinutes: 5 });
  });
});

// ---- source ----------------------------------------------------------------
const SOURCE: OnCallSourceView = { source: 'derived', defaultPolicyId: null, complete: false, derivedProvider: 'PagerDuty' };
const VALID: StandingApprovalView = { valid: true, version: 'v1', approvedByUserId: 'u-cy', approvedByName: 'Cy Park', approvedAt: '2026-10-17T10:00:00.000Z' };
const MISMATCH: StandingApprovalView = { valid: false, reason: 'approval-version-mismatch' };

function sourceProps(over: Partial<SourcePanelProps> = {}): SourcePanelProps {
  return { source: SOURCE, policies: [POLICY], approval: MISMATCH, onSave: jest.fn(), onGrant: jest.fn(), onRevoke: jest.fn(), ...over };
}

describe('SourcePanel', () => {
  it('shows the current source and the approval state, with the re-approval explanation', () => {
    const out = html(<SourcePanel {...sourceProps()} />);
    expect(out).toContain('On-call comes from PagerDuty.');
    expect(out).toContain('approves it again');
    expect(out).toContain(REAPPROVAL_NOTE);
    expect(out).toContain('Landfall schedules');
  });

  it('Grant is offered when the approval is not valid, Revoke when it is', () => {
    const invalid = <SourcePanel {...sourceProps({ approval: MISMATCH })} />;
    expect(buttonsLabelled(invalid, 'Approve this setup')[0].props.disabled).toBeFalsy();
    expect(buttonsLabelled(invalid, 'Revoke approval')[0].props.disabled).toBe(true);
    const valid = <SourcePanel {...sourceProps({ approval: VALID })} />;
    expect(buttonsLabelled(valid, 'Approve this setup')[0].props.disabled).toBe(true);
    expect(buttonsLabelled(valid, 'Revoke approval')[0].props.disabled).toBeFalsy();
    expect(html(valid)).toContain('Cy Park');
  });

  it('grant and revoke call back', () => {
    const p = sourceProps();
    click(<SourcePanel {...p} />, 'Approve this setup');
    expect(p.onGrant).toHaveBeenCalled();
    const q = sourceProps({ approval: VALID });
    click(<SourcePanel {...q} />, 'Revoke approval');
    expect(q.onRevoke).toHaveBeenCalled();
  });

  it('Save is off until something changes', () => {
    expect(buttonsLabelled(<SourcePanel {...sourceProps()} />, 'Save')[0].props.disabled).toBe(true);
  });

  it('warns when Landfall is the source but the setup is incomplete', () => {
    const out = html(<SourcePanel {...sourceProps({ source: { source: 'landfall', defaultPolicyId: null, complete: false, derivedProvider: null } })} />);
    expect(out).toContain(INCOMPLETE_WARNING);
  });

  it('says so while the approval is still loading', () => {
    expect(html(<SourcePanel {...sourceProps({ approval: undefined })} />)).toContain('Checking the approval');
  });
});

// ---- copy -------------------------------------------------------------------
describe('copy', () => {
  it('has no em dashes anywhere in what the tab renders', () => {
    const all = [
      html(<LayersEditor {...layersProps()} />),
      html(<ShiftsList segments={SEGMENTS} scheduleZone="UTC" viewerZone="Asia/Tokyo" />),
      html(<OverridesPanel {...overridesProps({ isAdmin: true })} />),
      html(<SourcePanel {...sourceProps()} />),
      html(<PoliciesPanel policies={[POLICY]} schedules={SCHEDULES} members={MEMBERS} defaultPolicyId={null} editing={null} editingId={null} onEdit={jest.fn()} onChangeDraft={jest.fn()} onSave={jest.fn()} onCancel={jest.fn()} onArchive={jest.fn()} />),
    ].join('\n');
    expect(all).not.toContain('—');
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

  it('shows the display name in the source panel copy and select', () => {
    const src = { source: 'derived', defaultPolicyId: null, complete: false, derivedProvider: 'pagerduty' } as const;
    const out = html(<SourcePanel {...sourceProps({ source: src })} />);
    expect(out).toContain('On-call comes from PagerDuty.');
    expect(out).toContain('Connected provider (PagerDuty)');
    expect(out).not.toContain('pagerduty');
  });
});
