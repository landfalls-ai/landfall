// ArchitectureDetailPanel: the ONE side panel of the Architecture page
// (specs/20261018-ui-overhaul, T075, FR-029). Selecting a resource or a dependency,
// in the Graph or in the List, opens it. It holds, top to bottom: what the thing is
// (type, known or assumed, confirmed or not), for an administrator Edit and Delete
// (Delete keeps its "Confirm delete" step), why incident memory believes it (the
// incident memory's own `ArchitectureWhyPanel`: quoted findings, connections, history),
// and its sources. The "from: a document since removed" provenance that printed
// under every row in monospace is the Sources list here, in plain words.
//
// `ArchitectureWhyPanel` was built as a wide card with its own header and a three
// column grid. Inside a panel the page's CSS (architecture-map.css, `.am-panel`)
// hides that header, the foot line and "Known from" (this panel's Sources covers
// it) and lays the rest out in one column; the markup of that component is not
// touched.
import React, { useState } from 'react';
import { Button, Field } from '@landfall/warroom-ui';
import { ConfirmAction } from '../shared/ConfirmAction';
import { exactTime, relativeTime } from '../shared/relativeTime';
import { ExactTimeSr } from '../shared/ExactTimeSr';
import type {
  ArchitectureElementType,
  ArchitectureElementView,
  ArchitectureExternalKind,
  ArchitecturePictureView,
  ArchitectureRelationshipView,
  PictureEdge,
  PictureNode,
} from '../../api';
import { ArchitectureWhyPanel, AssumedPill, originLabel, type PictureSelectionTarget, type WhyConnection, type WhyPreview } from '../grandbo/ArchitectureWhyPanel';
import { PICTURE_TYPE_LABEL, pictureType } from '../grandbo/architectureLayout';
import { ELEMENT_TYPE_LABEL } from './ArchitectureListView';

export interface SelectionDescription {
  kind: PictureSelectionTarget['kind'];
  title: string;
  element?: ArchitectureElementView;
  relationship?: ArchitectureRelationshipView;
  node?: PictureNode;
  edge?: PictureEdge;
  preview?: WhyPreview;
  dependsOn: WhyConnection[];
  usedBy: WhyConnection[];
}

/**
 * What the panel knows about a selection from the lists the page already holds:
 * its title, the matching element or relationship (for Edit, Delete and the
 * sources), and the resources on either side. Pure, so it is tested as a string.
 */
export function describeSelection(
  picture: ArchitecturePictureView,
  elements: readonly ArchitectureElementView[],
  relationships: readonly ArchitectureRelationshipView[],
  selection: PictureSelectionTarget,
): SelectionDescription {
  const nodeById = new Map(picture.nodes.map((n) => [n.id, n]));
  const titleOf = (id: string): string => nodeById.get(id)?.title ?? elements.find((e) => e.id === id)?.title ?? 'A resource';
  const asConnection = (id: string): WhyConnection | null => {
    const n = nodeById.get(id);
    return n ? { id: n.id, title: n.title, type: pictureType(n.type), assumed: n.assumed } : null;
  };
  const pick = (ids: string[]): WhyConnection[] =>
    [...new Set(ids)]
      .map(asConnection)
      .filter((c): c is WhyConnection => c !== null)
      .sort((a, b) => a.title.localeCompare(b.title));

  if (selection.kind === 'element') {
    const node = nodeById.get(selection.id);
    const element = elements.find((e) => e.id === selection.id);
    return {
      kind: 'element',
      title: element?.title ?? node?.title ?? 'A resource',
      element,
      node,
      preview: node ? { title: node.title, type: node.type, assumed: node.assumed } : element ? { title: element.title, type: element.elementType, assumed: false } : undefined,
      dependsOn: pick(picture.edges.filter((e) => e.from === selection.id).map((e) => e.to)),
      usedBy: pick(picture.edges.filter((e) => e.to === selection.id).map((e) => e.from)),
    };
  }
  const edge = picture.edges.find((e) => e.id === selection.id);
  const relationship = relationships.find((r) => r.id === selection.id);
  const from = edge?.from ?? relationship?.fromElementId;
  const to = edge?.to ?? relationship?.toElementId;
  const title = from && to ? `${titleOf(from)} depends on ${titleOf(to)}` : 'A dependency';
  return {
    kind: 'relationship',
    title,
    relationship,
    edge,
    preview: { title, assumed: edge?.assumed ?? false },
    dependsOn: to ? pick([to]) : [],
    usedBy: from ? pick([from]) : [],
  };
}

/**
 * The Sources list: the documents behind it (an id that no longer resolves is "a
 * document since removed"), then the other places it was learned from (a cloud
 * account, an incident). Nothing at all means a person added it.
 */
export function sourceLines(sourceTitles: readonly string[], origins: readonly string[] = []): string[] {
  const lines: string[] = [...sourceTitles];
  for (const origin of origins) {
    // Documents and connected integrations are already listed by name above.
    if (['document', 'upload', 'derived'].includes(origin) && sourceTitles.length > 0) continue;
    if (origin === 'manual') continue;
    const label = originLabel(origin);
    if (!lines.includes(label)) lines.push(label);
  }
  if (lines.length === 0) return ['Added by hand'];
  return lines;
}

export function ElementEditForm({
  element,
  onSave,
  onCancel,
  busy,
}: {
  element: ArchitectureElementView;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
  busy: boolean;
}): React.ReactElement {
  const [title, setTitle] = useState(element.title);
  const [summary, setSummary] = useState(element.summary);
  const [confidence, setConfidence] = useState(element.confidence);
  const [externalKind, setExternalKind] = useState<ArchitectureExternalKind | ''>(element.externalKind ?? '');

  return (
    <div className="am-form" data-testid="architecture-edit-form">
      <Field label="Title">
        <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
      </Field>
      <Field label="Summary">
        <textarea value={summary} onChange={(e) => setSummary(e.target.value)} disabled={busy} rows={3} />
      </Field>
      <Field label="Status">
        <select value={confidence} onChange={(e) => setConfidence(e.target.value as typeof confidence)} disabled={busy}>
          <option value="established">Confirmed</option>
          <option value="unconfirmed">Unconfirmed</option>
        </select>
      </Field>
      {element.elementType === 'external_dependency' && (
        <Field label="External kind">
          <select value={externalKind} onChange={(e) => setExternalKind(e.target.value as ArchitectureExternalKind | '')} disabled={busy}>
            <option value="">Not set</option>
            <option value="managed">Managed</option>
            <option value="saas">SaaS</option>
          </select>
        </Field>
      )}
      <div className="am-form-actions">
        <Button
          variant="primary"
          small
          disabled={!title.trim()}
          busy={busy}
          onClick={() =>
            onSave({
              title: title.trim(),
              summary: summary.trim(),
              confidence,
              ...(element.elementType === 'external_dependency' ? { externalKind: externalKind || null } : {}),
            })
          }
        >
          Save
        </Button>
        <Button variant="ghost" small disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export interface ArchitectureDetailPanelProps {
  slug: string;
  isAdmin: boolean;
  selection: PictureSelectionTarget;
  description: SelectionDescription;
  /** Titles of the documents behind the element or dependency (a removed one reads "a document since removed"). */
  sourceTitles: string[];
  busy: boolean;
  onSelect: (target: PictureSelectionTarget) => void;
  onSave: (elementId: string, patch: Record<string, unknown>) => Promise<void>;
  onDelete: (target: PictureSelectionTarget) => Promise<void>;
  /** Start in the edit form (string-render tests). */
  initiallyEditing?: boolean;
}

export function ArchitectureDetailPanel({
  slug,
  isAdmin,
  selection,
  description,
  sourceTitles,
  busy,
  onSelect,
  onSave,
  onDelete,
  initiallyEditing = false,
}: ArchitectureDetailPanelProps): React.ReactElement {
  const [editing, setEditing] = useState(initiallyEditing);
  const { element, relationship, node, edge } = description;
  const isElement = description.kind === 'element';
  const confidence = element?.confidence ?? relationship?.confidence;
  const lastObservedAt = element?.lastObservedAt ?? relationship?.lastObservedAt ?? node?.lastObservedAt ?? edge?.lastObservedAt ?? null;
  const humanCorrected = element?.humanCorrected ?? relationship?.humanCorrected ?? node?.humanCorrected ?? false;
  const typeLabel = isElement
    ? element
      ? ELEMENT_TYPE_LABEL[element.elementType as ArchitectureElementType]
      : node
        ? PICTURE_TYPE_LABEL[pictureType(node.type)]
        : 'Resource'
    : 'Dependency';
  const assumed = node?.assumed ?? edge?.assumed ?? false;
  const lines = sourceLines(sourceTitles, node?.origins ?? edge?.origins);

  return (
    <div className="am-panel" data-testid="architecture-panel">
      <div className="am-panel-facts">
        <span className="am-fact">{typeLabel}</span>
        <AssumedPill assumed={assumed} />
        {confidence && <span className="am-fact">{confidence === 'established' ? 'Confirmed' : 'Unconfirmed'}</span>}
        {humanCorrected && (
          <span className="am-fact" title="A person corrected this. Extraction will conflict with it rather than overwrite it.">
            Corrected
          </span>
        )}
        {lastObservedAt && (
          <time className="am-fact am-fact--quiet" dateTime={lastObservedAt} title={exactTime(lastObservedAt)}>
            Seen {relativeTime(lastObservedAt)}
            <ExactTimeSr iso={lastObservedAt} />
          </time>
        )}
      </div>

      {editing && element ? (
        <ElementEditForm
          element={element}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={async (patch) => {
            await onSave(element.id, patch);
            setEditing(false);
          }}
        />
      ) : (
        <>
          {element?.summary && <p className="am-panel-summary">{element.summary}</p>}
          {isAdmin && (element || relationship) && (
            <div className="am-panel-actions">
              {element && (
                <Button variant="outline" small disabled={busy} onClick={() => setEditing(true)}>
                  Edit
                </Button>
              )}
              <ConfirmAction label="Delete" confirmLabel="Confirm delete" disabled={busy} onConfirm={() => onDelete(selection)} />
            </div>
          )}
        </>
      )}

      <ArchitectureWhyPanel
        key={`${selection.kind}:${selection.id}`}
        slug={slug}
        selection={selection}
        preview={description.preview}
        dependsOn={description.dependsOn}
        usedBy={description.usedBy}
        onSelectResource={(id) => onSelect({ kind: 'element', id })}
      />

      <section className="am-panel-sources" aria-label="Sources">
        <h3 className="am-panel-label">Sources</h3>
        <ul className="am-panel-list">
          {lines.map((line, i) => (
            <li key={`${line}:${i}`}>{line}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
