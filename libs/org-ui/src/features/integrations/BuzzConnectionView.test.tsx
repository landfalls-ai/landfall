// BuzzConnectionView.test.tsx — the pane's shape at each state, rendered with
// react-dom/server (no jsdom here): unconfigured shows only the connect form;
// connected shows the public identity and the add-member command but never a
// secret; the approval and attestation sections reflect the status; paused
// says why. The wiring component is not rendered (it imports the API client).
import { renderToStaticMarkup } from 'react-dom/server';
import { BuzzConnectionView } from './BuzzConnectionView';
import type { BuzzStatus } from '../../api/buzz';

const noop = () => undefined;
const handlers = {
  onConnect: noop,
  onVerify: noop,
  onApprove: noop,
  onAttest: noop,
  onClearAttestation: noop,
  onRotate: noop,
  onDisconnect: noop,
};

const PUBKEY = 'ab'.repeat(32);
const base: BuzzStatus = {
  state: 'needsMembership',
  relayUrl: 'https://acme.communities.buzz.xyz',
  channelId: '11111111-2222-4333-8444-555555555555',
  pubkey: PUBKEY,
  npub: 'npub1example',
  membershipVerifiedAt: null,
  rotatedAt: null,
  attestation: { present: false, ownerPubkey: null },
  approval: { templateVersion: null, currentTemplateVersion: 'v1', approvedAt: null, approvedByName: null, valid: false },
  egress: { realEgressEnabled: false, effective: 'simulated' },
  commands: { addMember: `buzz channels add-member --channel 11111111-2222-4333-8444-555555555555 --pubkey ${PUBKEY} --role bot`, attest: '#' },
  trigger: { secretIssued: false, webhookPath: '/triggers/buzz/acme' },
};

const render = (status: BuzzStatus | null) => renderToStaticMarkup(<BuzzConnectionView status={status} busy={false} {...handlers} />);

describe('BuzzConnectionView', () => {
  it('shows only the connect form when unconfigured', () => {
    const html = render({ ...base, state: 'unconfigured', pubkey: null, npub: null, commands: { addMember: null, attest: null } });
    expect(html).toContain('Not connected');
    expect(html).toContain('>Connect<');
    expect(html).not.toContain('Admit the bot');
  });

  it('shows the public identity and the add-member command, and never a secret', () => {
    const html = render(base);
    expect(html).toContain('npub1example');
    expect(html).toContain(`--pubkey ${PUBKEY} --role bot`);
    expect(html).toContain('Waiting for the bot to be admitted');
    expect(html).toContain('Approve templates v1');
    expect(html).not.toMatch(/secretKey|nsec/);
  });

  it('reflects approval and attestation once present, and the effective egress', () => {
    const html = render({
      ...base,
      state: 'active',
      membershipVerifiedAt: '2026-09-05T10:00:00Z',
      attestation: { present: true, ownerPubkey: 'cd'.repeat(32) },
      approval: { templateVersion: 'v1', currentTemplateVersion: 'v1', approvedAt: '2026-09-05T10:05:00Z', approvedByName: 'Ada', valid: true },
      egress: { realEgressEnabled: true, effective: 'real' },
    });
    expect(html).toContain('>Connected<');
    expect(html).toContain('posts are <b>real</b>');
    expect(html).toContain('Approved by <b>Ada</b>');
    expect(html).toContain('Attested by owner');
    expect(html).not.toContain('Approve templates');
  });

  it('says why posting is paused after a template change', () => {
    const html = render({ ...base, state: 'paused', approval: { ...base.approval, templateVersion: 'v0', approvedByName: 'Ada' } });
    expect(html).toContain('Paused: message templates changed');
    expect(html).toContain('Approve templates v1');
  });
});
