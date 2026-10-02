// ArchitectureWhyPanel: why the second brain believes a resource exists, or
// that one depends on another (feature 20261002-second-brain-learning-cycle,
// User Story 4, FR-020).
//
// Opened beside the Architecture picture when a person selects a resource or a
// dependency. It says what the thing is, whether the brain only assumed it from
// incidents or knows it from a cloud account or a document, then each quoted
// finding with its incident and the reasoning drawn from it, then how it
// changed. `ArchitectureWhyView` is pure, for the string-rendered tests.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { handleLinkClick, href } from '../../host';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { getArchitectureElementWhy, getArchitectureRelationshipWhy, type ArchitectureWhy } from '../../api';
import { IncidentLink } from './BeliefWhyPanel';
import { friendlyDate } from './belief';
import { PICTURE_TYPE_LABEL, pictureType } from './architectureLayout';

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

export const ASSUMED_NOTE = 'The brain assumed this from what incidents showed. No cloud account or document confirms it yet.';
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
}

export function ArchitectureWhyView({ slug, selection, preview, why, isLoading = false, error }: ArchitectureWhyViewProps): React.ReactElement {
  const target = why?.target;
  const isRelationship = (target?.kind ?? selection.kind) === 'relationship';
  const title =
    target && isRelationship && target.fromTitle && target.toTitle
      ? `${target.fromTitle} depends on ${target.toTitle}`
      : (target?.title ?? preview?.title ?? (isRelationship ? 'A dependency' : 'A resource'));
  const assumed = target?.assumed ?? preview?.assumed ?? false;
  const type = target?.type ?? preview?.type;
  const toMap = href.architecture(slug);
  const evidence = why ? [...why.evidence].sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq) : [];
  const history = why ? [...why.history].sort((a, b) => b.at.localeCompare(a.at)) : [];

  return (
    <div className="sb-why" data-testid="architecture-why">
      <header className="sb-why-claim">
        <h2 className="sb-why-title">{title}</h2>
        {target?.summary && <p className="sb-why-summary">{target.summary}</p>}
      </header>
      <div className="sb-why-pills">
        <span className="sb-pill sb-pill--lens">{isRelationship ? 'Dependency' : type ? PICTURE_TYPE_LABEL[pictureType(type)] : 'Resource'}</span>
        <AssumedPill assumed={assumed} />
        {target?.humanCorrected && (
          <span className="sb-pill" title="Learning never changes a resource a person has corrected.">
            corrected by a person
          </span>
        )}
      </div>
      <p className="sb-note">{assumed ? ASSUMED_NOTE : KNOWN_NOTE}</p>

      {isLoading ? (
        <SkeletonLines count={3} />
      ) : error ? (
        <ApiErrorNotice error={error} fallback="Could not load why the brain believes this." what="this part of the picture" />
      ) : why ? (
        <>
          {why.sources.length > 0 && (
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

          <section className="sb-why-section" aria-label="Why the brain believes this">
            <h3 className="sb-why-heading">Why the brain believes this</h3>
            {evidence.length === 0 ? (
              <p className="sb-note">{assumed ? 'No quoted finding is on record for this assumption.' : 'No incident has shown this yet. It is known from its sources.'}</p>
            ) : (
              <ul className="sb-quotes">
                {evidence.map((ev) => (
                  <li key={`${ev.incidentId}:${ev.seq}`}>
                    {ev.reasoning && <p className="sb-why-reasoning">{ev.reasoning}</p>}
                    <figure className="sb-quote">
                      <blockquote>“{ev.quote}”</blockquote>
                      <figcaption className="sb-quote-meta">
                        <IncidentLink slug={slug} incidentId={ev.incidentId} displayId={ev.incidentDisplayId} title={ev.incidentTitle} />
                        {friendlyDate(ev.at) && <time dateTime={ev.at}>{friendlyDate(ev.at)}</time>}
                      </figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="sb-why-section" aria-label="How it changed">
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

      <p className="sb-note">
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
export function ArchitectureWhyPanel({ slug, selection, preview }: { slug: string; selection: PictureSelectionTarget; preview?: WhyPreview }): React.ReactElement {
  const { data, isLoading, error } = useQuery({
    queryKey: ['architecture-why', slug, selection.kind, selection.id],
    queryFn: () => (selection.kind === 'element' ? getArchitectureElementWhy(slug, selection.id) : getArchitectureRelationshipWhy(slug, selection.id)),
  });
  return <ArchitectureWhyView slug={slug} selection={selection} preview={preview} why={data} isLoading={isLoading} error={error} />;
}
