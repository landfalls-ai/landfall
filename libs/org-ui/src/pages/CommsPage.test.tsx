// CommsPage.test.tsx: the Comms tab's copy (2026-09-28). The button says what
// it does, the line under it is honest about delivery, the result line names
// the room rather than its internal id, and nothing mentions internal feature
// numbers or executing anything.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  CommsComposer,
  CommsLedger,
  CommsPage,
  NO_CHANNEL_NOTE,
  StatusUpdates,
  commsViewPatch,
  deliveryNote,
  draftSentState,
  ledgerStatus,
  sendResultLine,
  updatesApprovedLabel,
  type CommsComposerProps,
} from './CommsPage';
import { StatusPage } from './StatusPage';
import { READ_ONLY_HINT } from '@landfall/warroom-ui';
import type { OutboundMessage } from '../api';

const UUID = '3f2a9c1e-7b4d-4e8a-9f10-2c6d8e4b1a77';
const noop = (): void => undefined;

function composer(over: Partial<CommsComposerProps> = {}): string {
  return renderToStaticMarkup(
    <CommsComposer
      text={'[SEV-2] CloudFront 5xx\nStatus: Investigating. We are looking into what is causing this.'}
      loading={false}
      edited={false}
      pending={false}
      delivery={{ channel: '#incidents', connected: false }}
      onChange={noop}
      onReset={noop}
      onApprove={noop}
      {...over}
    />,
  );
}

describe('<CommsComposer>', () => {
  it('shows the draft in an editable box with a plain "Approve and send" button', () => {
    const html = composer();
    expect(html).toContain('<textarea');
    expect(html).toContain('aria-label="Status update text"');
    expect(html).toContain('[SEV-2] CloudFront 5xx');
    expect(html).toContain('Approve and send');
    expect(html).not.toContain('(simulated)');
    expect(html).not.toContain('Approve &amp; send');
  });

  it('says the update is recorded and not delivered when no channel is connected', () => {
    expect(NO_CHANNEL_NOTE).toBe('No channel connected, so this is recorded in the room and not delivered.');
    expect(composer()).toContain(NO_CHANNEL_NOTE);
  });

  it('names the channel instead when one is connected', () => {
    const html = composer({ delivery: { channel: '#incidents', connected: true } });
    expect(html).toContain('Goes to #incidents once you approve it.');
    expect(html).not.toContain(NO_CHANNEL_NOTE);
  });

  it('says nothing about delivery until the server has said', () => {
    expect(composer({ delivery: undefined })).not.toContain('data-testid="comms-delivery-note"');
  });

  it('offers the latest draft back only once the person has edited', () => {
    expect(composer()).not.toContain('Use the latest draft');
    expect(composer({ edited: true })).toContain('Use the latest draft');
  });

  it('cannot approve an empty update or while the draft loads', () => {
    expect(composer({ text: '   ' })).toMatch(/<button[^>]*disabled=""[^>]*>Approve and send/);
    expect(composer({ loading: true })).toContain('Loading draft');
  });

  // T043 (FR-018): the approval gate is a state on the draft, and the explanations are an InfoTip.
  it('wears a "Not sent" chip until this text has gone out, then "Sent"', () => {
    const notSent = composer();
    expect(notSent).toContain('data-testid="comms-sent-chip" data-sent="false"');
    expect(notSent).toContain('>Not sent<');
    const sent = composer({ sentState: { sent: true, simulated: false } });
    expect(sent).toContain('data-sent="true"');
    expect(sent).toContain('>Sent<');
    expect(sent).not.toContain('>Not sent<');
    // A text recorded in the room but not delivered still reads Sent; the note under the button says why it was not delivered.
    expect(composer({ sentState: { sent: true, simulated: true } })).toContain('Approved and recorded in the room, not delivered');
  });

  it('moves the "built from" sentence into an info tip and keeps the gate in view', () => {
    const html = composer();
    expect(html).toContain('aria-label="About the status update draft"');
    expect(html).not.toContain('Built from the incident');
    expect(html).not.toContain('Edit it before you approve it');
    expect(html).toContain('Approve and send');
    expect(html).toContain(NO_CHANNEL_NOTE);
  });

  it('carries no internal references, execute wording or em dashes', () => {
    const html = composer({ result: sendResultLine({ status: 'sent', simulated: true, output: `[simulated] would post to #incidents for incident ${UUID}` }, 'Acme 42', '#incidents') });
    expect(html).not.toMatch(/feature \d/i);
    expect(html).not.toMatch(/execut/i);
    expect(html).not.toContain('—');
    expect(html).not.toContain(UUID);
  });
});

describe('sendResultLine', () => {
  it('a dry-run send names the room, never the raw incident id in the adapter output', () => {
    const line = sendResultLine(
      { status: 'sent', simulated: true, output: `[simulated] would post to #incidents for incident ${UUID}: "x" (no real message sent)` },
      'Acme 42',
      '#incidents',
    );
    expect(line).toEqual({ ok: true, text: 'Approved and recorded in Acme 42. Not delivered, since no channel is connected.' });
  });

  it('a real send names the channel and the room', () => {
    expect(sendResultLine({ status: 'sent', simulated: false, output: 'ts-1' }, 'Acme 42', '#incidents').text).toBe(
      'Approved and sent to #incidents for Acme 42.',
    );
  });

  it('a gate rejection reads in words', () => {
    expect(sendResultLine({ status: 'rejected', reason: 'version-mismatch' }, 'Acme 42', '#incidents')).toEqual({
      ok: false,
      text: 'Not sent: the text changed after it was approved. Approve it again.',
    });
    expect(sendResultLine({ status: 'rejected', reason: 'something-new' }, 'Acme 42', '#incidents').text).toBe(
      'Not sent: the approval did not go through.',
    );
  });

  it('a failed delivery says so', () => {
    expect(sendResultLine({ status: 'failed', reason: 'slack not configured for tenant' }, 'Acme 42', '#incidents').text).toBe(
      'Not delivered: slack not configured for tenant',
    );
  });
});

describe('deliveryNote / ledgerStatus', () => {
  it('deliveryNote', () => {
    expect(deliveryNote(undefined)).toBeNull();
    expect(deliveryNote({ channel: '#ops', connected: false })).toBe(NO_CHANNEL_NOTE);
    expect(deliveryNote({ channel: '#ops', connected: true })).toBe('Goes to #ops once you approve it.');
  });

  it('ledgerStatus reads each state in words, and a failure is not "sent"', () => {
    expect(ledgerStatus({ status: 'sent', sent: true, simulated: true, approvedByHuman: true }).label).toBe('recorded, not delivered');
    expect(ledgerStatus({ status: 'sent', sent: true, simulated: false, approvedByHuman: true }).label).toBe('sent');
    expect(ledgerStatus({ status: 'failed', sent: true, approvedByHuman: true }).label).toBe('not delivered');
    expect(ledgerStatus({ status: 'approved', sent: false, approvedByHuman: true }).label).toBe('approved');
    expect(ledgerStatus({ status: 'drafted', sent: false, approvedByHuman: false }).label).toBe('draft');
  });
});

describe('<CommsLedger>', () => {
  const base = {
    messageId: 'msg-1',
    version: 'v1',
    channel: '#incidents',
    body: 'Checkout errors\nStatus: Resolved.',
    kind: 'status-update',
    status: 'sent',
    approvedByHuman: true,
    approvedBy: 'user-0b7c',
    sent: true,
    simulated: true,
  };

  it('names the approver and never prints their raw id', () => {
    const html = renderToStaticMarkup(<CommsLedger messages={[{ ...base, approvedByName: 'Dana Ops' }]} />);
    expect(html).toContain('approved by Dana Ops');
    expect(html).toContain('recorded, not delivered');
    expect(html).not.toContain('user-0b7c');
  });

  it('an older approval with no recorded name shows no id either', () => {
    const html = renderToStaticMarkup(<CommsLedger messages={[base]} />);
    expect(html).not.toContain('user-0b7c');
    expect(html).not.toContain('approved by');
  });

  it('empty ledger', () => {
    expect(renderToStaticMarkup(<CommsLedger messages={[]} />)).toContain('No outbound messages yet.');
  });
});

describe('update count', () => {
  it('counts approved updates, not "published" ones', () => {
    expect(updatesApprovedLabel(1)).toBe('1 update approved');
    expect(updatesApprovedLabel(3)).toBe('3 updates approved');
  });
});


// ---- T043: the Status tab merged into Comms ---------------------------------

const BODY = [
  '[SEV-2] CloudFront 5xx',
  'Status: Identified. We know what is wrong and are working on a fix.',
  'Cause: The 09:55 origin deploy shipped a bad cache config.',
  'Next update: within 30 minutes.',
].join('\n');

describe('<StatusUpdates> (moved here from the Status page)', () => {
  it('keeps each line of an approved update on its own line', () => {
    const html = renderToStaticMarkup(
      <StatusUpdates sent={[{ messageId: 'msg-1', kind: 'status-update', body: BODY, approvedByName: 'Dana Ops', simulated: false }]} />,
    );
    const body = /<span[^>]*data-testid="status-update-body"[^>]*>([\s\S]*?)<\/span>/.exec(html);
    expect(body).not.toBeNull();
    expect(body![0]).toContain('white-space:pre-line');
    // the newlines reach the markup; pre-line is what turns them into lines
    expect(body![1]).toBe(BODY);
    expect(html).toContain('Approved by Dana Ops');
    // the kind in plain words (room copy), never the raw `status-update`
    expect(html).toContain('>update<');
    expect(html).not.toContain('status-update<');
  });

  it('shows newest first and says when an update was recorded but not delivered', () => {
    const html = renderToStaticMarkup(
      <StatusUpdates
        sent={[
          { messageId: 'msg-1', kind: 'status-update', body: 'first', simulated: true },
          { messageId: 'msg-2', kind: 'status-update', body: 'second', simulated: false },
        ]}
      />,
    );
    expect(html.indexOf('second')).toBeLessThan(html.indexOf('first'));
    expect(html).toContain('recorded in the room, not delivered');
  });

  it('has a plain empty state', () => {
    expect(renderToStaticMarkup(<StatusUpdates sent={[]} />)).toContain(
      'No updates yet. An update shows here once a person approves it in the Draft view.',
    );
  });
});

describe('draftSentState', () => {
  const sent = { body: BODY, status: 'sent', simulated: true };
  it('is sent only for a message with exactly this text that went through the send step', () => {
    expect(draftSentState(BODY, [sent])).toEqual({ sent: true, simulated: true });
    expect(draftSentState(`${BODY}\n`, [sent]).sent).toBe(true); // trailing whitespace is not an edit
    expect(draftSentState('A different update', [sent]).sent).toBe(false);
    expect(draftSentState(BODY, [{ ...sent, status: 'approved' }]).sent).toBe(false);
    expect(draftSentState(BODY, [{ ...sent, status: 'failed' }]).sent).toBe(false);
    expect(draftSentState(BODY, undefined).sent).toBe(false);
    expect(draftSentState('   ', [{ ...sent, body: '' }]).sent).toBe(false);
  });
});

describe('<CommsPage> two views', () => {
  const message = (over: Partial<OutboundMessage>): OutboundMessage => ({
    messageId: 'm',
    version: 'v1',
    channel: '#incidents',
    body: BODY,
    kind: 'status-update',
    status: 'sent',
    approvedByHuman: true,
    approvedByName: 'Dana Ops',
    sent: true,
    simulated: true,
    ...over,
  });

  function page(opts: { view?: 'draft' | 'sent'; messages?: OutboundMessage[]; draftText?: string; wrapper?: 'status' } = {}): string {
    const qc = new QueryClient();
    qc.setQueryData(['comms-draft', 'acme', 'inc-1'], { text: opts.draftText ?? BODY, delivery: { channel: '#incidents', connected: false } });
    qc.setQueryData(['comms-messages', 'acme', 'inc-1'], opts.messages ?? []);
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        {opts.wrapper === 'status' ? <StatusPage slug="acme" incident="inc-1" /> : <CommsPage slug="acme" incident="inc-1" initialView={opts.view} />}
      </QueryClientProvider>,
    );
  }

  it('opens on the Draft view with the gate in view: Not sent, Approve and send, and the no-channel warning', () => {
    const html = page();
    expect(html).toContain('data-testid="comms-view-draft"');
    expect(html).not.toContain('data-testid="comms-view-sent"');
    expect(html).toContain('>Not sent<');
    expect(html).toContain('Approve and send');
    // The no-channel warning stays visible (FR-011, FR-032).
    expect(html).toContain(NO_CHANNEL_NOTE);
  });

  it('switches with a segmented Draft / Sent control and counts the sent updates', () => {
    const html = page({ messages: [message({ messageId: 'a' }), message({ messageId: 'b', status: 'failed' })] });
    expect(html).toContain('aria-label="Comms views"');
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/aria-selected="true"[^>]*>[^<]*<span[^>]*>Draft</);
    expect(html).toContain('>Sent<');
  });

  it('shows "Sent" on the draft once exactly this text went out', () => {
    const html = page({ messages: [message({})] });
    expect(html).toContain('data-sent="true"');
    expect(html).not.toContain('>Not sent<');
  });

  it('carries no duplicate incident title, badge row or footer paragraph', () => {
    const html = page();
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('doc-title');
    expect(html).not.toContain('doc-badges');
    expect(html).not.toContain('Stakeholder comms');
    expect(html).not.toContain('doc-footer-note');
    expect(html).not.toContain('The draft follows the room');
    // ...and no helper sentence for the tab strip.
    expect(html).not.toContain('nothing is sent until a person approves it');
  });

  it('the Sent view lists what was approved, newest first, and anything that was not sent apart from it', () => {
    const html = page({
      view: 'sent',
      messages: [message({ messageId: 'a', body: 'first update' }), message({ messageId: 'b', body: 'second update', simulated: false }), message({ messageId: 'c', body: 'a failed one', status: 'failed' })],
    });
    expect(html).toContain('data-testid="comms-view-sent"');
    expect(html).toContain('2 updates approved');
    expect(html.indexOf('second update')).toBeLessThan(html.indexOf('first update'));
    expect(html).toContain('>Not sent</div>'); // the ledger of what did not go out
    expect(html).toContain('a failed one');
    expect(html).not.toContain('data-testid="comms-view-draft"');
  });

  it('choosing a view always writes it, and rewrites the retired status address to the Comms one', () => {
    expect(commsViewPatch('draft', false)).toEqual({ view: 'draft' });
    expect(commsViewPatch('sent', false)).toEqual({ view: 'sent' });
    expect(commsViewPatch('draft', true)).toEqual({ view: 'draft', status: undefined, comms: '1' });
  });

  it('StatusPage is the same page on its Sent view, for the one release the alias lives', () => {
    const html = page({ wrapper: 'status', messages: [message({})] });
    expect(html).toContain('data-testid="comms-view-sent"');
    expect(html).toContain('1 update approved');
    expect(html).not.toContain('Live investigation');
    expect(html).not.toContain('On-call responders');
  });
});

// landfalls-ai/landfall#2408: the server refuses a viewer's draft, approve and send, so the one button that
// does all three is disabled with the reason. The draft and the ledger still read.
describe('<CommsPage> for a viewer', () => {
  function pageAs(role: string): string {
    const qc = new QueryClient();
    qc.setQueryData(['comms-draft', 'acme', 'inc-1'], { text: BODY, delivery: { channel: '#incidents', connected: true } });
    qc.setQueryData(['comms-messages', 'acme', 'inc-1'], []);
    qc.setQueryData(['my-organizations'], [{ slug: 'acme', name: 'Acme', role }]);
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <CommsPage slug="acme" incident="inc-1" initialView="draft" />
      </QueryClientProvider>,
    );
  }
  const approve = (html: string): string => (html.match(/<button[^>]*>(?:(?!<\/button>).)*Approve and send/g) ?? [])[0] ?? '';

  it('disables Approve and send with the reason, shows the draft read-only, and does not promise delivery', () => {
    const html = pageAs('viewer');
    expect(approve(html)).toContain('disabled=""');
    expect(approve(html)).toContain(`title="${READ_ONLY_HINT}"`);
    expect(html).toMatch(/<textarea[^>]*readonly=""/);
    expect(html).toContain('[SEV-2] CloudFront 5xx');
    expect(html).toContain(READ_ONLY_HINT);
    expect(html).not.toContain('Goes to #incidents once you approve it.');
  });

  it('a responder gets an enabled button and the delivery line, so the viewer case means something', () => {
    const html = pageAs('responder');
    expect(approve(html)).toContain('<button');
    expect(approve(html)).not.toContain('disabled');
    expect(html).toContain('Goes to #incidents once you approve it.');
    expect(html).not.toContain(READ_ONLY_HINT);
    expect(html).not.toMatch(/<textarea[^>]*readonly=""/);
  });
});
