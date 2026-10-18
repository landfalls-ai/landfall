// ConnectedAssistants — see and cut a connection, from Landfall (feature 042,
// FR-012/FR-046).
//
// Two jobs, and the second is the one that matters:
//
//  1. Show the connector URL, so a manager can find the thing to paste into
//     their assistant app without an engineer.
//  2. List every live connection and let them revoke one. The application
//     registered itself, so nobody vetted it, and the person most likely to
//     need this is the person who has just realised they approved something
//     they did not mean to — at which point telling them to go and find a
//     setting inside that same application would be useless.
//
// The application's name is rendered as SELF-DECLARED here for the same reason
// it is on the consent screen: it is attacker-supplied text in both places.

import React, { useCallback, useEffect, useState } from 'react';
import {
  connectorUrlFor,
  listAssistants,
  revokeAssistant,
  type ConnectedAssistant,
} from '@landfall/warroom-ui/src/api/assistants';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../org/apiErrors';
import { ConfirmAction } from '../shared/ConfirmAction';

interface Props {
  slug: string;
}

export function ConnectedAssistants({ slug }: Props): React.ReactElement {
  const [rows, setRows] = useState<ConnectedAssistant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await listAssistants());
    } catch (e) {
      setError(humanizeApiError(e, 'Something went wrong.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function revoke(id: string): Promise<void> {
    setError(null);
    try {
      await revokeAssistant(id);
      await load();
    } catch (e) {
      setError(humanizeApiError(e, 'Something went wrong.'));
    }
  }

  const url = connectorUrlFor(slug);

  return (
    // #988: was the design-system `Card`/`SectionLabel` (936px, all-caps
    // label) — the one card in this tab that didn't match every sibling
    // Settings card's `.card`/`<h1>` treatment (640px). `Card` itself is
    // untouched; it's the shared canvas/widget idiom used elsewhere in the
    // app, not a Settings-specific one.
    <div className="card">
      <h1>Connected assistants</h1>

      <p className="muted">
        Add this URL to Claude to get a read-only view of your incidents. You will be asked to sign in and approve the connection.
      </p>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <code style={{ flex: 1, overflowX: 'auto' }}>{url}</code>
        <button
          type="button"
          className="link"
          onClick={() => {
            void navigator.clipboard?.writeText(url);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {rows === null && <p className="muted small">Loading…</p>}

      {rows !== null && rows.length === 0 && (
        <p className="muted small">No assistant is connected to your account.</p>
      )}

      {rows !== null && rows.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {rows.map((a) => (
            <li key={a.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                {/* SELF-DECLARED, and it must read that way. */}
                <div>
                  An app calling itself <strong>{a.clientNameAsDeclared}</strong>
                </div>
                <div className="muted small">
                  {a.incident ? `${a.incident} only` : a.organization} ·{' '}
                  {a.scopes.includes('mcp:ack') ? 'read + acknowledge' : 'read only'} ·{' '}
                  {a.lastUsedAt ? `last used ${new Date(a.lastUsedAt).toLocaleString()}` : 'never used'}
                </div>
              </div>
              <ConfirmAction
                label="Revoke"
                confirmLabel="Revoke access"
                consequence="It stops working immediately."
                onConfirm={() => revoke(a.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
