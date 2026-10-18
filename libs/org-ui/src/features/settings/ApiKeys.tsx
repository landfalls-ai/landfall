// ApiKeys — mint and revoke personal CLI/API keys (feature 103, FR-002-FR-006).
//
// Mirrors ConnectedAssistants.tsx's list/action layout (its own closest
// precedent: a personal, per-user credential list living on this same
// Security page, reachable by any member — not admin-gated). The one thing
// this component adds that ConnectedAssistants doesn't need: a key's full
// value exists for exactly one response (FR-003), so creation surfaces it in
// a dismiss-once modal rather than folding straight into the list.
//
// specs/20261018-ui-overhaul (T069, FR-024): the input has a real "Key name" label
// and the button is "New key"; the keys are a table (Name, Last four, Last used)
// with a row menu whose Revoke asks first; revoked keys stay out of the list
// until "Show revoked" is on. The revoke question waits for the call and keeps a failure inside the
// dialog (`useConfirmedAction`). A successful revoke removes the row's menu button, so focus moves
// to the next row's button instead of falling to the page (`useFocusAfterRemoval`).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApiKey, listApiKeys, revokeApiKey, type ApiKeySummary } from '../../api/apiKeys';
import { humanizeApiError } from '../org/apiErrors';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  Field,
  InfoTip,
  Modal,
  Notice,
  Toggle,
  type DataTableColumn,
  type MenuItemSpec,
} from '@landfall/warroom-ui';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { useConfirmedAction } from '../shared/useConfirmedAction';
import { lastUsedLabel, revokedCount, visibleKeys } from './yourSettingsModel';
import { useFocusAfterRemoval } from './useFocusAfterRemoval';
import './yourSettings.css';

interface Props {
  slug: string;
}

/** The message the revoke dialog shows. Pure, so the consequence is pinned by a test. */
export function revokeKeyMessage(k: Pick<ApiKeySummary, 'name'>): string {
  return `Revoke ${k.name}? Scripts using it stop working immediately.`;
}

const COLUMNS: ReadonlyArray<DataTableColumn<ApiKeySummary>> = [
  {
    id: 'name',
    header: 'Name',
    cell: (k) => (
      <span className="ys-keyname">
        <span>{k.name}</span>
        {k.revokedAt && (
          <Badge small tone="neutral">
            Revoked
          </Badge>
        )}
      </span>
    ),
  },
  {
    id: 'last4',
    header: 'Last four',
    priority: 2,
    cell: (k) => <code className="ys-last4">…{k.lastFour}</code>,
  },
  {
    id: 'used',
    header: 'Last used',
    priority: 2,
    cell: (k) => lastUsedLabel(k.lastUsedAt),
  },
];

/** The one place a key's full value is shown. Dismiss-once: it is gone after Done. */
export function NewKeyDialog({ value, onClose }: { value: string; onClose: () => void }): React.ReactElement {
  const [copied, setCopied] = useState(false);
  return (
    <Modal title="Your new API key" onClose={onClose} width={480}>
      <p className="ys-reveal-text">
        Copy this now: <strong>it will not be shown again</strong>. If you lose it, revoke it here and create a new one.
      </p>
      <div className="ys-url">
        <code>{value}</code>
        <Button
          variant="outline"
          small
          aria-label="Copy API key"
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <div className="ys-actions">
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

export function ApiKeys({ slug }: Props): React.ReactElement {
  const [rows, setRows] = useState<ApiKeySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);
  const [confirming, setConfirming] = useState<ApiKeySummary | null>(null);
  // A failed revoke is reported inside the dialog, which stays open, not above a table that may be off-screen.
  const revocation = useConfirmedAction();

  const sectionRef = useRef<HTMLElement>(null);
  const shown = useMemo(() => visibleKeys(rows ?? [], showRevoked), [rows, showRevoked]);
  // The rows that have a menu button (a revoked key has none), in the order they are drawn.
  const menuIds = useMemo(() => shown.filter((k) => !k.revokedAt).map((k) => k.id), [shown]);
  const refocusAfterRevoke = useFocusAfterRemoval(sectionRef, menuIds, '.ds-table-menu', confirming !== null);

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

  const revoke = (k: ApiKeySummary): void => {
    void revocation
      .run(async () => {
        await revokeApiKey(slug, k.id);
        await load();
      }, 'Something went wrong.')
      .then((ok) => {
        if (!ok) return;
        refocusAfterRevoke(k.id);
        setConfirming(null);
      });
  };

  const askToRevoke = (k: ApiKeySummary | null): void => {
    revocation.reset();
    setConfirming(k);
  };

  const hidden = rows ? revokedCount(rows) : 0;
  const rowActions = (k: ApiKeySummary): MenuItemSpec[] =>
    k.revokedAt ? [] : [{ id: 'revoke', label: 'Revoke', onSelect: () => askToRevoke(k) }];

  return (
    <section className="card ys-card" data-testid="api-keys" ref={sectionRef}>
      <form
        className="ys-newkey"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <Field label="Key name" info={<InfoTip label="About API keys">Personal long-lived key for scripts and CI.</InfoTip>}>
          <input
            type="text"
            className="ds-input"
            placeholder="e.g. ci-nightly-report"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={creating}
          />
        </Field>
        <Button variant="primary" type="submit" busy={creating} disabled={!name.trim()}>
          {creating ? 'Creating…' : 'New key'}
        </Button>
      </form>

      {error && <Notice tone="danger">{error}</Notice>}

      {rows === null && !error && <p className="ys-loading">Loading…</p>}

      {rows !== null && (
        <>
          {hidden > 0 && (
            <div className="ys-toggle-row">
              <Toggle id="api-keys-show-revoked" checked={showRevoked} onChange={setShowRevoked} />
              <label htmlFor="api-keys-show-revoked">{`Show revoked (${hidden})`}</label>
            </div>
          )}
          <DataTable
            label="API keys"
            columns={COLUMNS}
            rows={shown}
            rowKey={(k) => k.id}
            rowActions={rowActions}
            empty={<EmptyState compact title="No API keys yet" />}
          />
        </>
      )}

      {confirming && (
        <ConfirmDialog
          title="Revoke API key"
          message={revokeKeyMessage(confirming)}
          confirmLabel="Revoke key"
          busy={revocation.busy}
          error={revocation.error}
          onConfirm={() => revoke(confirming)}
          onCancel={() => askToRevoke(null)}
        />
      )}

      {revealedKey && <NewKeyDialog value={revealedKey} onClose={() => setRevealedKey(null)} />}
    </section>
  );
}
