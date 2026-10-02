// VaultActions: the two ways the Company second brain leaves Landfall (feature
// 20261002-second-brain-vault, User Stories 1 and 2).
//
//   Download for Obsidian   saves the whole brain as one archive and then says
//                           what to do with it.
//   Connect                 explains how an assistant or a coding agent reads
//                           the brain from outside, with the connector address
//                           and the steps for each.
//
// Both are read-only. The connector address is the one Connected assistants
// shows (`connectorUrlFor`), so there is one source for it. The views are pure
// for the string-rendered tests; the hook and the dialog hold the state.
import React, { useCallback, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, warRoomHost } from '@landfall/warroom-ui';
import { connectorUrlFor } from '@landfall/warroom-ui/src/api/assistants';
import { VaultArchiveTooLargeError, downloadVaultArchive, getConnectorStatus, type ConnectorStatus } from '../../api';
import { handleLinkClick, href, orgHost } from '../../host';
import { humanizeApiError } from '../org/apiErrors';
import { Dialog } from './wiki/Dialog';

// ── Download for Obsidian ───────────────────────────────────────────────────

export type DownloadState =
  | { status: 'idle' }
  | { status: 'working' }
  | { status: 'done'; filename: string }
  | { status: 'failed'; message: string }
  /** The desktop app could not carry a file this large. */
  | { status: 'too-large' };

/** Hands a blob to the browser as a file, the way the audit export does. */
function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * One download from start to finish, as a function of what it is given: asks
 * for the archive, hands it to `save`, and says how it went. Never throws.
 */
export async function runVaultDownload(slug: string, save: (blob: Blob, filename: string) => void = saveBlob): Promise<DownloadState> {
  try {
    const { blob, filename } = await downloadVaultArchive(slug);
    save(blob, filename);
    return { status: 'done', filename };
  } catch (err) {
    if (err instanceof VaultArchiveTooLargeError) return { status: 'too-large' };
    return { status: 'failed', message: humanizeApiError(err, 'The server did not send the archive.') };
  }
}

export function useVaultDownload(slug: string): { state: DownloadState; start: () => Promise<void>; dismiss: () => void } {
  const [state, setState] = useState<DownloadState>({ status: 'idle' });
  const start = useCallback(async (): Promise<void> => {
    setState({ status: 'working' });
    setState(await runVaultDownload(slug));
  }, [slug]);
  const dismiss = useCallback(() => setState({ status: 'idle' }), []);
  return { state, start, dismiss };
}

export interface DownloadNoteProps {
  state: DownloadState;
  onDismiss: () => void;
  onRetry?: () => void;
  /** Opens Landfall in the browser, for an archive the desktop app could not carry. */
  onOpenInBrowser?: () => void;
}

/** What the page says under the toolbar after a download: what to do next, or what went wrong. */
export function DownloadNote({ state, onDismiss, onRetry, onOpenInBrowser }: DownloadNoteProps): React.ReactElement | null {
  if (state.status === 'idle' || state.status === 'working') return null;
  if (state.status === 'done') {
    return (
      <div className="sb-vault-note" role="status" data-testid="vault-download-note">
        <h2 className="sb-vault-note-title">What to do next</h2>
        <p className="sb-note">
          Saved <span className="sb-vault-file">{state.filename}</span>.
        </p>
        <ol className="sb-vault-steps">
          <li>Unpack the archive.</li>
          <li>In Obsidian, choose "Open folder as vault" and pick the unpacked folder.</li>
          <li>Start at the page called "Start here".</li>
        </ol>
        <p className="sb-note">
          Your own notes go in the <span className="sb-vault-file">notes/</span> folder. Download again any time to refresh the generated folders.
        </p>
        <div className="sb-actions">
          <Button small variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="sb-vault-note sb-vault-note--failed" role="alert" data-testid="vault-download-note">
      <h2 className="sb-vault-note-title">The download did not work</h2>
      {state.status === 'too-large' ? (
        <p className="sb-note">The archive is too large to save from the desktop app. Open Landfall in your browser and choose Download for Obsidian there.</p>
      ) : (
        <p className="sb-note">{state.message} Nothing was saved.</p>
      )}
      <div className="sb-actions">
        {state.status === 'too-large'
          ? onOpenInBrowser && (
              <Button small onClick={onOpenInBrowser}>
                Open Landfall in the browser
              </Button>
            )
          : onRetry && (
              <Button small onClick={onRetry}>
                Try again
              </Button>
            )}
        <Button small variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}

// ── Connect ─────────────────────────────────────────────────────────────────

/**
 * The address a client connects to: the one Connected assistants shows. Null
 * in the desktop app, whose pages talk to a placeholder origin and never learn
 * the real one.
 */
export function connectorAddress(slug: string): string | null {
  const url = connectorUrlFor(slug);
  try {
    return new URL(url).hostname.endsWith('.invalid') ? null : url;
  } catch {
    return null;
  }
}

/** The command that adds the connector to Claude Code. */
export function claudeCodeCommand(address: string): string {
  return `claude mcp add --transport http landfall ${address}`;
}

function docsBase(): string {
  return (warRoomHost().docsBase ?? 'https://docs.landfalls.ai').replace(/\/+$/, '');
}

export const CONNECTOR_DOC_PATH = '/integrations/manager-connector#second-brain';

function CopyButton({ text, label }: { text: string; label: string }): React.ReactElement {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      small
      aria-label={copied ? `${label}: copied` : label}
      onClick={() => {
        // Without a clipboard the text stays selectable by hand.
        void Promise.resolve(navigator.clipboard?.writeText(text))
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => undefined);
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

export interface ConnectBrainViewProps {
  slug: string;
  /** Null when this app does not know the connector address. */
  address: string | null;
  status?: ConnectorStatus;
  titleId: string;
  introId: string;
  onClose: () => void;
  onOpenInBrowser?: () => void;
}

/** The inside of the Connect dialog, as a function of its props. */
export function ConnectBrainView({ slug, address, status = 'unknown', titleId, introId, onClose, onOpenInBrowser }: ConnectBrainViewProps): React.ReactElement {
  const settings = href.me(slug, 'assistants');
  const docs = `${docsBase()}${CONNECTOR_DOC_PATH}`;
  return (
    <div className="sb-connect" data-testid="connect-brain">
      <h2 className="ds-modal-title" id={titleId}>
        Connect to the Company second brain
      </h2>
      <p className="sb-guide-text" id={introId}>
        An assistant or a coding agent can read the Company second brain from wherever you work. The connection is read-only: a connected client cannot change the brain or anything else in Landfall.
      </p>

      {status === 'off' && (
        <p className="sb-connect-off" role="status">
          The connector is switched off for this deployment, so the address below does not answer yet. Ask whoever runs Landfall for your organization to switch it on.
        </p>
      )}

      <section className="sb-connect-section" aria-label="What a connected client can do">
        <h3 className="sb-why-heading">What a connected client can do</h3>
        <ul className="sb-connect-list">
          <li>Read the index of every page.</li>
          <li>Search the brain.</li>
          <li>Read any page with the evidence it quotes.</li>
          <li>See what changed recently.</li>
        </ul>
      </section>

      <section className="sb-connect-section" aria-label="Connector address">
        <h3 className="sb-why-heading">Connector address</h3>
        {address ? (
          <div className="sb-connect-copy">
            <code data-testid="connector-address">{address}</code>
            <CopyButton text={address} label="Copy the connector address" />
          </div>
        ) : (
          <>
            <p className="sb-note">The desktop app does not show the connector address. Open Landfall in your browser and choose Connect there to copy it.</p>
            {onOpenInBrowser && (
              <div className="sb-actions">
                <Button small onClick={onOpenInBrowser}>
                  Open Landfall in the browser
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <section className="sb-connect-section" aria-label="In your assistant">
        <h3 className="sb-why-heading">In your assistant (Claude, ChatGPT)</h3>
        <ol className="sb-vault-steps">
          <li>Open the assistant's connector settings and add a custom connector.</li>
          <li>Paste the connector address.</li>
          <li>Sign in to Landfall and approve the connection.</li>
        </ol>
      </section>

      <section className="sb-connect-section" aria-label="In your coding agent">
        <h3 className="sb-why-heading">In your coding agent</h3>
        <ol className="sb-vault-steps">
          <li>
            In Claude Code, run this command:
            <div className="sb-connect-copy">
              <code data-testid="connector-command">{claudeCodeCommand(address ?? '<address>')}</code>
              {address && <CopyButton text={claudeCodeCommand(address)} label="Copy the command" />}
            </div>
          </li>
          <li>Sign in to Landfall and approve the connection when the agent asks.</li>
        </ol>
        <p className="sb-note">Other agents that support remote MCP servers take the same address.</p>
      </section>

      <p className="sb-note">
        Connections are reviewed and revoked in{' '}
        <a
          className="sb-link"
          href={settings}
          onClick={(e) => {
            handleLinkClick(e, settings);
            if (e.defaultPrevented) onClose();
          }}
        >
          Connected assistants
        </a>
        . The steps with pictures are in{' '}
        <a className="sb-link" href={docs} target="_blank" rel="noopener noreferrer">
          the connector guide
        </a>
        .
      </p>
      <div className="sb-actions sb-connect-foot">
        <Button variant="primary" small onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** The Connect dialog: labelled, keeps the keyboard inside, closes on Escape. */
export function ConnectBrainDialog({ slug, onClose }: { slug: string; onClose: () => void }): React.ReactElement {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `sb-connect-title-${uid}`;
  const introId = `sb-connect-intro-${uid}`;
  // Asked once per open; an answer that cannot be read says nothing.
  const { data: status } = useQuery({ queryKey: ['connector-status'], queryFn: getConnectorStatus, staleTime: 60_000, retry: false });
  return (
    <Dialog labelledBy={titleId} describedBy={introId} onClose={onClose} className="sb-connect-dialog">
      <ConnectBrainView slug={slug} address={connectorAddress(slug)} status={status} titleId={titleId} introId={introId} onClose={onClose} onOpenInBrowser={openLandfallInBrowser} />
    </Dialog>
  );
}

/** The web app, from the desktop app: the system browser opens it. */
export function openLandfallInBrowser(): void {
  const origin = orgHost().appOrigin();
  if (origin) orgHost().openExternal(origin);
}
