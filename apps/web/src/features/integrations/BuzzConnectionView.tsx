// BuzzConnectionView.tsx — the Buzz provider's detail pane, PRESENTATIONAL
// (feature 20260905-104436-buzz-acp-integration, T053). Buzz cannot use the
// generic config-schema form: the one thing an admin would type — a credential —
// is generated server-side and never shown. What the pane shows instead is the
// bot's public identity and the exact Buzz-side commands that admit it, the
// standing approval that lets templated lifecycle posts skip the per-message
// click, and Rotate/Disconnect. Pure props in, callbacks out, so it renders
// under react-dom/server in the unit test; `BuzzConnection.tsx` wires the data.
import React, { useState } from 'react';
import type { BuzzStatus } from '../../api/buzz';

export interface BuzzConnectionViewProps {
  status: BuzzStatus | null;
  busy: boolean;
  error?: string | null;
  verifyResult?: { ok: boolean; message: string } | null;
  onConnect: (relayUrl: string, channelId: string) => void;
  onVerify: () => void;
  onApprove: (templateVersion: string) => void;
  onAttest: (authTagJson: string) => void;
  onClearAttestation: () => void;
  onRotate: () => void;
  onDisconnect: () => void;
}

const STATE_LABEL: Record<BuzzStatus['state'], string> = {
  unconfigured: 'Not connected',
  needsMembership: 'Waiting for the bot to be admitted in Buzz',
  active: 'Connected',
  paused: 'Paused: message templates changed, re-approve to resume',
};

function CopyField({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div className="integ-field">
      <label>{label}</label>
      <div className="integ-copy-row">
        <code className="integ-copy-value" data-testid={`copy-${label.toLowerCase().replace(/\s+/g, '-')}`}>
          {value}
        </code>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            void navigator.clipboard?.writeText(value);
          }}
        >
          Copy
        </button>
      </div>
    </div>
  );
}

export function BuzzConnectionView(p: BuzzConnectionViewProps): React.ReactElement {
  const [relayUrl, setRelayUrl] = useState(p.status?.relayUrl ?? '');
  const [channelId, setChannelId] = useState(p.status?.channelId ?? '');
  const [attestation, setAttestation] = useState('');
  const s = p.status;
  const connected = s !== null && s.state !== 'unconfigured';

  return (
    <section className="integ-detail" data-testid="buzz-connection">
      <h2>Buzz</h2>
      <p className="muted">
        Incident updates and admitted findings post into one Buzz channel, threaded per incident, and the channel canvas
        mirrors the dashboard. Landfall generates the bot&apos;s identity; you admit it in Buzz. Nothing posts until you
        approve the message templates, and nothing leaves Landfall while real egress is off.
      </p>
      {p.error && (
        <p className="error" role="alert">
          {p.error}
        </p>
      )}

      <div className="integ-status-line" data-testid="buzz-state">
        <b>{s ? STATE_LABEL[s.state] : 'Loading…'}</b>
        {s && connected && (
          <span className="muted small">
            {' '}
            · posts are <b>{s.egress.effective}</b>
            {s.egress.effective === 'simulated' && !s.egress.realEgressEnabled ? ' (real egress is off under On-call)' : ''}
          </span>
        )}
      </div>

      <form
        className="integ-form"
        onSubmit={(e) => {
          e.preventDefault();
          p.onConnect(relayUrl.trim(), channelId.trim());
        }}
      >
        <div className="integ-field">
          <label htmlFor="buzz-relay">Relay URL</label>
          <input id="buzz-relay" value={relayUrl} onChange={(e) => setRelayUrl(e.target.value)} placeholder="https://acme.communities.buzz.xyz" disabled={connected} />
          <p className="muted small">Your community relay. Changing it means disconnecting first: membership is per relay.</p>
        </div>
        <div className="integ-field">
          <label htmlFor="buzz-channel">Channel id</label>
          <input id="buzz-channel" value={channelId} onChange={(e) => setChannelId(e.target.value)} placeholder="uuid from `buzz channels list`" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={p.busy || !relayUrl || !channelId}>
          {connected ? 'Update channel' : 'Connect'}
        </button>
      </form>

      {s && connected && (
        <>
          <h3>1. Admit the bot in Buzz</h3>
          <CopyField label="Bot public key" value={s.npub ?? s.pubkey ?? ''} />
          <CopyField label="Add member command" value={s.commands.addMember ?? ''} />
          <p className="muted small">Run it as a channel owner or admin. Then check:</p>
          <button type="button" className="btn" onClick={p.onVerify} disabled={p.busy}>
            Verify membership
          </button>
          {p.verifyResult && (
            <p className={p.verifyResult.ok ? 'ok small' : 'error small'} data-testid="buzz-verify-result">
              {p.verifyResult.message}
            </p>
          )}
          {s.membershipVerifiedAt && <p className="muted small">Verified {new Date(s.membershipVerifiedAt).toLocaleString()}.</p>}

          <h3>2. Owner attestation (closed channels)</h3>
          <p className="muted small">
            Buzz&apos;s relay checks an owner attestation for closed channels. The channel owner signs the bot&apos;s public
            key with their own key and gives you the resulting <code>[&quot;auth&quot;, …]</code> tag; paste it here. It is verified
            against this bot&apos;s key before it is stored.
          </p>
          {s.attestation.present ? (
            <p className="small" data-testid="buzz-attestation">
              Attested by owner <code>{s.attestation.ownerPubkey}</code>{' '}
              <button type="button" className="btn btn-ghost btn-sm" onClick={p.onClearAttestation} disabled={p.busy}>
                Remove
              </button>
            </p>
          ) : (
            <div className="integ-field">
              <textarea
                aria-label="Owner attestation tag"
                value={attestation}
                onChange={(e) => setAttestation(e.target.value)}
                placeholder='["auth", "<owner pubkey>", "", "<signature>"]'
                rows={2}
              />
              <button type="button" className="btn" onClick={() => p.onAttest(attestation)} disabled={p.busy || !attestation.trim()}>
                Save attestation
              </button>
            </div>
          )}

          <h3>3. Approve the message templates</h3>
          <p className="muted small">
            Posts are templated facts (opened, status, severity, acknowledged, resolved) and admitted findings, version{' '}
            <code>{s.approval.currentTemplateVersion}</code>. Approving lets them post without a per-message click. A
            template change pauses posting until you approve again.
          </p>
          {s.approval.valid ? (
            <p className="small" data-testid="buzz-approval">
              Approved by <b>{s.approval.approvedByName ?? 'an admin'}</b>
              {s.approval.approvedAt ? ` on ${new Date(s.approval.approvedAt).toLocaleString()}` : ''} (version{' '}
              {s.approval.templateVersion}).
            </p>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => p.onApprove(s.approval.currentTemplateVersion)} disabled={p.busy}>
              Approve templates {s.approval.currentTemplateVersion}
            </button>
          )}

          <h3>Trigger from Buzz</h3>
          <p className="muted small">
            A Buzz workflow can open an incident by calling <code>{s.trigger.webhookPath}</code> with the org&apos;s Buzz
            trigger secret{s.trigger.secretIssued ? ' (issued)' : ' (not issued yet)'}. See the docs page for the workflow YAML.
          </p>

          <h3>Danger zone</h3>
          <p className="muted small">
            Rotating generates a new bot identity; re-run the add-member command and re-attest. Open incidents start a new
            thread on their next post.
          </p>
          <div className="integ-actions">
            <button type="button" className="btn" onClick={p.onRotate} disabled={p.busy}>
              Rotate identity
            </button>
            <button type="button" className="btn btn-danger" onClick={p.onDisconnect} disabled={p.busy}>
              Disconnect
            </button>
          </div>
        </>
      )}
    </section>
  );
}
