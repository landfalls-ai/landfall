// PoliciesPanel — escalation policies (specs/20261017-130858-native-oncall, User
// Story 3). A policy is ordered steps; each step pages some schedules and people,
// then waits before the next. After the last step the whole policy can repeat.
// Admin only. Pure apart from the archive question: data and handlers in, markup out.
//
// specs/20261018-ui-overhaul (T059, FR-005, FR-019): the editor opens in a Drawer from
// "New policy" or a row's Edit, not as an always-open form; the intro paragraph is an
// InfoTip; a row's Archive is in its menu and asks first; an empty list is an
// EmptyState. The approval is the status row the caller passes in `status`.
//
// The archive question stays open until the archive has happened: `onArchive` may return a
// promise, the dialog is busy while it runs, and a failure is shown in the dialog rather than
// in a notice somewhere else. The default policy keeps its Archive item and says why it cannot be
// archived when chosen, rather than showing no menu and no reason. After an archive, focus moves
// to the next policy's menu button.
import React, { useRef, useState } from 'react';
import { Button, Drawer, EmptyState, InfoTip, Menu, Notice } from '@landfall/warroom-ui';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { SectionHeader } from '../shared/SectionHeader';
import { useFocusAfterRemoval } from '../settings/useFocusAfterRemoval';
import type { PolicyInput, PolicyStep, PolicyTarget, PolicyView, ScheduleSummary } from '../../api/nativeOnCall';
import type { OrgMember } from '../../api';
import type { ContactStatusItem } from '../../api/contact';
import { ContactBadge } from '../contact/ContactBadge';
import { REAPPROVAL_NOTE, blankStep, moveItem, policyErrors, removeAt, replaceAt } from './model';
import { useConfirmedAction } from '../shared/useConfirmedAction';

export function targetLabel(
  target: PolicyTarget,
  schedules: readonly ScheduleSummary[],
  members: readonly OrgMember[],
): string {
  if (target.kind === 'schedule') {
    const s = schedules.find((x) => x.id === target.id);
    return s ? `Schedule: ${s.name}` : 'Schedule that was removed';
  }
  const m = members.find((x) => x.userId === target.id);
  return m ? m.displayName : 'Former member';
}

export function stepSummary(
  step: PolicyStep,
  index: number,
  schedules: readonly ScheduleSummary[],
  members: readonly OrgMember[],
): string {
  const who = step.targets.map((t) => targetLabel(t, schedules, members).replace(/^Schedule: /, '')).join(', ') || 'nobody';
  return `Step ${index + 1}: page ${who}, then wait ${step.waitMinutes} minute${step.waitMinutes === 1 ? '' : 's'}`;
}

export function repeatSummary(repeat: number): string {
  if (repeat === 0) return 'Does not repeat.';
  return `Repeats ${repeat} more time${repeat === 1 ? '' : 's'} if nobody answers.`;
}

export interface PolicyEditorProps {
  policy: PolicyInput;
  schedules: readonly ScheduleSummary[];
  members: readonly OrgMember[];
  onChange: (p: PolicyInput) => void;
  /** A failure line from the last save. */
  notice?: string;
  /** Saving changes the default policy, so it ends the standing approval. */
  isDefault?: boolean;
  /** Admin only: who has not given contact details. */
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
}

function StepEditor({
  step,
  index,
  count,
  schedules,
  members,
  onChange,
  onMove,
  onRemove,
  contactStatus,
}: {
  step: PolicyStep;
  index: number;
  count: number;
  schedules: readonly ScheduleSummary[];
  members: readonly OrgMember[];
  onChange: (s: PolicyStep) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
}): React.ReactElement {
  const has = (t: PolicyTarget): boolean => step.targets.some((x) => x.kind === t.kind && x.id === t.id);
  return (
    <li className="oc-step" data-testid="oc-step">
      <div className="oc-layer-head">
        <span className="oc-rank">Step {index + 1}</span>
        <Button small variant="ghost" disabled={index === 0} onClick={() => onMove(-1)}>
          Move up
        </Button>
        <Button small variant="ghost" disabled={index === count - 1} onClick={() => onMove(1)}>
          Move down
        </Button>
        <Button small variant="ghost" disabled={count === 1} onClick={onRemove}>
          Remove step
        </Button>
      </div>
      <div className="oc-chips">
        {step.targets.length === 0 && <span className="oc-hint">Nobody chosen yet.</span>}
        {step.targets.map((t, i) => (
          <span key={`${t.kind}:${t.id}`} className="oc-chip">
            {targetLabel(t, schedules, members)}
            {contactStatus && t.kind === 'user' && <ContactBadge item={contactStatus.get(t.id)} />}
            <button type="button" className="oc-chip-x" aria-label={`Remove ${targetLabel(t, schedules, members)}`} onClick={() => onChange({ ...step, targets: removeAt(step.targets, i) })}>
              x
            </button>
          </span>
        ))}
      </div>
      <div className="oc-row">
        <label className="oc-field oc-field--grow">
          <span className="oc-label">Page</span>
          <select
            className="oc-input"
            aria-label={`Add a target to step ${index + 1}`}
            value=""
            onChange={(e) => {
              const [kind, ...rest] = e.target.value.split(':');
              if (!kind) return;
              const next: PolicyTarget = { kind: kind as PolicyTarget['kind'], id: rest.join(':') };
              if (!has(next)) onChange({ ...step, targets: [...step.targets, next] });
            }}
          >
            <option value="">Add a schedule or a person…</option>
            <optgroup label="Schedules">
              {schedules
                .filter((s) => !has({ kind: 'schedule', id: s.id }))
                .map((s) => (
                  <option key={s.id} value={`schedule:${s.id}`}>
                    {s.name}
                  </option>
                ))}
            </optgroup>
            <optgroup label="People">
              {members
                .filter((m) => !has({ kind: 'user', id: m.userId }))
                .map((m) => (
                  <option key={m.userId} value={`user:${m.userId}`}>
                    {m.displayName}
                  </option>
                ))}
            </optgroup>
          </select>
        </label>
        <label className="oc-field">
          <span className="oc-label">Wait before the next step (minutes)</span>
          <input
            className="oc-input oc-input--narrow"
            type="number"
            min={1}
            max={60}
            value={Number.isFinite(step.waitMinutes) ? step.waitMinutes : ''}
            onChange={(e) => onChange({ ...step, waitMinutes: e.target.value === '' ? Number.NaN : Number(e.target.value) })}
          />
        </label>
      </div>
    </li>
  );
}

export const POLICIES_INFO = 'Who is paged, in order, with waits.';

export function PolicyEditor(props: PolicyEditorProps): React.ReactElement {
  const { policy, schedules, members, onChange, notice, isDefault, contactStatus } = props;
  const errors = policyErrors(policy);
  return (
    <div className="oc-policy-editor" data-testid="oc-policy-editor">
      <label className="oc-field oc-field--grow">
        <span className="oc-label">Policy name</span>
        <input className="oc-input" value={policy.name} maxLength={100} onChange={(e) => onChange({ ...policy, name: e.target.value })} />
      </label>
      <ol className="oc-layers">
        {policy.steps.map((s, i) => (
          <StepEditor
            key={i}
            step={s}
            index={i}
            count={policy.steps.length}
            schedules={schedules}
            members={members}
            onChange={(next) => onChange({ ...policy, steps: replaceAt(policy.steps, i, next) })}
            onMove={(dir) => onChange({ ...policy, steps: moveItem(policy.steps, i, dir) })}
            onRemove={() => onChange({ ...policy, steps: removeAt(policy.steps, i) })}
            {...(contactStatus ? { contactStatus } : {})}
          />
        ))}
      </ol>
      <div className="oc-actions">
        <Button small variant="outline" onClick={() => onChange({ ...policy, steps: [...policy.steps, blankStep()] })}>
          Add a step
        </Button>
      </div>
      <label className="oc-field">
        <span className="oc-label">Repeat the whole policy (0 to 5 times)</span>
        <input
          className="oc-input oc-input--narrow"
          type="number"
          min={0}
          max={5}
          value={Number.isFinite(policy.repeat) ? policy.repeat : ''}
          onChange={(e) => onChange({ ...policy, repeat: e.target.value === '' ? Number.NaN : Number(e.target.value) })}
        />
      </label>
      {isDefault && <Notice tone="warning">{REAPPROVAL_NOTE}</Notice>}
      {errors.length > 0 && (
        <ul className="oc-errors" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {notice && <Notice tone="danger">{notice}</Notice>}
    </div>
  );
}

/** The drawer's footer: Cancel and the one primary. Save is off until the policy is valid. */
export function PolicyDrawerFooter({ policy, saving, onSave, onCancel }: { policy: PolicyInput; saving?: boolean; onSave: () => void; onCancel: () => void }): React.ReactElement {
  return (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="primary" disabled={policyErrors(policy).length > 0} busy={saving} onClick={onSave}>
        {saving ? 'Saving…' : 'Save policy'}
      </Button>
    </>
  );
}

export interface PoliciesPanelProps {
  policies: readonly PolicyView[];
  schedules: readonly ScheduleSummary[];
  members: readonly OrgMember[];
  defaultPolicyId: string | null;
  /** The policy being edited, `'new'` for a draft, or null. */
  editing: PolicyInput | null;
  editingId: string | 'new' | null;
  onEdit: (id: string | 'new') => void;
  onChangeDraft: (p: PolicyInput) => void;
  onSave: () => void;
  onCancel: () => void;
  /** Archives the policy. May return a promise: the dialog waits for it and shows a rejection. */
  onArchive: (id: string) => unknown;
  saving?: boolean;
  notice?: string;
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
  /** The approval status row, shown above the list. */
  status?: React.ReactNode;
}

/** What the archive question says. Pure, so the consequence is pinned by a test. */
export function archivePolicyMessage(name: string): string {
  return `Archive ${name}? It will no longer be used for paging.`;
}

/** What choosing Archive on the default policy says instead of asking. */
export function archiveDefaultPolicyMessage(name: string): string {
  return `${name} is the default policy, so it cannot be archived. Choose another default first.`;
}

export function PoliciesPanel(props: PoliciesPanelProps): React.ReactElement {
  const { policies, schedules, members, defaultPolicyId, editing, editingId, onEdit, onChangeDraft, onSave, onCancel, onArchive, saving, notice, contactStatus, status } = props;
  const [archiving, setArchiving] = useState<PolicyView | null>(null);
  // Set when Archive is chosen on the default policy: the reason it was not offered a question.
  const [defaultRefusal, setDefaultRefusal] = useState<string | null>(null);
  const archive = useConfirmedAction();
  const sectionRef = useRef<HTMLElement>(null);
  const refocusAfterArchive = useFocusAfterRemoval(
    sectionRef,
    policies.map((p) => p.id),
    '.oc-policy .ds-menu-trigger',
    archiving !== null,
  );
  const askToArchive = (p: PolicyView | null): void => {
    archive.reset();
    setDefaultRefusal(null);
    setArchiving(p);
  };
  const newButton = (
    <Button small variant="primary" onClick={() => onEdit('new')}>
      New policy
    </Button>
  );
  return (
    <section className="oc-section" aria-label="Escalation policies" data-testid="oc-policies" ref={sectionRef}>
      {status}
      {editing === null && notice && <Notice tone="danger">{notice}</Notice>}
      {defaultRefusal && (
        <Notice tone="warning">
          {defaultRefusal}{' '}
          <Button small variant="ghost" onClick={() => setDefaultRefusal(null)}>
            Dismiss
          </Button>
        </Notice>
      )}
      <SectionHeader title="Policies" info={<InfoTip label="About escalation policies">{POLICIES_INFO}</InfoTip>} action={policies.length > 0 ? newButton : undefined} />
      {policies.length === 0 ? (
        <EmptyState compact title="No escalation policies yet" hint="A policy says who is paged, in what order." action={newButton} />
      ) : (
        <ul className="oc-policies">
          {policies.map((p) => (
            <li key={p.id} className="oc-policy" data-testid="oc-policy">
              <div className="oc-policy-head">
                <span className="oc-policy-name">{p.name}</span>
                {p.id === defaultPolicyId && <span className="oc-tag">default</span>}
                <Button small variant="ghost" onClick={() => onEdit(p.id)}>
                  Edit
                </Button>
                <Menu
                  label={`Actions for ${p.name}`}
                  items={[
                    {
                      id: 'archive',
                      label: 'Archive',
                      onSelect: () => (p.id === defaultPolicyId ? setDefaultRefusal(archiveDefaultPolicyMessage(p.name)) : askToArchive(p)),
                    },
                  ]}
                />
              </div>
              <ul className="oc-steps-summary">
                {p.steps.map((s, i) => (
                  <li key={i}>{stepSummary(s, i, schedules, members)}</li>
                ))}
              </ul>
              <span className="oc-hint">{repeatSummary(p.repeat)}</span>
            </li>
          ))}
        </ul>
      )}
      <Drawer
        open={editingId !== null && editing !== null}
        onOpenChange={(open) => {
          if (!open) onCancel();
        }}
        title={editingId === 'new' ? 'New policy' : 'Edit policy'}
        size="lg"
        footer={editing ? <PolicyDrawerFooter policy={editing} saving={saving} onSave={onSave} onCancel={onCancel} /> : undefined}
      >
        {editing && (
          <PolicyEditor
            policy={editing}
            schedules={schedules}
            members={members}
            onChange={onChangeDraft}
            notice={notice}
            isDefault={editingId !== null && editingId !== 'new' && editingId === defaultPolicyId}
            {...(contactStatus ? { contactStatus } : {})}
          />
        )}
      </Drawer>
      {archiving && (
        <ConfirmDialog
          title="Archive policy"
          message={archivePolicyMessage(archiving.name)}
          confirmLabel="Archive policy"
          busy={archive.busy}
          error={archive.error}
          onConfirm={() =>
            void archive.run(() => onArchive(archiving.id), 'Could not archive the policy.').then((ok) => {
              if (!ok) return;
              refocusAfterArchive(archiving.id);
              setArchiving(null);
            })
          }
          onCancel={() => askToArchive(null)}
        />
      )}
    </section>
  );
}
