// SourcePanel — where on-call comes from, and whether automatic escalation is
// approved (specs/20261017-130858-native-oncall, User Stories 4 and 5; research
// finding 5). Admin only. Pure apart from the draft choice held in the panel.
import React, { useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import type { AutoPageApprovalView, OnCallSourceKind, OnCallSourceView, PolicyView, StandingApprovalView } from '../../api/nativeOnCall';
import { REAPPROVAL_NOTE, approvalSentence, providerDisplayName, sourceSentence } from './model';
import { AUTOPAGE_COPY, approvalLine } from './routingModel';

export const INCOMPLETE_WARNING =
  'Landfall is not ready to be the source yet. Create a schedule and a default policy first, or no one will be paged.';

export interface SourcePanelProps {
  source: OnCallSourceView;
  policies: readonly PolicyView[];
  approval?: StandingApprovalView;
  onSave: (input: { source: OnCallSourceKind; defaultPolicyId: string | null }) => void;
  onGrant: () => void;
  onRevoke: () => void;
  /** Routing rules and automatic paging (specs/20261017-oncall-routing-autopage). */
  autoPageApproval?: AutoPageApprovalView;
  onGrantAutoPage?: () => void;
  onRevokeAutoPage?: () => void;
  busy?: boolean;
  notice?: string;
}

export function SourcePanel({ source, policies, approval, onSave, onGrant, onRevoke, autoPageApproval, onGrantAutoPage, onRevokeAutoPage, busy, notice }: SourcePanelProps): React.ReactElement {
  const [choice, setChoice] = useState<OnCallSourceKind>(source.source);
  const [policyId, setPolicyId] = useState<string>(source.defaultPolicyId ?? '');
  const changed = choice !== source.source || (policyId || null) !== source.defaultPolicyId;
  const landfallIncomplete = choice === 'landfall' && (!policyId || (choice === source.source && !source.complete));
  return (
    <section className="oc-section" aria-label="On-call source" data-testid="oc-source">
      <h3 className="oc-h3">Where on-call comes from</h3>
      <p className="oc-intro">{sourceSentence(source)}</p>
      <div className="oc-row">
        <label className="oc-field">
          <span className="oc-label">Source</span>
          <select className="oc-input" value={choice} onChange={(e) => setChoice(e.target.value as OnCallSourceKind)}>
            <option value="derived">{source.derivedProvider ? `Connected provider (${providerDisplayName(source.derivedProvider)})` : 'Connected provider'}</option>
            <option value="landfall">Landfall schedules</option>
          </select>
        </label>
        <label className="oc-field">
          <span className="oc-label">Default escalation policy</span>
          <select className="oc-input" value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
            <option value="">None</option>
            {policies.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <Button small variant="primary" disabled={!changed} busy={busy} onClick={() => onSave({ source: choice, defaultPolicyId: policyId || null })}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
      {landfallIncomplete && (
        <p className="oc-warn" role="alert" data-testid="oc-incomplete">
          {INCOMPLETE_WARNING}
        </p>
      )}
      {changed && <p className="oc-warn">{REAPPROVAL_NOTE}</p>}
      {notice && (
        <p className="oc-error" role="alert">
          {notice}
        </p>
      )}
      <div className="oc-approval oc-card" data-testid="oc-approval">
        <h4 className="oc-h4">Automatic escalation</h4>
        {approval ? (
          <>
            <p className={approval.valid ? 'oc-intro' : 'oc-warn'}>{approvalSentence(approval)}</p>
            <div className="oc-actions">
              <Button small variant="primary" disabled={approval.valid} busy={busy} onClick={onGrant}>
                Approve this setup
              </Button>
              <Button small variant="outline" disabled={busy || !approval.valid} onClick={onRevoke}>
                Revoke approval
              </Button>
            </div>
          </>
        ) : (
          <p className="oc-hint">Checking the approval…</p>
        )}
        {approval && !approval.valid && <p className="oc-hint">{REAPPROVAL_NOTE}</p>}
      </div>
      {onGrantAutoPage && onRevokeAutoPage && (
        <div className="oc-approval oc-card" data-testid="oc-autopage-approval">
          <h4 className="oc-h4">Automatic paging by routing rules</h4>
          {autoPageApproval ? (
            <>
              <p className={autoPageApproval.valid ? 'oc-intro' : autoPageApproval.needsReapproval ? 'oc-warn' : 'oc-intro'}>{approvalLine(autoPageApproval)}</p>
              <div className="oc-actions">
                <Button small variant="primary" disabled={autoPageApproval.valid} busy={busy} onClick={onGrantAutoPage}>
                  Approve auto-paging
                </Button>
                <Button small variant="outline" disabled={busy || autoPageApproval.status !== 'granted'} onClick={onRevokeAutoPage}>
                  Revoke auto-paging
                </Button>
              </div>
            </>
          ) : (
            <p className="oc-hint">Checking the approval…</p>
          )}
          <p className="oc-hint">{AUTOPAGE_COPY}</p>
        </div>
      )}
    </section>
  );
}
