// WorkflowSettings — feature 20260818 (incident-lifecycle-workflows, User
// Story 5). One view per stage: a checklist of query steps (enable/disable,
// integration + operation pickers, optional trigger-source scope), the
// Landfall stage's postmortem-prompt toggle and always-on org-memory
// informational copy, and an honest "not available yet" note for action
// steps — no ticketing adapter exists today (FR-013), so this deliberately
// does not offer an add-action-step form that would promise something that
// doesn't work.
import React, { useEffect, useState } from 'react';
import { Button, Toggle } from '@landfall/warroom-ui';
import { SkeletonLines, ApiErrorNotice } from '../org/apiErrors';
import { useIntegrations } from '../integrations/useIntegrations';
import { useWorkflowConfig, useWorkflowOperations } from './useWorkflowConfig';
import type { LifecycleStage, QueryStepConfig, StageConfig, WorkflowConfig } from '../../api';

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
  return (
    <div className="doc-row" style={{ flexWrap: 'wrap', gap: 8 }}>
      <Toggle checked={step.enabled} onChange={(v) => onChange({ ...step, enabled: v })} label={`Enable ${step.integrationId} step`} />
      <select value={step.integrationId} onChange={(e) => onChange({ ...step, integrationId: e.target.value, operation: '' })}>
        <option value="">Select an integration…</option>
        {integrationIds.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
      <select value={step.operation} onChange={(e) => onChange({ ...step, operation: e.target.value })} disabled={!step.integrationId}>
        <option value="">{isLoading ? 'Loading operations…' : 'Select an operation…'}</option>
        {operations.map((op) => (
          <option key={op.operation} value={op.operation} title={op.description}>
            {op.operation}
          </option>
        ))}
      </select>
      {step.integrationId && !isLoading && operations.length === 0 && (
        <span className="ds-muted small">not agent-readable today</span>
      )}
      <input
        type="text"
        placeholder="Trigger source scope (optional, e.g. pagerduty)"
        value={step.triggerSourceScope ?? ''}
        onChange={(e) => onChange({ ...step, triggerSourceScope: e.target.value || undefined })}
        style={{ minWidth: 220 }}
      />
      <Button variant="ghost" small onClick={onRemove}>
        Remove
      </Button>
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

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2>{STAGE_LABEL[stage]}</h2>

      <h3 style={{ fontSize: 13, marginTop: 12 }}>Query steps</h3>
      <p className="muted small">Automatically queried when an incident reaches this stage.</p>
      {value.querySteps.length === 0 ? (
        <p className="muted small">No query steps configured.</p>
      ) : (
        value.querySteps.map((step, i) => (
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
        ))
      )}
      <Button
        variant="ghost"
        small
        onClick={() =>
          onChange({
            ...value,
            querySteps: [...value.querySteps, { id: newStepId(), integrationId: '', operation: '', enabled: true }],
          })
        }
      >
        + Add query step
      </Button>

      <h3 style={{ fontSize: 13, marginTop: 16 }}>Action steps</h3>
      <p className="muted small">
        Suggests an action (e.g. opening a ticket) for a human to apply outside Landfall — never runs anything.
        No ticketing integration is connected yet, so this isn't available to configure here.
      </p>

      {isLandfall && (
        <>
          <h3 style={{ fontSize: 13, marginTop: 16 }}>Closing steps</h3>
          <div className="doc-row">
            <Toggle
              checked={postmortemPrompt ?? true}
              onChange={(v) => onChange({ ...value, postmortemPrompt: v } as StageConfig)}
              label="Surface the postmortem draft"
            />
            <span>Surface the postmortem draft when this stage is reached</span>
          </div>
          <p className="muted small">
            Org memory updates automatically when this incident closes — nothing to configure here.
          </p>
        </>
      )}
    </div>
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

  return (
    <div>
      <h1>Workflows</h1>
      <p className="muted">
        Configure what happens automatically at each stage of an incident's lifecycle — which
        connected integrations get queried, optionally scoped to how the incident was triggered.
      </p>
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
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button variant="primary" disabled={saving} onClick={() => void save(draft)}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        {saveError instanceof Error && (
          <span className="ds-danger" role="alert">
            {saveError.message}
          </span>
        )}
      </div>
    </div>
  );
}
