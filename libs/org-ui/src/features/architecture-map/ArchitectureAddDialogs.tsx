// The two "Add" dialogs of the Architecture page (specs/20261018-ui-overhaul,
// T075): Add element and Add relationship. They were forms that opened inline
// above the lists; now the toolbar's one primary Add menu opens them as dialogs, so
// the lists do not move. Same fields, same calls as before.
import React, { useState } from 'react';
import { Button, Field, Modal } from '@landfall/warroom-ui';
import { humanizeApiError } from '../org/apiErrors';
import type { ArchitectureElementType, ArchitectureElementView } from '../../api';
import { ELEMENT_TYPE_LABEL } from './ArchitectureListView';

export function AddElementDialog({
  busy,
  onCreate,
  onClose,
}: {
  busy: boolean;
  onCreate: (input: { elementType: ArchitectureElementType; elementKey: string; title: string; summary: string }) => Promise<void>;
  onClose: () => void;
}): React.ReactElement {
  const [elementType, setElementType] = useState<ArchitectureElementType>('service');
  const [elementKey, setElementKey] = useState('');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <Modal title="Add an element" onClose={onClose} width={460}>
      <div className="am-form">
        <Field label="Type">
          <select value={elementType} onChange={(e) => setElementType(e.target.value as ArchitectureElementType)} disabled={busy}>
            {Object.entries(ELEMENT_TYPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Key">
          <input value={elementKey} onChange={(e) => setElementKey(e.target.value)} disabled={busy} placeholder="checkout-service" />
        </Field>
        <Field label="Title">
          <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} placeholder="Checkout service" />
        </Field>
        <Field label="Summary">
          <textarea value={summary} onChange={(e) => setSummary(e.target.value)} disabled={busy} rows={2} />
        </Field>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="am-form-actions am-form-actions--end">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!elementKey.trim() || !title.trim()}
            busy={busy}
            onClick={async () => {
              setError(null);
              try {
                await onCreate({ elementType, elementKey: elementKey.trim(), title: title.trim(), summary: summary.trim() });
                onClose();
              } catch (e) {
                setError(humanizeApiError(e, 'Could not add the element.'));
              }
            }}
          >
            Add element
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function AddRelationshipDialog({
  elements,
  busy,
  onCreate,
  onClose,
}: {
  elements: readonly ArchitectureElementView[];
  busy: boolean;
  onCreate: (input: { fromElementId: string; toElementId: string }) => Promise<void>;
  onClose: () => void;
}): React.ReactElement {
  const [fromElementId, setFromElementId] = useState('');
  const [toElementId, setToElementId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const options = [...elements].sort((a, b) => a.title.localeCompare(b.title));
  const choose = (value: string, set: (v: string) => void): React.ReactElement => (
    <select value={value} onChange={(e) => set(e.target.value)} disabled={busy}>
      <option value="">Choose an element</option>
      {options.map((e) => (
        <option key={e.id} value={e.id}>
          {e.title}
        </option>
      ))}
    </select>
  );

  return (
    <Modal title="Add a relationship" onClose={onClose} width={460}>
      <div className="am-form">
        <Field label="This element">{choose(fromElementId, setFromElementId)}</Field>
        <Field label="Depends on">{choose(toElementId, setToElementId)}</Field>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="am-form-actions am-form-actions--end">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!fromElementId || !toElementId || fromElementId === toElementId}
            busy={busy}
            onClick={async () => {
              setError(null);
              try {
                await onCreate({ fromElementId, toElementId });
                onClose();
              } catch (e) {
                setError(humanizeApiError(e, 'Could not add the relationship.'));
              }
            }}
          >
            Add relationship
          </Button>
        </div>
      </div>
    </Modal>
  );
}
