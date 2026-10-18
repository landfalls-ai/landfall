// ApiKeys — mint and revoke personal CLI/API keys (feature 103, FR-002-FR-006).
//
// Mirrors ConnectedAssistants.tsx's list/action layout (its own closest
// precedent: a personal, per-user credential list living on this same
// Security page, reachable by any member — not admin-gated). The one thing
// this component adds that ConnectedAssistants doesn't need: a key's full
// value exists for exactly one response (FR-003), so creation surfaces it in
// a dismiss-once modal rather than folding straight into the list.
import React, { useCallback, useEffect, useState } from 'react';
import { createApiKey, listApiKeys, revokeApiKey, type ApiKeySummary } from '../../api/apiKeys';
import { humanizeApiError } from '../org/apiErrors';
import { Button, Modal } from '@landfall/warroom-ui';
import { ConfirmAction } from '../shared/ConfirmAction';

interface Props {
  slug: string;
}

export function ApiKeys({ slug }: Props): React.ReactElement {
  const [rows, setRows] = useState<ApiKeySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await listApiKeys(slug));
    } catch (e) {
      setError(humanizeApiError(e, 'Something went wrong.'));
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    setError(null);
    setCreating(true);
    try {
      const created = await createApiKey(slug, trimmed);
      setRevealedKey(created.key);
      setName('');
      await load();
    } catch (e) {
      setError(humanizeApiError(e, 'Something went wrong.'));
    } finally {
      setCreating(false);
    }
  }

  async function revoke(id: string): Promise<void> {
    setError(null);
    try {
      await revokeApiKey(slug, id);
      await load();
    } catch (e) {
      setError(humanizeApiError(e, 'Something went wrong.'));
    }
  }

  return (
    <div className="card">
      <h1>API keys</h1>

      <p className="muted">
        A personal, long-lived credential for scripts, CI jobs, or any headless use of the CLI —
        for when there is no browser around to sign in with. Shown once, at creation.
      </p>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="text"
          placeholder="Name this key, e.g. ci-nightly-report"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={creating}
          style={{ flex: 1 }}
        />
        <Button onClick={() => void create()} disabled={!name.trim()} busy={creating}>
          {creating ? 'Creating…' : 'New key'}
        </Button>
      </div>

      {error && <p className="error">{error}</p>}

      {rows === null && <p className="muted small">Loading…</p>}

      {rows !== null && rows.length === 0 && (
        <p className="muted small">You have no API keys for this organization yet.</p>
      )}

      {rows !== null && rows.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {rows.map((k) => (
            <li key={k.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                <div>
                  <strong>{k.name}</strong> <code className="muted small">…{k.lastFour}</code>
                </div>
                <div className="muted small">
                  {k.revokedAt
                    ? `revoked ${new Date(k.revokedAt).toLocaleString()}`
                    : k.lastUsedAt
                      ? `last used ${new Date(k.lastUsedAt).toLocaleString()}`
                      : 'never used'}
                </div>
              </div>
              {!k.revokedAt && (
                <ConfirmAction
                  label="Revoke"
                  confirmLabel="Revoke key"
                  consequence="Scripts using it stop working immediately."
                  onConfirm={() => revoke(k.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {revealedKey && (
        <Modal title="Your new API key" onClose={() => setRevealedKey(null)} width={480}>
          <p>
            Copy this now — <strong>it will not be shown again</strong>. If you lose it, revoke it
            here and create a new one.
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <code style={{ flex: 1, overflowX: 'auto' }}>{revealedKey}</code>
            <button
              type="button"
              className="link"
              onClick={() => {
                void navigator.clipboard?.writeText(revealedKey);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setRevealedKey(null)}>Done</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
