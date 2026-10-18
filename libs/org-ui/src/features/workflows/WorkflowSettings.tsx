// WorkflowSettings — feature 20260818 (incident-lifecycle-workflows, User
// Story 5). One view per stage: a checklist of query steps (enable/disable,
// integration + operation pickers, optional trigger-source scope), the
// Landfall stage's postmortem-prompt toggle, and an honest "not available
// yet" note for action steps — no ticketing adapter exists today (FR-013),
// so this deliberately does not offer an add-action-step form that would
// promise something that doesn't work.
//
// specs/20261018-ui-overhaul (T065, FR-009, FR-019): the page has one `h2` (the shell owns the
// `h1`), each lifecycle stage is a collapsed section that shows its step count, a sentence that
// used to repeat in every card is said once (or lives in an InfoTip), the trigger-source scope
// sits under "Advanced" on each step, and there is one sticky Save that appears only when the
// draft differs from what is stored.
import React, { useEffect, useId, useState } from 'react';
import { Button, InfoTip, Notice, Toggle } from '@landfall/warroom-ui';
import { SkeletonLines, ApiErrorNotice, humanizeApiError } from '../org/apiErrors';
import { useIntegrations } from '../integrations/useIntegrations';
import { SaveBar } from '../shared/SaveBar';
import { SectionHeader } from '../shared/SectionHeader';
import { useWorkflowConfig, useWorkflowOperations } from './useWorkflowConfig';
import type { LifecycleStage, OperationDescriptor, QueryStepConfig, StageConfig, WorkflowConfig } from '../../api';
import '../shared/settings-sections.css';
import './workflow-settings.css';

const STAGES: LifecycleStage[] = ['triggered', 'converging', 'mitigating', 'landfall'];
const STAGE_LABEL: Record<LifecycleStage, string> = {
  triggered: 'Triggered',
  converging: 'Converge',
  mitigating: 'Mitigate',
  landfall: 'Landfall',
};

function emptyStage(): StageConfig {
  return { querySteps: [], actionSteps: [] };
}

function newStepId(): string {
  return `step-${Math.random().toString(36).slice(2, 10)}`;
}

/** "No steps", "1 step", "3 steps". */
export function stepCountLabel(count: number): string {
  if (count === 0) return 'No steps';
  return count === 1 ? '1 step' : `${count} steps`;
}

/** Whether the draft differs from what the server holds. */
export function isWorkflowDirty(draft: WorkflowConfig, stored: WorkflowConfig): boolean {
  return JSON.stringify(draft) !== JSON.stringify(stored);
}

/**
 * What the selected operation does, in the words the integration gave it. It was only the hover text of
 * an `<option>`, which a touch screen or a keyboard never shows, so the row says it as a line of text.
 */
export function operationHint(operations: OperationDescriptor[], operation: string): string | undefined {
  if (!operation) return undefined;
  const text = operations.find((op) => op.operation === operation)?.description?.trim();
  return text || undefined;
}

function QueryStepRow({
  slug,
  step,
  integrationIds,
  onChange,
  onRemove,
}: {
  slug: string;
  step: QueryStepConfig;
  integrationIds: string[];
  onChange: (next: QueryStepConfig) => void;
  onRemove: () => void;
}): React.ReactElement {
  const { operations, isLoading } = useWorkflowOperations(slug, step.integrationId || null);
  // A scope that is already set stays visible; an empty one hides behind "Advanced".
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(step.triggerSourceScope));
  const hint = operationHint(operations, step.operation);
  const hintId = `${useId()}-operation-hint`;
  return (
    <div className="ss-step" data-testid="workflow-step">
      <Toggle checked={step.enabled} onChange={(v) => onChange({ ...step, enabled: v })} label={`Enable ${step.integrationId || 'new'} step`} />
      <select
        className="ds-input ss-select"
        aria-label="Integration"
        value={step.integrationId}
        onChange={(e) => onChange({ ...step, integrationId: e.target.value, operation: '' })}
      >
        <option value="">Select an integration…</option>
        {integrationIds.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
      <select
        className="ds-input ss-select"
        aria-label="Operation"
        aria-describedby={hint ? hintId : undefined}
        value={step.operation}
        onChange={(e) => onChange({ ...step, operation: e.target.value })}
        disabled={!step.integrationId}
      >
        <option value="">{isLoading ? 'Loading operations…' : 'Select an operation…'}</option>
        {operations.map((op) => (
          <option key={op.operation} value={op.operation}>
            {op.operation}
          </option>
        ))}
      </select>
      <Button variant="ghost" small onClick={onRemove}>
        Remove
      </Button>
      {step.integrationId && !isLoading && operations.length === 0 && <span className="ss-state">Not agent-readable today</span>}
      {hint && (
        <p className="ss-step-hint" id={hintId} data-testid="workflow-operation-hint">
          {hint}
        </p>
      )}
      <details
        className="ss-disclosure ss-step-scope"
        open={advancedOpen}
        onToggle={(e) => setAdvancedOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary>Advanced</summary>
        <div className="ss-disclosure-body">
          <input
            type="text"
            className="ds-input"
            aria-label="Trigger source scope"
            placeholder="Only for incidents from this source, e.g. pagerduty"
            value={step.triggerSourceScope ?? ''}
            onChange={(e) => onChange({ ...step, triggerSourceScope: e.target.value || undefined })}
          />
        </div>
      </details>
    </div>
  );
}

function StageSection({
  slug,
  stage,
  value,
  integrationIds,
  onChange,
}: {
  slug: string;
  stage: LifecycleStage;
  value: StageConfig;
  integrationIds: string[];
  onChange: (next: StageConfig) => void;
}): React.ReactElement {
  const isLandfall = stage === 'landfall';
  const postmortemPrompt = isLandfall ? ((value as { postmortemPrompt?: boolean }).postmortemPrompt ?? true) : undefined;
  const [open, setOpen] = useState(false);
  const bodyId = `workflow-stage-${stage}-body`;
  const hasBody = value.querySteps.length > 0 || isLandfall;
  const shown = open && hasBody;

  return (
    <section className="ss-stage" data-testid={`workflow-stage-${stage}`}>
      <div className="ss-stage-head">
        <button type="button" className="ss-stage-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
          <span className={`ss-chevron${open ? ' ss-chevron--open' : ''}`} aria-hidden="true" />
          <span className="ss-stage-name">{STAGE_LABEL[stage]}</span>
          <span className="ss-stage-count">{stepCountLabel(value.querySteps.length)}</span>
        </button>
        <Button
          variant="ghost"
          small
          onClick={() => {
            setOpen(true);
            onChange({
              ...value,
              querySteps: [...value.querySteps, { id: newStepId(), integrationId: '', operation: '', enabled: true }],
            });
          }}
        >
          Add step
        </Button>
      </div>
      {/* Always in the DOM, so the toggle's aria-controls names something that exists; its steps mount only when open. */}
      <div className="ss-stage-body" id={bodyId} hidden={!shown}>
        {shown && (
          <>
            {value.querySteps.map((step, i) => (
              <QueryStepRow
                key={step.id}
                slug={slug}
                step={step}
                integrationIds={integrationIds}
                onChange={(next) => {
                  const querySteps = [...value.querySteps];
                  querySteps[i] = next;
                  onChange({ ...value, querySteps });
                }}
                onRemove={() => onChange({ ...value, querySteps: value.querySteps.filter((_, j) => j !== i) })}
              />
            ))}
            {isLandfall && (
              <div className="ss-closing">
                <Toggle
                  checked={postmortemPrompt ?? true}
                  onChange={(v) => onChange({ ...value, postmortemPrompt: v } as StageConfig)}
                  label="Surface the postmortem draft"
                />
                <span>Surface the postmortem draft when this stage is reached</span>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function WorkflowSettings({ slug }: { slug: string }): React.ReactElement {
  const { config, isLoading, error, save, saving, saveError } = useWorkflowConfig(slug);
  const { providers } = useIntegrations(slug);
  const [draft, setDraft] = useState<WorkflowConfig>(config);

  useEffect(() => setDraft(config), [config]);

  if (isLoading) return <SkeletonLines count={4} />;
  if (error) return <ApiErrorNotice error={error} fallback="Could not load workflow configuration." what="workflow configuration" />;

  const integrationIds = providers.map((p) => p.id);
  const dirty = isWorkflowDirty(draft, config);

  return (
    <div className="ss-stack" data-testid="workflow-settings">
      <div className="card ss-card">
        <SectionHeader
          title="Workflows"
          info={
            <InfoTip label="About workflows">
              What happens automatically at each stage of an incident. Each step queries a connected source when the incident reaches that stage.
            </InfoTip>
          }
        />
        {STAGES.map((stage) => (
          <StageSection
            key={stage}
            slug={slug}
            stage={stage}
            value={draft.stages[stage] ?? emptyStage()}
            integrationIds={integrationIds}
            onChange={(next) => setDraft({ ...draft, stages: { ...draft.stages, [stage]: next } })}
          />
        ))}
        <p className="ss-footline">
          No ticketing integration is connected yet.
          <InfoTip label="About action steps">Actions are suggestions. A person applies them.</InfoTip>
        </p>
        {saveError != null && (
          <div className="ss-notices">
            <Notice tone="danger">{humanizeApiError(saveError, 'Could not save the workflows.')}</Notice>
          </div>
        )}
      </div>
      <SaveBar
        dirty={dirty}
        saving={saving}
        message={saveError != null ? 'Not saved. Your changes are still here.' : undefined}
        onSave={() => void save(draft).catch(() => undefined)}
        onDiscard={() => setDraft(config)}
      />
    </div>
  );
}
