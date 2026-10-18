// ConfirmDialog — the question asked before something is taken away from a row's
// menu (specs/20261018-ui-overhaul, FR-024): revoking a connected assistant or an
// API key, deleting a routing rule. A row's action menu has no room for the
// inline two-step `ConfirmAction` uses, so the menu item opens this instead. The
// consequence is one visible sentence in the dialog, never a tooltip. Cancel is
// first and the destructive button is the only one in the danger colour. The same
// dialog carries an approval's confirmation (On-call auto-paging, T059) with a
// `primary` confirm button, since approving is not a loss.
//
// A failure stays in the dialog: the caller keeps it open and passes the message
// as `error`, so it shows beside the button that was pressed rather than above a
// table that may be off-screen. While `busy` neither Esc nor a click on the scrim
// closes it, as Cancel is disabled then too. The dialog is described by its
// message, so a screen reader hears the consequence with the title.
import React from 'react';
import { Button, Modal, Notice } from '@landfall/warroom-ui';
import './confirm.css';

const noop = (): void => undefined;

interface ConfirmDialogProps {
  title: string;
  /** What will happen, including its consequence: "Revoke Claude? It stops working immediately." Several paragraphs when it is longer than a line or two. */
  message: string | readonly string[];
  /** The confirming button, naming what happens: "Revoke access", "Approve auto-paging". */
  confirmLabel: string;
  /** `danger` (default) when something is lost; `primary` for an approval. */
  confirmVariant?: 'danger' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** Why the last attempt failed. The caller keeps the dialog open and clears this when it tries again. */
  error?: string | null;
}

export function ConfirmDialog({ title, message, confirmLabel, confirmVariant = 'danger', onConfirm, onCancel, busy = false, error = null }: ConfirmDialogProps): React.ReactElement {
  const messageId = React.useId();
  const messageRef = React.useRef<HTMLDivElement>(null);
  // `Modal` (Radix) points `aria-describedby` at a description element it does not render, so the
  // consequence is not read. Point the dialog at this message instead; undone on unmount.
  React.useEffect(() => {
    const dialog = messageRef.current?.closest?.('[role="dialog"]');
    if (!dialog) return undefined;
    const before = dialog.getAttribute('aria-describedby');
    dialog.setAttribute('aria-describedby', messageId);
    return () => {
      if (before === null) dialog.removeAttribute('aria-describedby');
      else dialog.setAttribute('aria-describedby', before);
    };
  }, [messageId]);

  return (
    <Modal title={title} onClose={busy ? noop : onCancel} width={420}>
      <div id={messageId} ref={messageRef} data-testid="confirm-message">
        {(typeof message === 'string' ? [message] : message).map((paragraph) => (
          <p key={paragraph} className="cd-message">
            {paragraph}
          </p>
        ))}
      </div>
      {error && (
        <div className="cd-error">
          <Notice tone="danger">{error}</Notice>
        </div>
      )}
      <div className="cd-actions">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant={confirmVariant} onClick={onConfirm} busy={busy}>
          {busy ? 'Working…' : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
