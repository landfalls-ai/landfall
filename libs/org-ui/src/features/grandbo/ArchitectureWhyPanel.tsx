// ArchitectureWhyPanel: why incident memory believes a resource exists, or
// that one depends on another (feature 20261002-second-brain-learning-cycle,
// User Story 4, FR-020).
//
// Opened under the Architecture picture, full width, when a person selects a
// resource or a dependency (2026-10-17: it was a narrow column beside the
// picture, too thin to read; it is now a card with an overview, the evidence
// and the history side by side). It says what the thing is, whether incident memory only assumed it from
// incidents or knows it from a cloud account or a document, then each quoted
// finding with its incident and the reasoning drawn from it, then how it
// changed. `ArchitectureWhyView` is pure, for the string-rendered tests.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { handleLinkClick, href } from '../../host';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { getArchitectureElementWhy, getArchitectureRelationshipWhy, type ArchitectureWhy, type ArchitectureWhyEvidence } from '../../api';
import { IncidentLink } from './BeliefWhyPanel';
import { friendlyDate } from './belief';
import { PICTURE_TYPE_LABEL, pictureType } from './architectureLayout';
import { LegendGlyph } from './ArchitectureGlyph';
import type { PictureNodeType } from '../../api';

export interface PictureSelectionTarget {
  kind: 'element' | 'relationship';
  id: string;
}

/** What the panel can say at once, from the picture, before the why arrives. */
export interface WhyPreview {
  title: string;
  /** An element's type; absent for a dependency. */
  type?: string;
  assumed: boolean;
}

const ORIGIN_LABEL: Record<string, string> = {
  aws: 'Cloud account (AWS)',
  azure: 'Cloud account (Azure)',
  gcp: 'Cloud account (Google Cloud)',
  document: 'Document',
  upload: 'Document',
  derived: 'Connected integration',
  incident: 'Incident',
  manual: 'Added by a person',
};

export function originLabel(origin: string): string {
  return ORIGIN_LABEL[origin] ?? origin.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** An architecture history row's kind in words: the last part of its type, spelled out. */
export function architectureHistoryLabel(type: string): string {
  const last = type.split('.').pop() ?? type;
  const words = last.replace(/[_-]+/g, ' ').trim();
  return words ? words.replace(/^./, (c) => c.toUpperCase()) : 'Changed';
}

/** What one incident showed: the reasoning drawn from it, once, and every finding quoted for it. */
export interface EvidenceGroup {
  incidentId: string;
  incidentDisplayId: string | null;
  incidentTitle: string | null;
  reasoning: string;
  /** The newest quote's time: what the groups are ordered by. */
  at: string;
  quotes: Array<{ seq: number; quote: string; at: string }>;
}

/**
 * The server sends one evidence row per quote, and every row of one
 * observation carries the same reasoning. Printed row by row, the panel said
 * the same sentence above each quote. Rows are grouped by incident and
 * reasoning: the reasoning once, its quotes beneath in timeline order, and the
 * groups newest incident first.
 */
export function groupEvidence(evidence: readonly ArchitectureWhyEvidence[]): EvidenceGroup[] {
  const groups = new Map<string, EvidenceGroup>();
  for (const ev of evidence) {
    const reasoning = (ev.reasoning ?? '').trim();
    const key = `${ev.incidentId}\u0000${reasoning}`;
    let group = groups.get(key);
    if (!group) {
      group = { incidentId: ev.incidentId, incidentDisplayId: ev.incidentDisplayId, incidentTitle: ev.incidentTitle, reasoning, at: ev.at, quotes: [] };
      groups.set(key, group);
    }
    // The same quote sent twice is one quote.
    if (!group.quotes.some((q) => q.seq === ev.seq && q.quote === ev.quote)) group.quotes.push({ seq: ev.seq, quote: ev.quote, at: ev.at });
    if (ev.at.localeCompare(group.at) > 0) group.at = ev.at;
  }
  const out = [...groups.values()];
  for (const g of out) g.quotes.sort((a, b) => a.seq - b.seq || a.at.localeCompare(b.at));
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.incidentId.localeCompare(b.incidentId) || a.reasoning.localeCompare(b.reasoning));
}

/** A resource the selection connects to, as the picture knows it. */
export interface WhyConnection {
  id: string;
  title: string;
  type: PictureNodeType;
  assumed: boolean;
}

/** One list of connected resources; each opens its own details. */
function ConnectionList({ label, empty, items, onSelect }: { label: string; empty: string; items: WhyConnection[]; onSelect?: (id: string) => void }): React.ReactElement {
  return (
    <div className="sb-arch-conn">
      <h3 className="sb-why-heading">{label}</h3>
      {items.length === 0 ? (
        <p className="sb-note">{empty}</p>
      ) : (
        <ul className="sb-arch-conn-list">
          {items.map((c) => (
            <li key={c.id}>
              <button type="button" className={`sb-arch-conn-chip${c.assumed ? ' sb-arch-conn-chip--assumed' : ''}`} onClick={() => onSelect?.(c.id)} disabled={!onSelect}>
                <LegendGlyph type={c.type} size={12} />
                {c.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A quoted finding longer than this shows its first four lines and a button for the rest. */
export const QUOTE_CLAMP_CHARS = 280;

/**
 * One quoted finding. A long one is clamped to four lines with CSS, so the whole quote stays in the page
 * (find in page, a screen reader, the tests) and the button only changes how much is shown.
 */
export function EvidenceQuote({ quote }: { quote: string }): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const long = quote.length > QUOTE_CLAMP_CHARS;
  return (
    <>
      <blockquote className={long && !open ? 'sb-quote-clamped' : undefined}>“{quote}”</blockquote>
      {long && (
        <button type="button" className="sb-link sb-link--button sb-quote-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Show the whole finding'}
        </button>
      )}
    </>
  );
}

export const ASSUMED_NOTE ='Incident memory assumed this from what incidents showed. No cloud account or document confirms it yet.';
export const KNOWN_NOTE = 'Known from a cloud account or a document. Incidents that showed it are added as evidence.';

export function AssumedPill({ assumed }: { assumed: boolean }): React.ReactElement {
  return assumed ? (
    <span className="sb-pill sb-pill--seedling" title={ASSUMED_NOTE}>
      Assumed from incidents
    </span>
  ) : (
    <span className="sb-pill sb-pill--growing" title={KNOWN_NOTE}>
      Known
    </span>
  );
}

export interface ArchitectureWhyViewProps {
  slug: string;
  selection: PictureSelectionTarget;
  preview?: WhyPreview;
  why?: ArchitectureWhy;
  isLoading?: boolean;
  error?: unknown;
  /** What the selected resource depends on (for a dependency: its far end). */
  dependsOn?: WhyConnection[];
  /** What depends on the selected resource (for a dependency: its near end). */
  usedBy?: WhyConnection[];
  onSelectResource?: (id: string) => void;
  onClose?: () => void;
}

export function ArchitectureWhyView({
  slug,
  selection,
  preview,
  why,
  isLoading = false,
  error,
  dependsOn,
  usedBy,
  onSelectResource,
  onClose,
}: ArchitectureWhyViewProps): React.ReactElement {
  const target = why?.target;
  const isRelationship = (target?.kind ?? selection.kind) === 'relationship';
  const title =
    target && isRelationship && target.fromTitle && target.toTitle
      ? `${target.fromTitle} depends on ${target.toTitle}`
      : (target?.title ?? preview?.title ?? (isRelationship ? 'A dependency' : 'A resource'));
  const assumed = target?.assumed ?? preview?.assumed ?? false;
  const type = target?.type ?? preview?.type;
  const toMap = href.architecture(slug);
  const evidence = why ? groupEvidence(why.evidence) : [];
  const history = why ? [...why.history].sort((a, b) => b.at.localeCompare(a.at)) : [];

  const kindLabel = isRelationship ? 'Dependency' : type ? PICTURE_TYPE_LABEL[pictureType(type)] : 'Resource';
  const showConnections = dependsOn !== undefined || usedBy !== undefined;

  return (
    <div className="sb-why sb-arch-detail" data-testid="architecture-why">
      <div className="sb-arch-detail-head">
        <span className={`sb-arch-detail-icon${isRelationship ? '' : ` sb-arch-tone--${pictureType(type ?? 'component')}`}`} aria-hidden="true">
          {isRelationship ? (
            <svg width={18} height={18} viewBox="0 0 18 18">
              <path className="sb-arch-glyph" d="M2 9 H15 M11 5 L15 9 L11 13" />
            </svg>
          ) : (
            <LegendGlyph type={pictureType(type ?? 'component')} size={18} />
          )}
        </span>
        <header className="sb-why-claim">
          <h2 className="sb-why-title">{title}</h2>
          {target?.summary && <p className="sb-why-summary">{target.summary}</p>}
          <div className="sb-why-pills">
            <span className="sb-pill sb-pill--lens">{kindLabel}</span>
            <AssumedPill assumed={assumed} />
            {target?.humanCorrected && (
              <span className="sb-pill" title="Learning never changes a resource a person has corrected.">
                corrected by a person
              </span>
            )}
          </div>
        </header>
        {onClose && (
          <button type="button" className="sb-arch-detail-close" onClick={onClose} aria-label="Close the details">
            <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3 3 L11 11 M11 3 L3 11" />
            </svg>
          </button>
        )}
      </div>

      <div className="sb-arch-detail-grid">
        <div className="sb-arch-detail-col">
          <p className="sb-note">{assumed ? ASSUMED_NOTE : KNOWN_NOTE}</p>
          {showConnections && (
            <section className="sb-why-section" aria-label="Connections">
              <ConnectionList
                label="Depends on"
                empty="No dependency known yet."
                items={dependsOn ?? []}
                onSelect={onSelectResource}
              />
              <ConnectionList label={isRelationship ? 'From' : 'Used by'} empty="Nothing known depends on it yet." items={usedBy ?? []} onSelect={onSelectResource} />
            </section>
          )}
          {why && why.sources.length > 0 && (
            <section className="sb-why-section" aria-label="Known from">
              <h3 className="sb-why-heading">Known from</h3>
              <ul className="sb-rows">
                {why.sources.map((s, i) => (
                  <li key={`${s.origin}:${s.label}:${i}`}>
                    <b>{s.label || originLabel(s.origin)}</b>
                    <span className="sb-row-reason">{[s.label ? originLabel(s.origin) : '', friendlyDate(s.addedAt) ? `added ${friendlyDate(s.addedAt)}` : ''].filter(Boolean).join(', ')}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {isLoading ? (
          <div className="sb-arch-detail-col sb-arch-detail-col--wide">
            <SkeletonLines count={3} />
          </div>
        ) : error ? (
          <div className="sb-arch-detail-col sb-arch-detail-col--wide">
            <ApiErrorNotice error={error} fallback="Could not load why incident memory believes this." what="this part of the picture" />
          </div>
        ) : why ? (
          <>
            <section className="sb-why-section sb-arch-detail-col sb-arch-detail-col--wide" aria-label="Why incident memory believes this">
              <h3 className="sb-why-heading">Why incident memory believes this</h3>
              {evidence.length === 0 ? (
                <p className="sb-note">{assumed ? 'No quoted finding is on record for this assumption.' : 'No incident has shown this yet. It is known from its sources.'}</p>
              ) : (
                <ul className="sb-quotes sb-arch-evidence">
                  {evidence.map((group) => (
                    <li key={`${group.incidentId}:${group.reasoning}`} className="sb-arch-evidence-card" data-testid="evidence-group">
                      {group.reasoning && <p className="sb-why-reasoning">{group.reasoning}</p>}
                      <figure className="sb-quote">
                        {group.quotes.map((q) => (
                          <EvidenceQuote key={`${q.seq}:${q.quote}`} quote={q.quote} />
                        ))}
                        <figcaption className="sb-quote-meta">
                          <IncidentLink slug={slug} incidentId={group.incidentId} displayId={group.incidentDisplayId} title={group.incidentTitle} />
                          {friendlyDate(group.at) && <time dateTime={group.at}>{friendlyDate(group.at)}</time>}
                        </figcaption>
                      </figure>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="sb-why-section sb-arch-detail-col" aria-label="How it changed">
              <h3 className="sb-why-heading">How it changed</h3>
              {history.length === 0 ? (
                <p className="sb-note">No history on record.</p>
              ) : (
                <ol className="sb-timeline">
                  {history.map((h, i) => (
                    <li key={`${h.at}:${h.type}:${i}`}>
                      <div className="sb-timeline-head">
                        <b>{architectureHistoryLabel(h.type)}</b>
                        {friendlyDate(h.at) && <time dateTime={h.at}>{friendlyDate(h.at)}</time>}
                      </div>
                      {h.summary && <p className="sb-timeline-text">{h.summary}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        ) : null}
      </div>

      <p className="sb-note sb-arch-detail-foot">
        To correct it, open the{' '}
        <a className="sb-link" href={toMap} onClick={(e) => handleLinkClick(e, toMap)}>
          architecture map
        </a>
        . Learning never changes what a person has corrected.
      </p>
    </div>
  );
}

/** Loads the why for the selected resource or dependency and draws {@link ArchitectureWhyView}. */
export function ArchitectureWhyPanel({
  slug,
  selection,
  preview,
  ...rest
}: { slug: string; selection: PictureSelectionTarget; preview?: WhyPreview } & Pick<ArchitectureWhyViewProps, 'dependsOn' | 'usedBy' | 'onSelectResource' | 'onClose'>): React.ReactElement {
  const { data, isLoading, error } = useQuery({
    queryKey: ['architecture-why', slug, selection.kind, selection.id],
    queryFn: () => (selection.kind === 'element' ? getArchitectureElementWhy(slug, selection.id) : getArchitectureRelationshipWhy(slug, selection.id)),
  });
  return <ArchitectureWhyView slug={slug} selection={selection} preview={preview} why={data} isLoading={isLoading} error={error} {...rest} />;
}
