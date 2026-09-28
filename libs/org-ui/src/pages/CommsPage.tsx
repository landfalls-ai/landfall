// CommsPage — stakeholder comms (feature 009) as a full page: the agent's
// status-update draft, the approval-gated (simulated) send, and the outbound
// message ledger. Nothing leaves the system without a human approval.
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveCommsMessage,
  draftCommsMessage,
  getStatusUpdateDraft,
  listCommsMessages,
  sendCommsMessage,
} from '../api';
import { AgentMark, Badge, Button, Card, SectionLabel, Well, severityTone } from '@landfall/warroom-ui';
import { DocShell } from '../features/shared/DocShell';
import { useIncidentMeta } from '@landfall/warroom-ui';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { useOrgName } from '../hooks/useOrgName';

/**
 * 2026-09-28 (room copy and declare): the tab strip's note. It used to say
 * "Drafted by the Comms Agent · approval-gated"; the plain version says what
 * the gate means to the reader.
 */
export const COMMS_NOTE = 'Drafts from the timeline · nothing is sent until a person approves it';

export function CommsPage({
  slug,
  incident,
}: {
  slug: string;
  incident: string;
}): React.ReactElement {
  const meta = useIncidentMeta(slug, incident);
  const orgName = useOrgName(slug);
  // Feature 031: human-readable id, never the raw uuid. Feature 048: fall back
  // through the REAL org name — this passed `null` unconditionally, so a failed
  // or slow meta fetch rendered the literal placeholder "Incident" as if it
  // were the incident's name.
  const displayId = meta.displayId ?? formatIncidentDisplayId(orgName, meta.number);
  const queryClient = useQueryClient();
  const [result, setResult] = useState<string>('');

  const { data: draft } = useQuery({
    queryKey: ['comms-draft', slug, incident],
    queryFn: () => getStatusUpdateDraft(slug, incident),
    refetchInterval: 15000,
  });
  const { data: messages } = useQuery({
    queryKey: ['comms-messages', slug, incident],
    queryFn: () => listCommsMessages(slug, incident),
    refetchInterval: 5000,
  });

  const sendChain = useMutation({
    mutationFn: async () => {
      const d = await draftCommsMessage(slug, incident, '#incidents');
      await approveCommsMessage(slug, incident, d.messageId, d.version);
      return sendCommsMessage(slug, incident, d.messageId);
    },
    onSuccess: (s) => {
      setResult(
        s.status === 'sent'
          ? `✓ sent${s.simulated ? ' (simulated)' : ''}: ${s.output ?? ''}`
          : `${s.status}: ${s.reason ?? ''}`,
      );
    },
    onError: () => setResult('send failed'),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['comms-messages', slug, incident] }),
  });

  return (
    <DocShell
      slug={slug}
      incident={incident}
      tab="comms"
      note={
        <>
          <AgentMark /> {COMMS_NOTE}
        </>
      }
    >
      <div className="doc-badges">
        <Badge tone="accent">Stakeholder comms</Badge>
        {meta.severity && <Badge tone={severityTone(meta.severity)}>{meta.severity.toUpperCase()}</Badge>}
        <span className="doc-id">{displayId}</span>
      </div>
      <h1 className="doc-title">
        {meta.title ?? displayId}
      </h1>

      <Card className="doc-exec">
        <SectionLabel>Status update draft</SectionLabel>
        <Well style={{ margin: '8px 0' }}>
          <p className="doc-prose" style={{ margin: 0 }}>
            {draft?.text ?? 'Loading draft…'}
          </p>
        </Well>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            variant="primary"
            onClick={() => sendChain.mutate()}
            disabled={sendChain.isPending || !draft}
          >
            {sendChain.isPending ? 'Sending…' : 'Approve & send (simulated)'}
          </Button>
          {result && (
            <span
              style={{
                fontSize: 12,
                color: result.startsWith('✓') ? 'var(--gn)' : 'var(--am)',
              }}
            >
              {result}
            </span>
          )}
        </div>
        <div className="wr-approval-note">
          Nothing leaves the system without approval; sending is simulated (no real Slack/Teams). ✉
        </div>
      </Card>

      <div>
        <div className="doc-section-title">Outbound messages</div>
        {messages && messages.length > 0 ? (
          <div className="doc-rows">
            {messages.map((m) => (
              <div key={m.messageId} className="doc-row">
                <span style={{ flex: 1, minWidth: 220, color: 'var(--t2)' }}>{m.body}</span>
                <Badge
                  small
                  tone={m.sent ? 'success' : m.approvedByHuman ? 'accent' : 'neutral'}
                >
                  {m.sent ? `sent${m.simulated ? ' · simulated' : ''}` : m.status}
                </Badge>
                <span className="ds-mono ds-muted" style={{ fontSize: 11 }}>
                  {m.channel}
                </span>
                {m.approvedBy && <span className="ds-muted">approved by {m.approvedBy}</span>}
              </div>
            ))}
          </div>
        ) : (
          <p className="doc-prose">No outbound messages yet.</p>
        )}
      </div>

      <div className="doc-footer-note">
        Drafts are generated from the incident state; the send gate mirrors the remediation
        executor (feature 007). ✦
      </div>
    </DocShell>
  );
}
