// RoutingRulesPanel — which alerts page which policy (specs/20261017-oncall-routing-autopage,
// plan finding 18). An ordered list, first match wins, with a catch-all pinned last,
// an editor, and a "Test rules" dry run. Admins edit; members see it read-only.
// Pure apart from the tester's sample alert: data and handlers in, markup out.
import React, { useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import type {
  PolicyView,
  RoutingRuleInput,
  RoutingRuleView,
  RoutingTestAlert,
  RoutingTestResult,
  RoutingSeverity,
} from '../../api/nativeOnCall';
import { RestrictionRow } from './LayersEditor';
import { blankRestriction, removeAt, replaceAt } from './model';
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
  onSave: () => void;
  onCancel: () => void;
  saving?: boolean;
  notice?: string;
}

export function RuleEditor(props: RuleEditorProps): React.ReactElement {
  const { rule, isCatchAll, policies, pagerDutySource, zones, defaultZone, onChange, onSave, onCancel, saving, notice } = props;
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
          <label className="oc-field oc-field--grow">
            <span className="oc-label">PagerDuty escalation policy id</span>
            <input
              className="oc-input"
              value={rule.action.policy.id}
              onChange={(e) => onChange({ ...rule, action: { ...rule.action, policy: { provider: 'pagerduty', id: e.target.value } } })}
            />
          </label>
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
      {provider === 'pagerduty' && (
        <p className="oc-hint">Landfall pages by Slack or email and never writes anything to PagerDuty. The id only names which policy's people to page.</p>
      )}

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
      {notice && (
        <p className="oc-error" role="alert">
          {notice}
        </p>
      )}
      <p className="oc-warn">Changing a rule ends the auto-paging approval until an admin approves the new rules.</p>
      <div className="oc-actions">
        <Button small variant="primary" disabled={errors.length > 0} busy={saving} onClick={onSave}>
          {saving ? 'Saving…' : 'Save rule'}
        </Button>
        <Button small variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export interface RuleTesterProps {
  policies: readonly PolicyView[];
  result?: RoutingTestResult | null;
  onTest: (alert: RoutingTestAlert) => void;
  testing?: boolean;
  notice?: string;
}

/** Pick the fields of a sample alert and see which rule it would reach. Pages no one. */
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
    <div className="oc-approval oc-card" data-testid="oc-rule-tester">
      <h4 className="oc-h4">Test rules</h4>
      <p className="oc-hint">Describe a sample alert to see which rule it would reach. Nothing is paged.</p>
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
        <Button small variant="outline" busy={testing} onClick={run}>
          {testing ? 'Testing…' : 'Test rules'}
        </Button>
      </div>
      {notice && (
        <p className="oc-error" role="alert">
          {notice}
        </p>
      )}
      {result && (
        <p className="oc-test-result" role="status" data-testid="oc-test-result">
          {testResultSentence(result, policies)}
        </p>
      )}
    </div>
  );
}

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
  onDelete: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  saving?: boolean;
  notice?: string;
  testResult?: RoutingTestResult | null;
  onTest: (alert: RoutingTestAlert) => void;
  testing?: boolean;
  testNotice?: string;
}

export function RoutingRulesPanel(props: RoutingRulesPanelProps): React.ReactElement {
  const { rules, policies, isAdmin, pagerDutySource, zones, defaultZone, editing, editingId, onEdit, onChangeDraft, onSave, onCancel, onDelete, onToggle, onMove, saving, notice } = props;
  const ordered = rules.filter((r) => !r.isCatchAll).sort((a, b) => a.position - b.position);
  const catchAll = rules.find((r) => r.isCatchAll) ?? null;
  const editor = (isCatchAll: boolean): React.ReactElement | null =>
    editing ? (
      <RuleEditor
        rule={editing}
        isCatchAll={isCatchAll}
        policies={policies}
        pagerDutySource={pagerDutySource}
        zones={zones}
        defaultZone={defaultZone}
        onChange={onChangeDraft}
        onSave={onSave}
        onCancel={onCancel}
        saving={saving}
        notice={notice}
      />
    ) : null;
  const card = (r: RoutingRuleView, index: number): React.ReactElement => (
    <li key={r.id} className="oc-policy" data-testid={r.isCatchAll ? 'oc-rule-catchall' : 'oc-rule'}>
      <div className="oc-policy-head">
        {!r.isCatchAll && <span className="oc-rank">{index + 1}</span>}
        <span className="oc-policy-name">{r.name}</span>
        {r.isCatchAll && <span className="oc-tag">catch-all</span>}
        {!r.enabled && <span className="oc-tag">off</span>}
        {isAdmin && editingId !== r.id && (
          <>
            {!r.isCatchAll && (
              <>
                <Button small variant="outline" aria-label={`Move ${r.name} up`} disabled={index === 0} onClick={() => onMove(r.id, -1)}>
                  Up
                </Button>
                <Button small variant="outline" aria-label={`Move ${r.name} down`} disabled={index === ordered.length - 1} onClick={() => onMove(r.id, 1)}>
                  Down
                </Button>
              </>
            )}
            <label className="oc-day">
              <input type="checkbox" checked={r.enabled} aria-label={`Rule ${r.name} enabled`} onChange={() => onToggle(r.id, !r.enabled)} />
              On
            </label>
            <Button small variant="ghost" onClick={() => onEdit(r.id)}>
              Edit
            </Button>
            {!r.isCatchAll && (
              <Button small variant="ghost" onClick={() => onDelete(r.id)}>
                Delete
              </Button>
            )}
          </>
        )}
      </div>
      {editingId === r.id && editing ? (
        editor(r.isCatchAll)
      ) : (
        <ul className="oc-steps-summary">
          <li>{conditionSummary(r.conditions)}</li>
          <li>{actionSummary(r, policies)}</li>
          <li>Hours: {hoursSummary(r.supportHours)}</li>
        </ul>
      )}
    </li>
  );
  return (
    <section className="oc-section" aria-label="Routing rules" data-testid="oc-routing">
      <h3 className="oc-h3">Routing rules</h3>
      <p className="oc-intro">
        Rules decide which policy an alert pages. The first rule that matches wins, so order matters. The catch-all at the end handles everything else. Rules page automatically only after an admin approves them.
      </p>
      {ordered.length === 0 && !catchAll && editingId == null && <p className="oc-hint">No rules yet. Alerts page no one automatically.</p>}
      <ul className="oc-policies">
        {ordered.map(card)}
        {catchAll && card(catchAll, ordered.length)}
      </ul>
      {editingId === 'new' || editingId === 'new-catchall' ? (
        editor(editingId === 'new-catchall')
      ) : (
        isAdmin && (
          <div className="oc-actions">
            <Button small variant="outline" onClick={() => onEdit('new')}>
              New rule
            </Button>
            {!catchAll && (
              <Button small variant="outline" onClick={() => onEdit('new-catchall')}>
                Add a catch-all
              </Button>
            )}
          </div>
        )
      )}
      {isAdmin && <RuleTester policies={policies} result={props.testResult} onTest={props.onTest} testing={props.testing} notice={props.testNotice} />}
    </section>
  );
}
