// CommsPage.test.tsx: the Comms tab's copy (2026-09-28). The button says what
// it does, the line under it is honest about delivery, the result line names
// the room rather than its internal id, and nothing mentions internal feature
// numbers or executing anything.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CommsComposer,
  CommsLedger,
  NO_CHANNEL_NOTE,
  deliveryNote,
  ledgerStatus,
  sendResultLine,
  type CommsComposerProps,
} from './CommsPage';
import { updatesApprovedLabel } from './StatusPage';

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

describe('Status page update count', () => {
  it('counts approved updates, not "published" ones', () => {
    expect(updatesApprovedLabel(1)).toBe('1 update approved');
    expect(updatesApprovedLabel(3)).toBe('3 updates approved');
  });
});
