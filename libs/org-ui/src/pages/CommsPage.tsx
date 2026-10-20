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
//
// specs/20261018-ui-overhaul (T043, FR-018): the Status tab merged into this one.
// The tab has two views, Draft and Sent. The draft card carries a "Not sent" chip
// that becomes "Sent" once its text was delivered or recorded, which is how the
// approval gate stays explicit now that the helper sentence under the tab strip
// is gone. The Sent view holds what the Status tab's "Updates" list held (the
// updates a person approved), then anything that was not sent (failed,
// approved but unsent). The duplicate incident-title heading and the centred
// footer paragraph are gone; "No channel connected, so this is recorded in the
// room and not delivered." stays visible.
import React, { useEffect, useState } from 'react';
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
import { Badge, Button, Card, Chip, InfoTip, READ_ONLY_HINT, SectionLabel, Tabs, type Tone } from '@landfall/warroom-ui';
import { DocShell } from '../features/shared/DocShell';
import { useIncidentMeta } from '@landfall/warroom-ui';
import { contactChoiceNote } from '../features/contact/model';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { commsKindLabel } from '../lib/plainLabels';
import { orgHost } from '../host';
import { useMyRole } from '../hooks/useMyRole';
import { useOrgName } from '../hooks/useOrgName';

/** The two views of the Comms tab. `'sent'` is where an old Status link lands. */
export type CommsView = 'draft' | 'sent';

/** "1 update approved" / "3 updates approved". */
export function updatesApprovedLabel(n: number): string {
  return `${n} ${n === 1 ? 'update' : 'updates'} approved`;
}

/**
 * Whether the text on screen has gone out. The gate is explicit: a draft is "Not sent" until a
 * message with exactly this text went through the send step, delivered or (with no channel
 * connected) recorded in the room. The text is the key because an approval is bound to exactly
 * the text approved (version-mismatch otherwise): an edited or regenerated draft is a new
 * message and starts again as "Not sent".
 */
export function draftSentState(
  text: string,
  messages: ReadonlyArray<Pick<OutboundMessage, 'body' | 'status' | 'simulated'>> | undefined,
): { sent: boolean; simulated: boolean } {
  const body = text.trim();
  if (!body) return { sent: false, simulated: false };
  const match = (messages ?? []).find((m) => m.status === 'sent' && m.body.trim() === body);
  return match ? { sent: true, simulated: Boolean(match.simulated) } : { sent: false, simulated: false };
}

/**
 * The Updates list: every approved update, newest first. An update is several
 * lines (headline, status, cause, next update), so its body keeps its line
 * breaks, as it does in the draft's ledger; a collapsed span read every update
 * as one run-on line. (Moved here from the retired Status page, T043.)
 */
export function StatusUpdates({
  sent,
}: {
  sent: ReadonlyArray<Pick<OutboundMessage, 'messageId' | 'kind' | 'body' | 'approvedByName' | 'simulated'>>;
}): React.ReactElement {
  return (
    <div>
      <div className="doc-section-title">Updates</div>
      {sent.length > 0 ? (
        <div className="doc-rows">
          {[...sent].reverse().map((m) => (
            <div key={m.messageId} className="doc-row">
              <span className="doc-row-time">{commsKindLabel(m.kind)}</span>
              <span style={{ flex: 1, minWidth: 220 }}>
                <span className="doc-prose" data-testid="status-update-body" style={{ display: 'block', whiteSpace: 'pre-line' }}>
                  {m.body}
                </span>
                <span className="sp-update-attr" style={{ display: 'block' }}>
                  {m.approvedByName ? `Approved by ${m.approvedByName}` : 'Approved'}
                  {m.simulated ? ' · recorded in the room, not delivered' : ''}
                </span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="doc-prose">No updates yet. An update shows here once a person approves it in the Draft view.</p>
      )}
    </div>
  );
}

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
  /** Whether this exact text has gone out (see `draftSentState`). Absent: not sent. */
  sentState?: { sent: boolean; simulated: boolean };
  onChange: (text: string) => void;
  onReset: () => void;
  onApprove: () => void;
  /**
   * A viewer (landfalls-ai/landfall#2408): the draft reads, and the button that drafts, approves and sends
   * it is disabled with the reason. The server refuses all three calls for them. The delivery line is
   * replaced by the reason, since "once you approve it" would offer what they cannot do.
   */
  readOnly?: boolean;
}

/** The draft box, the approve button, and what happens when it is pressed. */
export function CommsComposer({
  text,
  loading,
  edited,
  pending,
  delivery,
  result,
  sentState,
  onChange,
  onReset,
  onApprove,
  readOnly = false,
}: CommsComposerProps): React.ReactElement {
  const note = readOnly ? READ_ONLY_HINT : deliveryNote(delivery);
  const sent = sentState?.sent === true;
  return (
    <Card className="doc-exec">
      <div className="comms-draft-head">
        <SectionLabel>Status update draft</SectionLabel>
        <InfoTip label="About the status update draft" side="bottom">
          Built from the room&apos;s admitted findings. Edit before approving.
        </InfoTip>
        {/* The approval gate as a state (FR-018): nothing is "Sent" until a person approved this text and it went through the send step. */}
        <Chip tone={sent ? 'success' : 'neutral'} title={sent ? (sentState?.simulated ? 'Approved and recorded in the room, not delivered' : 'Approved and delivered') : 'A person has not approved this text yet'}>
          <span data-testid="comms-sent-chip" data-sent={sent ? 'true' : 'false'}>
            {sent ? 'Sent' : 'Not sent'}
          </span>
        </Chip>
      </div>
      <textarea
        className="ds-textarea comms-draft-input"
        aria-label="Status update text"
        rows={6}
        value={loading ? '' : text}
        placeholder={loading ? 'Loading draft…' : 'Write the update'}
        disabled={loading || pending}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button
          variant="primary"
          onClick={onApprove}
          disabled={readOnly || loading || !text.trim()}
          title={readOnly ? READ_ONLY_HINT : undefined}
          busy={pending}
        >
          {pending ? 'Sending…' : 'Approve and send'}
        </Button>
        {edited && !pending && !readOnly && (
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
export function CommsLedger({ messages, heading = 'Outbound messages' }: { messages: OutboundMessage[] | undefined; heading?: string }): React.ReactElement {
  return (
    <div>
      <div className="doc-section-title">{heading}</div>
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
  initialView,
}: {
  slug: string;
  incident: string;
  /** Which view opens. `'sent'` is where an old Status link lands; absent reads `?view=` and defaults to the draft. */
  initialView?: CommsView;
}): React.ReactElement {
  const meta = useIncidentMeta(slug, incident);
  const orgName = useOrgName(slug);
  // A viewer reads the draft and the ledger and sends nothing (landfalls-ai/landfall#2408).
  const { isReadOnly: readOnly } = useMyRole(slug);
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
  // Draft or Sent. The address carries it (`&view=sent`) so a reload and a pasted link keep it;
  // a route that names a view (the old Status link) wins when it changes.
  const [view, setViewState] = useState<CommsView>(() => initialView ?? readView());
  useEffect(() => {
    if (initialView) setViewState(initialView);
  }, [initialView]);
  const setView = (next: CommsView): void => {
    setViewState(next);
    try {
      orgHost().writeQuery(commsViewPatch(next, Boolean(orgHost().readQuery('status'))));
    } catch {
      /* a host with no address keeps the choice in state only */
    }
  };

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
  // 2026-09-28 (comms copy): an update counts once a person approved it and it went through the
  // send step, delivered or (with no channel connected) recorded in the room. A failed send is
  // not an update anyone received.
  const sentMessages = (messages ?? []).filter((m) => m.status === 'sent');
  const unsentMessages = (messages ?? []).filter((m) => m.status !== 'sent');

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
    <DocShell slug={slug} incident={incident} tab="comms">
      {/* One title: the room header holds the incident's name, so this page does not repeat it
          (T043). The two views are a segmented switch, the Sent count a badge on it. */}
      <Tabs
        variant="segmented"
        aria-label="Comms views"
        idPrefix="comms"
        items={[
          { id: 'draft', label: 'Draft' },
          { id: 'sent', label: 'Sent', badge: sentMessages.length > 0 ? sentMessages.length : undefined },
        ]}
        value={view}
        onChange={(id) => setView(id === 'sent' ? 'sent' : 'draft')}
      />

      {view === 'draft' ? (
        <div role="tabpanel" id="comms-panel-draft" aria-labelledby="comms-tab-draft" data-testid="comms-view-draft" className="comms-view">
          <CommsComposer
            text={text}
            loading={!draft}
            edited={edited !== null && edited !== draft?.text}
            pending={sendChain.isPending}
            delivery={draft?.delivery}
            result={result}
            sentState={draftSentState(text, messages)}
            onChange={(t) => {
              setEdited(t);
              setResult(null);
            }}
            onReset={() => setEdited(null)}
            onApprove={() => {
              if (!readOnly) sendChain.mutate(text);
            }}
            readOnly={readOnly}
          />
        </div>
      ) : (
        <div role="tabpanel" id="comms-panel-sent" aria-labelledby="comms-tab-sent" data-testid="comms-view-sent" className="comms-view">
          {sentMessages.length > 0 && <p className="doc-send-note">{updatesApprovedLabel(sentMessages.length)}</p>}
          <StatusUpdates sent={sentMessages} />
          {unsentMessages.length > 0 && <CommsLedger messages={unsentMessages} heading="Not sent" />}
        </div>
      )}
    </DocShell>
  );
}

/**
 * The address patch for choosing a view. The view is always written, Draft included: an old
 * `?status=1` address means Sent when it names no view, so dropping the key for Draft lost the choice
 * on reload. That retired alias is rewritten to the Comms address the first time a view is chosen
 * (`onStatusAlias`: only the web address carries it; the panel keeps its destination as state).
 */
export function commsViewPatch(next: CommsView, onStatusAlias: boolean): Record<string, string | undefined> {
  return onStatusAlias ? { view: next, status: undefined, comms: '1' } : { view: next };
}

/** The view the address names (`&view=sent`), else the draft. */
function readView(): CommsView {
  try {
    return orgHost().readQuery('view') === 'sent' ? 'sent' : 'draft';
  } catch {
    return 'draft';
  }
}
