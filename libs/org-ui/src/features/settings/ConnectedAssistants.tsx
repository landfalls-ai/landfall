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
// it is on the consent screen: it is attacker-supplied text in both places. The
// column header says so once, so the rows do not repeat "An app calling itself".
//
// specs/20261018-ui-overhaul (T069, FR-024): one table, grouped by the name an app
// gave itself ("Claude (5)"), with Access and Last used columns and a row menu
// whose Revoke asks first, in a dialog that says it stops working immediately, waits for the call
// and keeps a failure inside itself (`useConfirmedAction`). A successful revoke removes the row
// and its menu button, so focus moves to the next row's button instead of falling to the page
// (`useFocusAfterRemoval`).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  connectorUrlFor,
  listAssistants,
  revokeAssistant,
  type ConnectedAssistant,
} from '@landfall/warroom-ui/src/api/assistants';
import { Button, DataTable, EmptyState, InfoTip, Notice, type DataTableColumn, type MenuItemSpec } from '@landfall/warroom-ui';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../org/apiErrors';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { useConfirmedAction } from '../shared/useConfirmedAction';
import { accessLabel, groupAssistants, lastUsedLabel, scopeLabel, type AssistantRow } from './yourSettingsModel';
import { useFocusAfterRemoval } from './useFocusAfterRemoval';
import './yourSettings.css';

interface Props {
  slug: string;
}

/** The message the revoke dialog shows. Pure, so the consequence is pinned by a test. */
export function revokeAssistantMessage(a: Pick<ConnectedAssistant, 'clientNameAsDeclared'>): string {
  return `Revoke access for ${a.clientNameAsDeclared}? It stops working immediately.`;
}

const COLUMNS: ReadonlyArray<DataTableColumn<AssistantRow>> = [
  {
    id: 'app',
    header: 'Name (self-declared)',
    cell: (row) =>
      row.kind === 'group' ? (
        <span className="ys-group-name" data-testid="assistant-group">
          {row.name} ({row.count})
        </span>
      ) : (
        <span className={row.showName ? 'ys-name' : 'ys-name ys-name--child'}>
          {row.showName ? (
            <span>{row.assistant.clientNameAsDeclared}</span>
          ) : (
            <span className="ds-table-sr">{row.assistant.clientNameAsDeclared}, </span>
          )}
          <span className="ys-name-sub">{scopeLabel(row.assistant)}</span>
        </span>
      ),
  },
  {
    id: 'access',
    header: 'Access',
    priority: 2,
    cell: (row) => (row.kind === 'group' ? row.access : accessLabel(row.assistant.scopes)),
  },
  {
    id: 'used',
    header: 'Last used',
    priority: 2,
    cell: (row) => lastUsedLabel(row.kind === 'group' ? row.lastUsedAt : row.assistant.lastUsedAt),
  },
];

export function ConnectedAssistants({ slug }: Props): React.ReactElement {
  const [rows, setRows] = useState<ConnectedAssistant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<ConnectedAssistant | null>(null);
  // A failed revoke is reported inside the dialog, which stays open, not above a table that may be off-screen.
  const revocation = useConfirmedAction();

  const sectionRef = useRef<HTMLElement>(null);
  const tableRows = useMemo(() => groupAssistants(rows ?? []), [rows]);
  // The rows that have a menu button, in the order they are drawn.
  const menuIds = useMemo(() => tableRows.flatMap((r) => (r.kind === 'item' ? [r.assistant.id] : [])), [tableRows]);
  const refocusAfterRevoke = useFocusAfterRemoval(sectionRef, menuIds, '.ds-table-menu', confirming !== null);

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

  const revoke = (a: ConnectedAssistant): void => {
    void revocation
      .run(async () => {
        await revokeAssistant(a.id);
        await load();
      }, 'Something went wrong.')
      .then((ok) => {
        if (!ok) return;
        refocusAfterRevoke(a.id);
        setConfirming(null);
      });
  };

  const askToRevoke = (a: ConnectedAssistant | null): void => {
    revocation.reset();
    setConfirming(a);
  };

  const url = connectorUrlFor(slug);
  const rowActions = (row: AssistantRow): MenuItemSpec[] =>
    row.kind === 'item' ? [{ id: 'revoke', label: 'Revoke', onSelect: () => askToRevoke(row.assistant) }] : [];

  return (
    // #988: the one card in this tab that did not match every sibling Settings card's `.card` treatment.
    <section className="card ys-card" data-testid="connected-assistants" ref={sectionRef}>
      <div className="ys-field-head">
        <span className="ys-locked-label">Connector URL</span>
        <InfoTip label="How to connect an assistant">Add this URL in Claude, then sign in and approve.</InfoTip>
      </div>
      <div className="ys-url">
        <code>{url}</code>
        <Button
          variant="outline"
          small
          aria-label="Copy connector URL"
          onClick={() => {
            void navigator.clipboard?.writeText(url);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>

      {error && <Notice tone="danger">{error}</Notice>}

      {rows === null && !error && <p className="ys-loading">Loading…</p>}

      {rows !== null && (
        <DataTable
          label="Connected assistants"
          columns={COLUMNS}
          rows={tableRows}
          rowKey={(row) => row.key}
          rowActions={rowActions}
          empty={<EmptyState compact title="No assistants connected" hint="Add the URL above in Claude to connect one." />}
        />
      )}

      {confirming && (
        <ConfirmDialog
          title="Revoke access"
          message={revokeAssistantMessage(confirming)}
          confirmLabel="Revoke access"
          busy={revocation.busy}
          error={revocation.error}
          onConfirm={() => revoke(confirming)}
          onCancel={() => askToRevoke(null)}
        />
      )}
    </section>
  );
}
