// CommsPage: stakeholder comms (feature 009) as a full page: a status-update
// draft built from the incident's state, which a person reads, edits and
// approves, and the ledger of what was approved. Nothing leaves the system
// without a person's approval.
//
// 2026-09-28 (comms copy): the draft is editable and the approval covers
// exactly the text on screen; the button says what it does ("Approve and
// send") and, when no channel is connected, a line under it says the update is
// recorded in the room and not delivered. The result line names the room by
// its display id, never the raw incident id the dry-run adapter's output
// carries. The approval gate itself is unchanged: one click by a person
// drafts, approves and sends, through the same three calls as before.
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveCommsMessage,
  draftCommsMessage,
  getStatusUpdateDraft,
  listCommsMessages,
  sendCommsMessage,
  type CommsDelivery,
  type CommsSendResult,
  type OutboundMessage,
} from '../api';
import { Badge, Button, Card, SectionLabel, severityTone, type Tone } from '@landfall/warroom-ui';
import { DocShell } from '../features/shared/DocShell';
import { useIncidentMeta } from '@landfall/warroom-ui';
import { contactChoiceNote } from '../features/contact/model';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { useOrgName } from '../hooks/useOrgName';

/**
 * 2026-09-28 (room copy and declare, with comms copy): the tab strip's note.
 * It used to say "Drafted by the Comms Agent · approval-gated"; the plain
 * version says where the draft comes from (the room's current state: title,
 * severity, status and admitted findings) and what the gate means to the
 * reader. No agent mark: no agent writes this draft.
 */
export const COMMS_NOTE = "Drafted from the room's current state · nothing is sent until a person approves it";

/** The channel the tab drafts to when the server does not name one. */
export const DEFAULT_COMMS_CHANNEL = '#incidents';

/** The line under the button when nothing would deliver the update. */
export const NO_CHANNEL_NOTE = 'No channel connected, so this is recorded in the room and not delivered.';

/** What the line under the button says, or `null` while delivery is unknown. */
export function deliveryNote(delivery: CommsDelivery | undefined): string | null {
  if (!delivery) return null;
  return delivery.connected ? `Goes to ${delivery.channel} once you approve it.` : NO_CHANNEL_NOTE;
}

const REJECTION_TEXT: Record<string, string> = {
  'not-approved': 'it needs a person to approve it first.',
  'approver-not-human': 'only a person can approve it.',
  'version-mismatch': 'the text changed after it was approved. Approve it again.',
  'already-sent': 'it was already sent.',
  'no-adapter': 'no channel can take it.',
  'unknown-message': 'the draft could not be found. Try again.',
};

/**
 * The line beside the button after a send, naming the room by `room` (its
 * display id or title). Never the adapter's raw output: that is a technical
 * record for the ledger and carries the incident's internal id.
 */
export function sendResultLine(result: CommsSendResult, room: string, channel: string): { ok: boolean; text: string } {
  if (result.status === 'sent') {
    return result.simulated
      ? { ok: true, text: `Approved and recorded in ${room}. Not delivered, since no channel is connected.` }
      : { ok: true, text: `Approved and sent to ${channel} for ${room}.` };
  }
  if (result.status === 'rejected') {
    return { ok: false, text: `Not sent: ${REJECTION_TEXT[result.reason ?? ''] ?? 'the approval did not go through.'}` };
  }
  return { ok: false, text: `Not delivered: ${result.reason?.trim() || 'the channel reported an error.'}` };
}

/** One ledger row's status, in words. */
export function ledgerStatus(m: Pick<OutboundMessage, 'status' | 'sent' | 'simulated' | 'approvedByHuman'>): { label: string; tone: Tone } {
  if (m.status === 'failed') return { label: 'not delivered', tone: 'warning' };
  if (m.sent) return m.simulated ? { label: 'recorded, not delivered', tone: 'neutral' } : { label: 'sent', tone: 'success' };
  if (m.approvedByHuman) return { label: 'approved', tone: 'accent' };
  return { label: 'draft', tone: 'neutral' };
}

export interface CommsComposerProps {
  /** The text in the box: the person's edit, else the latest draft. */
  text: string;
  /** True until the first draft arrives. */
  loading: boolean;
  /** The person has changed the text from the latest draft. */
  edited: boolean;
  pending: boolean;
  delivery?: CommsDelivery;
  result?: { ok: boolean; text: string } | null;
  onChange: (text: string) => void;
  onReset: () => void;
  onApprove: () => void;
}

/** The draft box, the approve button, and what happens when it is pressed. */
export function CommsComposer({
  text,
  loading,
  edited,
  pending,
  delivery,
  result,
  onChange,
  onReset,
  onApprove,
}: CommsComposerProps): React.ReactElement {
  const note = deliveryNote(delivery);
  return (
    <Card className="doc-exec">
      <SectionLabel>Status update draft</SectionLabel>
      <p className="doc-send-note" style={{ marginTop: 4 }}>
        Built from the incident&apos;s title, severity, status and the findings the room has admitted. Edit it before you
        approve it.
      </p>
      <textarea
        className="ds-textarea comms-draft-input"
        aria-label="Status update text"
        rows={6}
        value={loading ? '' : text}
        placeholder={loading ? 'Loading draft…' : 'Write the update'}
        disabled={loading || pending}
        onChange={(e) => onChange(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button variant="primary" onClick={onApprove} disabled={loading || !text.trim()} busy={pending}>
          {pending ? 'Sending…' : 'Approve and send'}
        </Button>
        {edited && !pending && (
          <Button variant="ghost" small onClick={onReset}>
            Use the latest draft
          </Button>
        )}
        {result && (
          <span
            role="status"
            data-testid="comms-result"
            style={{ fontSize: 12, color: result.ok ? 'var(--gn)' : 'var(--am)' }}
          >
            {result.text}
          </span>
        )}
      </div>
      {note && (
        <div className="doc-send-note" data-testid="comms-delivery-note">
          {note}
        </div>
      )}
    </Card>
  );
}

/** The outbound ledger: every update drafted in this room and what became of it. */
export function CommsLedger({ messages }: { messages: OutboundMessage[] | undefined }): React.ReactElement {
  return (
    <div>
      <div className="doc-section-title">Outbound messages</div>
      {messages && messages.length > 0 ? (
        <div className="doc-rows">
          {messages.map((m) => {
            const status = ledgerStatus(m);
            return (
              <div key={m.messageId} className="doc-row">
                <span style={{ flex: 1, minWidth: 220, color: 'var(--t2)', whiteSpace: 'pre-line' }}>{m.body}</span>
                <Badge small tone={status.tone}>
                  {status.label}
                </Badge>
                <span className="ds-mono ds-muted" style={{ fontSize: 11 }}>
                  {m.channel}
                </span>
                {m.approvedByName && <span className="ds-muted">approved by {m.approvedByName}</span>}
                {contactChoiceNote(m.contactChoice) && (
                  <span className="ds-muted" data-testid="contact-choice-note" style={{ flexBasis: '100%' }}>
                    {contactChoiceNote(m.contactChoice)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="doc-prose">No outbound messages yet.</p>
      )}
    </div>
  );
}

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
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  // The person's edit, or null while the box follows the latest draft. Kept
  // apart from the draft so the 15-second refresh never overwrites typing.
  const [edited, setEdited] = useState<string | null>(null);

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

  const channel = draft?.delivery?.channel ?? DEFAULT_COMMS_CHANNEL;
  const text = edited ?? draft?.text ?? '';

  const sendChain = useMutation({
    // The approval is bound to exactly the text on screen: it is drafted as
    // written, then approved and sent by this one click (the gate is the same
    // draft → approve → send the server has always enforced).
    mutationFn: async (body: string) => {
      const d = await draftCommsMessage(slug, incident, channel, body);
      await approveCommsMessage(slug, incident, d.messageId, d.version);
      return sendCommsMessage(slug, incident, d.messageId);
    },
    onSuccess: (s) => {
      const line = sendResultLine(s, displayId || meta.title || 'this room', channel);
      setResult(line);
      if (s.status === 'sent') setEdited(null);
    },
    onError: () => setResult({ ok: false, text: 'Not sent: the request failed. Try again.' }),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['comms-messages', slug, incident] }),
  });

  return (
    <DocShell
      slug={slug}
      incident={incident}
      tab="comms"
      note={COMMS_NOTE}
    >
      <div className="doc-badges">
        <Badge tone="accent">Stakeholder comms</Badge>
        {meta.severity && <Badge tone={severityTone(meta.severity)}>{meta.severity.toUpperCase()}</Badge>}
        <span className="doc-id">{displayId}</span>
      </div>
      <h1 className="doc-title">
        {meta.title ?? displayId}
      </h1>

      <CommsComposer
        text={text}
        loading={!draft}
        edited={edited !== null && edited !== draft?.text}
        pending={sendChain.isPending}
        delivery={draft?.delivery}
        result={result}
        onChange={(t) => {
          setEdited(t);
          setResult(null);
        }}
        onReset={() => setEdited(null)}
        onApprove={() => sendChain.mutate(text)}
      />

      <CommsLedger messages={messages} />

      <div className="doc-footer-note">
        The draft follows the room as it changes until you edit it. Nothing is posted anywhere until a person approves
        it.
      </div>
    </DocShell>
  );
}
