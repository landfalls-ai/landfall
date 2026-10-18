// SourcePanel — where on-call comes from, and whether automatic escalation is
// approved (specs/20261017-130858-native-oncall, User Stories 4 and 5; research
// finding 5). Admin only. Pure apart from the draft choice held in the form.
//
// specs/20261018-ui-overhaul (T059): the panel is taken apart. The source form is
// behind a chip at the right of the tab bar ("Source: PagerDuty"), which replaces
// the lead line that contradicted itself; each approval is a one-line status row
// at the top of the tab it governs (Escalation, Routing), with its one button. The
// auto-paging approval asks first, in a dialog that says what approving does, and stays
// open until the approval has been recorded (a failure shows in the dialog).
import React, { useState } from 'react';
import { Button, Field, Notice, Popover, StatusDot } from '@landfall/warroom-ui';
import type { AutoPageApprovalView, OnCallSourceKind, OnCallSourceView, PolicyView, StandingApprovalView } from '../../api/nativeOnCall';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { REAPPROVAL_NOTE, approvalSentence, providerDisplayName, sourceChipLabel } from './model';
import { AUTOPAGE_PARAGRAPHS, approvalLine } from './routingModel';
import { useConfirmedAction } from '../shared/useConfirmedAction';

export const INCOMPLETE_WARNING = 'Landfall is not ready as the source: create a schedule and a default policy, or no one is paged.';

// ---- the source form, in the chip's popover ---------------------------------

export interface SourceFormProps {
  source: OnCallSourceView;
  policies: readonly PolicyView[];
  onSave: (input: { source: OnCallSourceKind; defaultPolicyId: string | null }) => void;
  busy?: boolean;
  notice?: string;
}

export function SourceForm({ source, policies, onSave, busy, notice }: SourceFormProps): React.ReactElement {
  const [choice, setChoice] = useState<OnCallSourceKind>(source.source);
  const [policyId, setPolicyId] = useState<string>(source.defaultPolicyId ?? '');
  const changed = choice !== source.source || (policyId || null) !== source.defaultPolicyId;
  const landfallIncomplete = choice === 'landfall' && (!policyId || (choice === source.source && !source.complete));
  return (
    <div className="oc-source-form" data-testid="oc-source">
      <Field label="Source">
        <select className="ds-select" value={choice} onChange={(e) => setChoice(e.target.value as OnCallSourceKind)}>
          <option value="derived">{source.derivedProvider ? `Connected provider (${providerDisplayName(source.derivedProvider)})` : 'Connected provider'}</option>
          <option value="landfall">Landfall schedules</option>
        </select>
      </Field>
      <Field label="Default escalation policy">
        <select className="ds-select" value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
          <option value="">None</option>
          {policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      {landfallIncomplete && (
        <div data-testid="oc-incomplete">
          <Notice tone="warning">{INCOMPLETE_WARNING}</Notice>
        </div>
      )}
      {changed && <Notice tone="warning">{REAPPROVAL_NOTE}</Notice>}
      {notice && <Notice tone="danger">{notice}</Notice>}
      <div className="oc-actions">
        <Button small variant="primary" disabled={!changed} busy={busy} onClick={() => onSave({ source: choice, defaultPolicyId: policyId || null })}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}

export interface SourceChipProps {
  source: OnCallSourceView | undefined;
  /** Only an admin can change the source; everyone else sees where it comes from. */
  isAdmin: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The form the popover holds. */
  children?: React.ReactNode;
}

/** "Source: PagerDuty ▾" at the right of the tab bar. An admin's opens the source form; a member's is a plain label. */
export function SourceChip({ source, isAdmin, open, onOpenChange, children }: SourceChipProps): React.ReactElement {
  const label = sourceChipLabel(source);
  if (!isAdmin || !source) {
    return (
      <span className="oc-source-chip oc-source-chip--static" data-testid="oc-source-chip">
        {label}
      </span>
    );
  }
  return (
    <Popover
      label="On-call source"
      align="end"
      open={open}
      onOpenChange={onOpenChange}
      className="oc-source-pop"
      trigger={
        <button type="button" className="oc-source-chip" data-testid="oc-source-chip">
          {label}
          <span className="oc-source-caret" aria-hidden="true">
            {'▾'}
          </span>
        </button>
      }
    >
      {children}
    </Popover>
  );
}

// ---- approvals: a status row atop the tab they govern -----------------------

function StatusRow({ testId, on, line, children }: { testId: string; on: boolean; line: string; children?: React.ReactNode }): React.ReactElement {
  return (
    <div className="oc-status" data-testid={testId}>
      <StatusDot tone={on ? 'success' : 'warning'} />
      <span className="oc-status-line">{line}</span>
      {children && <span className="oc-status-actions">{children}</span>}
    </div>
  );
}

export interface EscalationApprovalRowProps {
  approval?: StandingApprovalView;
  onGrant: () => void;
  onRevoke: () => void;
  busy?: boolean;
  notice?: string;
}

/** Top of the Escalation tab: is automatic escalation approved for this setup. */
export function EscalationApprovalRow({ approval, onGrant, onRevoke, busy, notice }: EscalationApprovalRowProps): React.ReactElement {
  if (!approval) return <p className="oc-hint">Checking the approval…</p>;
  return (
    <div className="oc-status-wrap">
      <StatusRow testId="oc-approval" on={approval.valid} line={approvalSentence(approval)}>
        {approval.valid ? (
          <Button small variant="outline" disabled={busy} onClick={onRevoke}>
            Revoke approval
          </Button>
        ) : (
          <Button small variant="outline" busy={busy} onClick={onGrant}>
            Approve this setup
          </Button>
        )}
      </StatusRow>
      {notice && <Notice tone="danger">{notice}</Notice>}
    </div>
  );
}

export interface AutoPageApprovalRowProps {
  approval?: AutoPageApprovalView;
  /** Records the approval. May return a promise: the dialog waits for it and shows a rejection. */
  onGrant: () => unknown;
  onRevoke: () => void;
  busy?: boolean;
  notice?: string;
}

/** Top of the Routing tab: may rules page automatically. Approving asks first and says what it does. */
export function AutoPageApprovalRow({ approval, onGrant, onRevoke, busy, notice }: AutoPageApprovalRowProps): React.ReactElement {
  const [confirming, setConfirming] = useState(false);
  const grant = useConfirmedAction();
  const askToApprove = (ask: boolean): void => {
    grant.reset();
    setConfirming(ask);
  };
  if (!approval) return <p className="oc-hint">Checking the approval…</p>;
  return (
    <div className="oc-status-wrap">
      <StatusRow testId="oc-autopage-approval" on={approval.valid} line={approvalLine(approval)}>
        {!approval.valid && (
          <Button small variant="outline" disabled={busy} onClick={() => askToApprove(true)}>
            Approve auto-paging
          </Button>
        )}
        {approval.status === 'granted' && (
          <Button small variant="outline" disabled={busy} onClick={onRevoke}>
            Revoke auto-paging
          </Button>
        )}
      </StatusRow>
      {notice && <Notice tone="danger">{notice}</Notice>}
      {confirming && (
        <ConfirmDialog
          title="Approve auto-paging"
          message={AUTOPAGE_PARAGRAPHS}
          confirmLabel="Approve auto-paging"
          confirmVariant="primary"
          busy={busy || grant.busy}
          error={grant.error}
          onConfirm={() =>
            void grant.run(onGrant, 'Could not approve auto-paging.').then((ok) => {
              if (ok) setConfirming(false);
            })
          }
          onCancel={() => askToApprove(false)}
        />
      )}
    </div>
  );
}
