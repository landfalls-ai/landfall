// RoutingRulesPanel — which alerts page which policy (specs/20261017-oncall-routing-autopage,
// plan finding 18). An ordered list, first match wins, with a catch-all pinned last,
// an editor, and a "Test rules" dry run. Admins edit; members see it read-only.
// Pure apart from the tester's sample alert and the delete question: data and
// handlers in, markup out.
//
// specs/20261018-ui-overhaul (T059, FR-005, FR-011, FR-019): the editor and the test
// form open in Drawers (from "New rule" or a row's Edit, and from "Test rules"), so
// neither is on the page until asked for. A row is a switch, Edit and a menu (Move up,
// Move down, Delete, which asks first); "Add a catch-all" is a menu item beside New
// rule. The intro paragraph is an InfoTip. What stays visible: "Nothing is paged." in
// the test drawer, and "Saving a rule pauses auto-paging until re-approved." with the
// editor's Save. The delete question stays open until the delete has happened: `onDelete`
// may return a promise, the dialog is busy while it runs, and a failure is shown in the
// dialog. After a delete, focus moves to the next rule's menu button.
import React, { useRef, useState } from 'react';
import { Button, Drawer, EmptyState, Field, InfoTip, Menu, Notice, Toggle, type MenuItemSpec } from '@landfall/warroom-ui';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { SectionHeader } from '../shared/SectionHeader';
import { useFocusAfterRemoval } from '../settings/useFocusAfterRemoval';
import type {
  PolicyView,
  RoutingRuleInput,
  RoutingRuleView,
  RoutingTestAlert,
  RoutingTestResult,
  RoutingSeverity,
} from '../../api/nativeOnCall';
import { RestrictionRow } from './LayersEditor';
import { RULE_SAVE_NOTE, blankRestriction, removeAt, replaceAt } from './model';
import { useConfirmedAction } from '../shared/useConfirmedAction';
import {
  ROUTING_CATEGORIES,
  ROUTING_SEVERITIES,
  ROUTING_SOURCES,
  URGENCIES,
  actionSummary,
  blankHours,
  conditionSummary,
  hoursSummary,
  ruleErrors,
  sourceName,
  testResultSentence,
  toggleIn,
} from './routingModel';

export type RuleEditingId = string | 'new' | 'new-catchall';

function ChipToggles<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: readonly T[] | undefined;
  onChange: (next: T[]) => void;
}): React.ReactElement {
  return (
    <div className="oc-field">
      <span className="oc-label">{label}</span>
      <div className="oc-days" role="group" aria-label={label}>
        {options.map((o) => (
          <label key={o.id} className="oc-day">
            <input type="checkbox" checked={(value ?? []).includes(o.id)} onChange={() => onChange(toggleIn(value, o.id))} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}

export interface RuleEditorProps {
  rule: RoutingRuleInput;
  isCatchAll: boolean;
  policies: readonly PolicyView[];
  /** The organization's on-call source is PagerDuty, so a rule may name a PagerDuty policy by id. */
  pagerDutySource: boolean;
  zones: readonly string[];
  defaultZone: string;
  onChange: (r: RoutingRuleInput) => void;
  /** A failure line from the last save. */
  notice?: string;
}

export const RULES_INFO = 'First matching rule wins. The catch-all takes the rest.';
export const PAGERDUTY_INFO = 'Landfall never writes to PagerDuty.';
/** The format line under the PagerDuty policy id: what the id is for, which a person cannot guess from the label. */
export const PAGERDUTY_ID_HINT = "The id only names which policy's people to page.";

export function RuleEditor(props: RuleEditorProps): React.ReactElement {
  const { rule, isCatchAll, policies, pagerDutySource, zones, defaultZone, onChange, notice } = props;
  const errors = ruleErrors(rule, isCatchAll);
  const c = rule.conditions;
  const setC = (patch: Partial<typeof c>): void => onChange({ ...rule, conditions: { ...c, ...patch } });
  const tags = c.tags ?? [];
  const hours = rule.supportHours;
  const provider = rule.action.policy.provider;
  return (
    <div className="oc-policy-editor" data-testid="oc-rule-editor">
      <label className="oc-field oc-field--grow">
        <span className="oc-label">Rule name</span>
        <input className="oc-input" value={rule.name} maxLength={100} onChange={(e) => onChange({ ...rule, name: e.target.value })} />
      </label>

      {isCatchAll ? (
        <p className="oc-hint">This rule matches every alert no other rule matched. It always stays last.</p>
      ) : (
        <fieldset className="oc-rule-conditions">
          <legend className="oc-label">When an alert matches all of these</legend>
          <ChipToggles label="Source" options={ROUTING_SOURCES.map((s) => ({ id: s, label: sourceName(s) }))} value={c.sources} onChange={(sources) => setC({ sources })} />
          <ChipToggles label="Severity" options={ROUTING_SEVERITIES} value={c.severities} onChange={(severities: RoutingSeverity[]) => setC({ severities })} />
          <ChipToggles label="Category" options={ROUTING_CATEGORIES} value={c.categories} onChange={(categories) => setC({ categories })} />
          <label className="oc-field oc-field--grow">
            <span className="oc-label">Resources (comma separated)</span>
            <input
              className="oc-input"
              value={(c.entityIds ?? []).join(', ')}
              placeholder="checkout-service, orders-db"
              onChange={(e) => setC({ entityIds: e.target.value.split(',').map((x) => x.trim()) })}
            />
          </label>
          <label className="oc-field oc-field--grow">
            <span className="oc-label">Alert states (comma separated)</span>
            <input
              className="oc-input"
              value={(c.states ?? []).join(', ')}
              placeholder="alarm, firing"
              onChange={(e) => setC({ states: e.target.value.split(',').map((x) => x.trim()) })}
            />
          </label>
          <div className="oc-field">
            <span className="oc-label">Tags</span>
            {tags.length === 0 && <span className="oc-hint">No tag conditions.</span>}
            {tags.map((t, i) => (
              <div key={i} className="oc-row" data-testid="oc-rule-tag">
                <label className="oc-field oc-field--grow">
                  <span className="oc-label">Tag name</span>
                  <input className="oc-input" value={t.key} onChange={(e) => setC({ tags: replaceAt(tags, i, { ...t, key: e.target.value }) })} />
                </label>
                <label className="oc-field oc-field--grow">
                  <span className="oc-label">Value</span>
                  <input className="oc-input" value={t.value} onChange={(e) => setC({ tags: replaceAt(tags, i, { ...t, value: e.target.value }) })} />
                </label>
                <Button small variant="ghost" onClick={() => setC({ tags: removeAt(tags, i) })}>
                  Remove tag
                </Button>
              </div>
            ))}
            <div>
              <Button small variant="outline" onClick={() => setC({ tags: [...tags, { key: '', value: '' }] })}>
                Add a tag
              </Button>
            </div>
          </div>
        </fieldset>
      )}

      <div className="oc-row">
        {pagerDutySource && (
          <label className="oc-field">
            <span className="oc-label">Policy from</span>
            <select
              className="oc-input"
              value={provider}
              onChange={(e) => onChange({ ...rule, action: { ...rule.action, policy: { provider: e.target.value as 'native' | 'pagerduty', id: '' } } })}
            >
              <option value="native">Landfall policies</option>
              <option value="pagerduty">PagerDuty</option>
            </select>
          </label>
        )}
        {provider === 'pagerduty' ? (
          <div className="oc-field oc-field--grow">
            <Field label="PagerDuty escalation policy id" hint={PAGERDUTY_ID_HINT} info={<InfoTip label="About PagerDuty policies">{PAGERDUTY_INFO}</InfoTip>}>
              <input
                className="oc-input"
                value={rule.action.policy.id}
                onChange={(e) => onChange({ ...rule, action: { ...rule.action, policy: { provider: 'pagerduty', id: e.target.value } } })}
              />
            </Field>
          </div>
        ) : (
          <label className="oc-field oc-field--grow">
            <span className="oc-label">Page this policy</span>
            <select
              className="oc-input"
              value={rule.action.policy.id}
              onChange={(e) => onChange({ ...rule, action: { ...rule.action, policy: { provider: 'native', id: e.target.value } } })}
            >
              <option value="">Choose a policy…</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="oc-field">
          <span className="oc-label">Urgency</span>
          <select className="oc-input" value={rule.action.urgency} onChange={(e) => onChange({ ...rule, action: { ...rule.action, urgency: e.target.value as RoutingRuleInput['action']['urgency'] } })}>
            {URGENCIES.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="oc-rule-conditions oc-rule-hours">
        <legend className="oc-label">Support hours</legend>
        {!hours && <span className="oc-hint">Not set: this rule can page at any time.</span>}
        {hours && (
          <>
            <div className="oc-row">
              <label className="oc-field">
                <span className="oc-label">Time zone</span>
                <select className="oc-input" value={hours.zone} onChange={(e) => onChange({ ...rule, supportHours: { ...hours, zone: e.target.value } })}>
                  {(zones.includes(hours.zone) ? zones : [hours.zone, ...zones]).map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </label>
              <label className="oc-field">
                <span className="oc-label">Outside these hours</span>
                <select
                  className="oc-input"
                  value={hours.outside}
                  onChange={(e) => onChange({ ...rule, supportHours: { ...hours, outside: e.target.value as 'hold' | 'skip' } })}
                >
                  <option value="hold">Hold the page until hours open</option>
                  <option value="skip">Skip this rule, try the next</option>
                </select>
              </label>
            </div>
            {hours.windows.map((w, i) => (
              <RestrictionRow
                key={i}
                restriction={w}
                index={i}
                onChange={(next) => onChange({ ...rule, supportHours: { ...hours, windows: replaceAt(hours.windows, i, next) } })}
                onRemove={() => onChange({ ...rule, supportHours: { ...hours, windows: removeAt(hours.windows, i) } })}
              />
            ))}
            <div className="oc-actions">
              <Button small variant="outline" onClick={() => onChange({ ...rule, supportHours: { ...hours, windows: [...hours.windows, blankRestriction()] } })}>
                Add a window
              </Button>
              <Button small variant="ghost" onClick={() => onChange({ ...rule, supportHours: null })}>
                Remove support hours
              </Button>
            </div>
          </>
        )}
        {!hours && (
          <div>
            <Button small variant="outline" onClick={() => onChange({ ...rule, supportHours: blankHours(defaultZone) })}>
              Add support hours
            </Button>
          </div>
        )}
      </fieldset>

      {errors.length > 0 && (
        <ul className="oc-errors" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {notice && <Notice tone="danger">{notice}</Notice>}
      <Notice tone="warning">{RULE_SAVE_NOTE}</Notice>
    </div>
  );
}

/** The drawer's footer: Cancel and the one primary. Save is off until the rule is valid. */
export function RuleDrawerFooter({ rule, isCatchAll, saving, onSave, onCancel }: { rule: RoutingRuleInput; isCatchAll: boolean; saving?: boolean; onSave: () => void; onCancel: () => void }): React.ReactElement {
  return (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="primary" disabled={ruleErrors(rule, isCatchAll).length > 0} busy={saving} onClick={onSave}>
        {saving ? 'Saving…' : 'Save rule'}
      </Button>
    </>
  );
}

export interface RuleTesterProps {
  policies: readonly PolicyView[];
  result?: RoutingTestResult | null;
  onTest: (alert: RoutingTestAlert) => void;
  testing?: boolean;
  notice?: string;
}

/** Pick the fields of a sample alert and see which rule it would reach. Pages no one: the drawer that holds it says so. */
export function RuleTester({ policies, result, onTest, testing, notice }: RuleTesterProps): React.ReactElement {
  const [source, setSource] = useState<string>(ROUTING_SOURCES[0] ?? 'datadog');
  const [severity, setSeverity] = useState<RoutingSeverity | ''>('');
  const [category, setCategory] = useState('');
  const [entityId, setEntityId] = useState('');
  const [state, setState] = useState('');
  const [tagKey, setTagKey] = useState('');
  const [tagValue, setTagValue] = useState('');
  const run = (): void =>
    onTest({
      source,
      ...(severity ? { severity } : {}),
      ...(category ? { category } : {}),
      ...(entityId.trim() ? { entityId: entityId.trim() } : {}),
      ...(state.trim() ? { state: state.trim() } : {}),
      ...(tagKey.trim() ? { tags: { [tagKey.trim()]: tagValue.trim() } } : {}),
    });
  return (
    <div className="oc-rule-tester" data-testid="oc-rule-tester">
      <div className="oc-row">
        <label className="oc-field">
          <span className="oc-label">Source</span>
          <select className="oc-input" value={source} onChange={(e) => setSource(e.target.value)}>
            {ROUTING_SOURCES.map((s) => (
              <option key={s} value={s}>
                {sourceName(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="oc-field">
          <span className="oc-label">Severity</span>
          <select className="oc-input" value={severity} onChange={(e) => setSeverity(e.target.value as RoutingSeverity | '')}>
            <option value="">Any</option>
            {ROUTING_SEVERITIES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="oc-field">
          <span className="oc-label">Category</span>
          <select className="oc-input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Any</option>
            {ROUTING_CATEGORIES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="oc-row">
        <label className="oc-field oc-field--grow">
          <span className="oc-label">Resource</span>
          <input className="oc-input" value={entityId} onChange={(e) => setEntityId(e.target.value)} />
        </label>
        <label className="oc-field oc-field--grow">
          <span className="oc-label">Alert state</span>
          <input className="oc-input" value={state} onChange={(e) => setState(e.target.value)} />
        </label>
        <label className="oc-field oc-field--grow">
          <span className="oc-label">Tag name</span>
          <input className="oc-input" value={tagKey} onChange={(e) => setTagKey(e.target.value)} />
        </label>
        <label className="oc-field oc-field--grow">
          <span className="oc-label">Tag value</span>
          <input className="oc-input" value={tagValue} onChange={(e) => setTagValue(e.target.value)} />
        </label>
      </div>
      <div className="oc-actions">
        <Button small variant="primary" busy={testing} onClick={run}>
          {testing ? 'Testing…' : 'Run test'}
        </Button>
      </div>
      {notice && <Notice tone="danger">{notice}</Notice>}
      {result && (
        <p className="oc-test-result" role="status" data-testid="oc-test-result">
          {testResultSentence(result, policies)}
        </p>
      )}
    </div>
  );
}

export const TEST_DRAWER_DESCRIPTION = 'Describe a sample alert. Nothing is paged.';

export interface RoutingRulesPanelProps {
  rules: readonly RoutingRuleView[];
  policies: readonly PolicyView[];
  isAdmin: boolean;
  pagerDutySource: boolean;
  zones: readonly string[];
  defaultZone: string;
  editing: RoutingRuleInput | null;
  editingId: RuleEditingId | null;
  onEdit: (id: RuleEditingId) => void;
  onChangeDraft: (r: RoutingRuleInput) => void;
  onSave: () => void;
  onCancel: () => void;
  /** Deletes the rule. May return a promise: the dialog waits for it and shows a rejection. */
  onDelete: (id: string) => unknown;
  onToggle: (id: string, enabled: boolean) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  saving?: boolean;
  notice?: string;
  testResult?: RoutingTestResult | null;
  onTest: (alert: RoutingTestAlert) => void;
  testing?: boolean;
  testNotice?: string;
  /** Whether the "Test rules" drawer is open. Closed by default: the form is not on the page until asked for. */
  testOpen?: boolean;
  onTestOpenChange?: (open: boolean) => void;
  /** The auto-paging approval status row, shown above the list. */
  status?: React.ReactNode;
}

/** What the delete question says. Pure, so the consequence is pinned by a test. */
export function deleteRuleMessage(name: string): string {
  return `Delete ${name}? Its alerts go to the next matching rule.`;
}

/** The items of a rule row's menu: Move up, Move down (only where there is room to move), Delete last. A catch-all has none. */
export function ruleMenuItems(rule: Pick<RoutingRuleView, 'id' | 'name' | 'isCatchAll'>, index: number, count: number, handlers: { onMove: (id: string, dir: -1 | 1) => void; onDelete: () => void }): MenuItemSpec[] {
  if (rule.isCatchAll) return [];
  return [
    { id: 'up', label: 'Move up', disabled: index === 0, onSelect: () => handlers.onMove(rule.id, -1) },
    { id: 'down', label: 'Move down', disabled: index === count - 1, onSelect: () => handlers.onMove(rule.id, 1) },
    { id: 'delete', label: 'Delete', separatorBefore: true, onSelect: handlers.onDelete },
  ];
}

export function RoutingRulesPanel(props: RoutingRulesPanelProps): React.ReactElement {
  const { rules, policies, isAdmin, pagerDutySource, zones, defaultZone, editing, editingId, onEdit, onChangeDraft, onSave, onCancel, onDelete, onToggle, onMove, saving, notice, status } = props;
  const [deleting, setDeleting] = useState<RoutingRuleView | null>(null);
  const del = useConfirmedAction();
  const ordered = rules.filter((r) => !r.isCatchAll).sort((a, b) => a.position - b.position);
  const sectionRef = useRef<HTMLElement>(null);
  // Every rule but the catch-all has a menu button, drawn in this order.
  const refocusAfterDelete = useFocusAfterRemoval(
    sectionRef,
    ordered.map((r) => r.id),
    '.oc-policy .ds-menu-trigger',
    deleting !== null,
  );
  const askToDelete = (r: RoutingRuleView | null): void => {
    del.reset();
    setDeleting(r);
  };
  const catchAll = rules.find((r) => r.isCatchAll) ?? null;
  const editingIsCatchAll = editingId === 'new-catchall' || (editingId !== null && editingId !== 'new' && rules.some((r) => r.id === editingId && r.isCatchAll));
  const card = (r: RoutingRuleView, index: number): React.ReactElement => {
    const menu = isAdmin ? ruleMenuItems(r, index, ordered.length, { onMove, onDelete: () => askToDelete(r) }) : [];
    return (
      <li key={r.id} className="oc-policy" data-testid={r.isCatchAll ? 'oc-rule-catchall' : 'oc-rule'}>
        <div className="oc-policy-head">
          {!r.isCatchAll && <span className="oc-rank">{index + 1}</span>}
          <span className="oc-policy-name">{r.name}</span>
          {r.isCatchAll && <span className="oc-tag">catch-all</span>}
          {!isAdmin && !r.enabled && <span className="oc-tag">off</span>}
          {isAdmin && (
            <>
              <Toggle checked={r.enabled} onChange={(next) => onToggle(r.id, next)} label={`Rule ${r.name} enabled`} />
              <Button small variant="ghost" onClick={() => onEdit(r.id)}>
                Edit
              </Button>
              {menu.length > 0 ? <Menu label={`Actions for ${r.name}`} items={menu} /> : <span className="oc-menu-spacer" aria-hidden="true" />}
            </>
          )}
        </div>
        <ul className="oc-steps-summary">
          <li>{conditionSummary(r.conditions)}</li>
          <li>{actionSummary(r, policies)}</li>
          <li>Hours: {hoursSummary(r.supportHours)}</li>
        </ul>
      </li>
    );
  };
  const newButton = (
    <Button small variant="primary" onClick={() => onEdit('new')}>
      New rule
    </Button>
  );
  const hasRules = ordered.length > 0 || catchAll !== null;
  const action = isAdmin ? (
    <>
      {hasRules && (
        <Button small variant="outline" onClick={() => props.onTestOpenChange?.(true)}>
          Test rules
        </Button>
      )}
      {hasRules && newButton}
      {!catchAll && <Menu label="More rule actions" items={[{ id: 'catch-all', label: 'Add a catch-all', onSelect: () => onEdit('new-catchall') }]} />}
    </>
  ) : undefined;
  return (
    <section className="oc-section" aria-label="Routing rules" data-testid="oc-routing" ref={sectionRef}>
      {status}
      {editing === null && notice && <Notice tone="danger">{notice}</Notice>}
      <SectionHeader title="Rules" info={<InfoTip label="About routing rules">{RULES_INFO}</InfoTip>} action={action} />
      {!hasRules ? (
        <EmptyState compact title="No routing rules yet" hint="Alerts page no one automatically." action={isAdmin ? newButton : undefined} />
      ) : (
        <ul className="oc-policies">
          {ordered.map(card)}
          {catchAll && card(catchAll, ordered.length)}
        </ul>
      )}
      {isAdmin && (
        <>
          <Drawer
            open={editingId !== null && editing !== null}
            onOpenChange={(open) => {
              if (!open) onCancel();
            }}
            title={editingId === 'new' ? 'New rule' : editingId === 'new-catchall' ? 'New catch-all' : editingIsCatchAll ? 'Edit catch-all' : 'Edit rule'}
            size="lg"
            footer={editing ? <RuleDrawerFooter rule={editing} isCatchAll={editingIsCatchAll} saving={saving} onSave={onSave} onCancel={onCancel} /> : undefined}
          >
            {editing && (
              <RuleEditor
                rule={editing}
                isCatchAll={editingIsCatchAll}
                policies={policies}
                pagerDutySource={pagerDutySource}
                zones={zones}
                defaultZone={defaultZone}
                onChange={onChangeDraft}
                notice={notice}
              />
            )}
          </Drawer>
          <Drawer open={Boolean(props.testOpen)} onOpenChange={(open) => props.onTestOpenChange?.(open)} title="Test rules" description={TEST_DRAWER_DESCRIPTION} size="md">
            <RuleTester policies={policies} result={props.testResult} onTest={props.onTest} testing={props.testing} notice={props.testNotice} />
          </Drawer>
        </>
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete rule"
          message={deleteRuleMessage(deleting.name)}
          confirmLabel="Delete rule"
          busy={del.busy}
          error={del.error}
          onConfirm={() =>
            void del.run(() => onDelete(deleting.id), 'Could not delete the rule.').then((ok) => {
              if (!ok) return;
              refocusAfterDelete(deleting.id);
              setDeleting(null);
            })
          }
          onCancel={() => askToDelete(null)}
        />
      )}
    </section>
  );
}
