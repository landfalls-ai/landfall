// BeliefWhyPanel: one thought, and why incident memory holds it (feature
// 20261002-second-brain-learning-cycle, User Story 3, FR-019 and FR-021).
//
// Incident memory now learns after every incident with nobody approving anything, so
// this panel is where a person checks its work. In reading order: the claim,
// how far to trust it (maturity, lens, contested), the reasoning and each
// quoted finding with the incident it came from, what it is connected to, how
// it changed, and where it was used later and whether that helped. An
// administrator can correct it, retire it with a reason, or delete it.
//
// `BeliefWhyView` is the whole picture as a function of its props, so the
// string-rendered tests cover every state; `BeliefWhyPanel` only loads the
// detail. It replaces `GrandboEntryDetail`, which showed a source and a
// "used in" list and nothing about why.
import React, { useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import { handleLinkClick, href } from '../../host';
import { ApiErrorNotice, SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { ConfirmAction } from '../shared/ConfirmAction';
import type { GrandboEntry, MemoryEntryDetail } from '../../api';
import { useGrandboEntryDetail } from './useGrandbo';
import {
  LENS_LABEL,
  MATURITY_LABEL,
  MATURITY_MEANING,
  OFFERED_VIA_LABEL,
  countsSentence,
  friendlyDate,
  historyActor,
  historyLabel,
  incidentName,
  learned,
  newestFirst,
  relationWords,
  showsPreviousText,
  useOutcomeLabel,
} from './belief';
import type { Maturity, UseOutcome } from '../../api';

export const RETIRE_REASON_MAX = 500;

/** What a thought with no quoted finding says about itself. */
export const LEGACY_NOTE = 'This thought predates self-learning or was added by hand, so there is no quoted finding behind it.';

export function MaturityPill({ maturity }: { maturity: Maturity }): React.ReactElement {
  return (
    <span className={`sb-pill sb-pill--${maturity}`} title={MATURITY_MEANING[maturity]}>
      {MATURITY_LABEL[maturity]}
    </span>
  );
}

export function ContestedPill(): React.ReactElement {
  return (
    <span className="sb-pill sb-pill--contested" title="Another thought contradicts this one. Both stay readable.">
      contested
    </span>
  );
}

export function IncidentLink({
  slug,
  incidentId,
  displayId,
  title,
}: {
  slug: string;
  incidentId: string;
  displayId?: string | null;
  title?: string | null;
}): React.ReactElement {
  const to = href.warroom(slug, incidentId);
  return (
    <a className="sb-link" href={to} onClick={(e) => handleLinkClick(e, to)}>
      {incidentName(displayId, incidentId, title)}
    </a>
  );
}

function outcomeClass(outcome: UseOutcome | null): string {
  if (outcome === 'helped') return 'sb-pill sb-pill--good';
  if (outcome === 'wrong') return 'sb-pill sb-pill--contested';
  return 'sb-pill';
}

export interface BeliefWhyViewProps {
  slug: string;
  /** The thought as the list has it; shown at once, before the detail arrives. */
  entry: GrandboEntry;
  detail?: MemoryEntryDetail;
  isLoading?: boolean;
  error?: unknown;
  canAdminister: boolean;
  busy?: boolean;
  onCorrect?: (patch: { title?: string; summary?: string }) => Promise<void>;
  onRetire?: (reason: string) => Promise<void>;
  onDelete?: () => Promise<void>;
  /** Open another thought from a link. Without it a linked thought is plain text. */
  onOpenThought?: (entryId: string) => void;
  /**
   * Which admin form starts open. For tests; a person opens them with the buttons. `'delete'`
   * starts with the delete question already asked.
   */
  initialMode?: 'read' | 'correct' | 'retire' | 'delete';
  /** Leave out the title and summary: a list row above the panel already shows them. */
  hideClaim?: boolean;
  /** The address of this thought's page in the Wiki view; with it the panel offers "Open wiki page". */
  wikiHref?: string;
  /** Opens that page in place on a plain click. Without it the link navigates. */
  onOpenWiki?: () => void;
}

export function BeliefWhyView({
  slug,
  entry: listEntry,
  detail,
  isLoading = false,
  error,
  canAdminister,
  busy = false,
  onCorrect,
  onRetire,
  onDelete,
  onOpenThought,
  initialMode = 'read',
  hideClaim = false,
  wikiHref,
  onOpenWiki,
}: BeliefWhyViewProps): React.ReactElement {
  const entry = detail?.entry ?? listEntry;
  const l = learned(entry);
  // Deleting is the shared two-step `ConfirmAction`, which keeps its own question, so it is not a mode.
  const [mode, setMode] = useState<'read' | 'correct' | 'retire'>(initialMode === 'delete' ? 'read' : initialMode);
  const [title, setTitle] = useState(entry.title);
  const [summary, setSummary] = useState(entry.summary);
  const [reason, setReason] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const reasonOk = reason.trim().length > 0 && reason.trim().length <= RETIRE_REASON_MAX;

  const run = async (action: () => Promise<void>): Promise<void> => {
    setActionError(null);
    try {
      await action();
      setMode('read');
    } catch (err) {
      setActionError(err);
    }
  };

  const evidence = detail ? newestFirst(detail.evidence) : [];
  const history = detail ? newestFirst(detail.history) : [];
  const links = detail?.links ?? [];
  const uses = detail ? [...detail.citations].sort((a, b) => b.citedAt.localeCompare(a.citedAt)) : [];

  return (
    <div className="sb-why" data-testid="belief-why">
      {mode === 'correct' ? (
        <div className="sb-form">
          <label className="sb-field-label" htmlFor={`sb-correct-title-${entry.id}`}>
            Title
          </label>
          <input id={`sb-correct-title-${entry.id}`} className="sb-input" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
          <label className="sb-field-label" htmlFor={`sb-correct-summary-${entry.id}`}>
            Summary
          </label>
          <textarea id={`sb-correct-summary-${entry.id}`} className="sb-input" value={summary} onChange={(e) => setSummary(e.target.value)} disabled={busy} rows={4} />
          <p className="sb-note">Once a person corrects a thought, learning never rewrites its text.</p>
          <div className="sb-actions">
            <Button variant="primary" small disabled={!title.trim() || !summary.trim()} busy={busy} onClick={() => run(async () => onCorrect?.({ title: title.trim(), summary: summary.trim() }))}>
              Save
            </Button>
            <Button variant="ghost" small disabled={busy} onClick={() => setMode('read')}>
              Cancel
            </Button>
          </div>
        </div>
      ) : hideClaim ? null : (
        <header className="sb-why-claim">
          <h2 className="sb-why-title">{entry.title}</h2>
          <p className="sb-why-summary">{entry.summary}</p>
        </header>
      )}

      <div className="sb-why-pills">
        <MaturityPill maturity={l.maturity} />
        {l.lens && <span className="sb-pill sb-pill--lens">{LENS_LABEL[l.lens]}</span>}
        {l.contested && <ContestedPill />}
        {l.humanCorrected && (
          <span className="sb-pill" title="Learning never rewrites a thought a person has corrected.">
            corrected by a person
          </span>
        )}
        {wikiHref && (
          <a
            className="sb-link sb-why-wiki"
            href={wikiHref}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              if (onOpenWiki) {
                e.preventDefault();
                onOpenWiki();
              } else handleLinkClick(e, wikiHref);
            }}
          >
            Open wiki page
          </a>
        )}
      </div>
      <p className="sb-note">{MATURITY_MEANING[l.maturity]}</p>
      {l.supersededBy && (
        <p className="sb-note">
          Another thought replaced this one.{' '}
          {onOpenThought && (
            <button type="button" className="sb-link sb-link--button" onClick={() => onOpenThought(l.supersededBy as string)}>
              Open the thought that replaced it
            </button>
          )}
        </p>
      )}

      <section className="sb-why-section" aria-label="Why incident memory believes this">
        <h3 className="sb-why-heading">Why incident memory believes this</h3>
        {isLoading ? (
          <SkeletonLines count={3} />
        ) : error ? (
          <ApiErrorNotice error={error} fallback="Could not load why incident memory believes this." what="this thought" />
        ) : (
          <>
            {detail?.reasoning ? (
              <p className="sb-why-reasoning">{detail.reasoning}</p>
            ) : evidence.length > 0 ? (
              <p className="sb-note">No reasoning was recorded for this thought. The findings below are what it rests on.</p>
            ) : null}
            {evidence.length === 0 ? (
              <div className="sb-legacy">
                <p className="sb-note">{LEGACY_NOTE}</p>
                {entry.createdByName ? (
                  <p className="sb-note">Added by {entry.createdByName}.</p>
                ) : entry.sourceIncidents.length > 0 ? (
                  <p className="sb-note">
                    It came from{' '}
                    {entry.sourceIncidents.map((s, i) => (
                      <React.Fragment key={s.incidentId}>
                        {i > 0 ? ', ' : ''}
                        <IncidentLink slug={slug} incidentId={s.incidentId} displayId={s.incidentDisplayId} />
                      </React.Fragment>
                    ))}
                    .
                  </p>
                ) : null}
              </div>
            ) : (
              <ul className="sb-quotes">
                {evidence.map((ev) => (
                  <li key={`${ev.incidentId}:${ev.seq}`}>
                    <figure className={`sb-quote${ev.stillAdmitted ? '' : ' sb-quote--withdrawn'}`}>
                      <blockquote>“{ev.quote}”</blockquote>
                      <figcaption className="sb-quote-meta">
                        <IncidentLink slug={slug} incidentId={ev.incidentId} displayId={ev.incidentDisplayId} title={ev.incidentTitle} />
                        {friendlyDate(ev.at) && <time dateTime={ev.at}>{friendlyDate(ev.at)}</time>}
                        {!ev.stillAdmitted && (
                          <span className="sb-pill sb-pill--withdrawn" title="The finding this quote came from was later withdrawn, quarantined or demoted.">
                            withdrawn
                          </span>
                        )}
                      </figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
            )}
            <p className="sb-counts">{countsSentence(entry)}</p>
          </>
        )}
      </section>

      {!isLoading && !error && detail && (
        <>
          <section className="sb-why-section" aria-label="Connected to">
            <h3 className="sb-why-heading">Connected to</h3>
            {links.length === 0 ? (
              <p className="sb-note">Not connected to another thought yet.</p>
            ) : (
              <ul className="sb-rows">
                {links.map((link, i) => (
                  <li key={`${link.direction}:${link.relation}:${link.entry.id}:${i}`}>
                    <span className="sb-relation">{relationWords(link.relation, link.direction)}</span>{' '}
                    {onOpenThought ? (
                      <button type="button" className="sb-link sb-link--button" onClick={() => onOpenThought(link.entry.id)}>
                        {link.entry.title}
                      </button>
                    ) : (
                      <b>{link.entry.title}</b>
                    )}{' '}
                    <MaturityPill maturity={link.entry.maturity} />
                    {link.reason && <span className="sb-row-reason">{link.reason}</span>}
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
                {history.map((h) => {
                  const who = historyActor(h.actor);
                  return (
                    <li key={`${h.seq}:${h.type}`}>
                      <div className="sb-timeline-head">
                        <b>{historyLabel(h.type)}</b>
                        {who && <span>by {who}</span>}
                        {friendlyDate(h.at) && <time dateTime={h.at}>{friendlyDate(h.at)}</time>}
                      </div>
                      {h.summary && <p className="sb-timeline-text">{h.summary}</p>}
                      {h.incidentId && (
                        <p className="sb-timeline-text">
                          From <IncidentLink slug={slug} incidentId={h.incidentId} displayId={h.incidentDisplayId} />
                        </p>
                      )}
                      {h.previous && showsPreviousText(h.type) && (
                        <div className="sb-previous">
                          <span className="sb-previous-label">Before this change it read</span>
                          <b>{h.previous.title}</b>
                          <span>{h.previous.summary}</span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section className="sb-why-section" aria-label="Used in">
            <h3 className="sb-why-heading">Used in</h3>
            {uses.length === 0 ? (
              <p className="sb-note">Not offered to a later investigation yet.</p>
            ) : (
              <ul className="sb-rows">
                {uses.map((u, i) => (
                  <li key={`${u.incidentId}:${u.citedAt}:${i}`}>
                    <IncidentLink slug={slug} incidentId={u.incidentId} displayId={u.incidentDisplayId} />{' '}
                    <span className={outcomeClass(u.outcome)}>{useOutcomeLabel(u.outcome)}</span>
                    <span className="sb-row-reason">
                      {[friendlyDate(u.citedAt), OFFERED_VIA_LABEL[u.offeredVia]].filter(Boolean).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {canAdminister && mode !== 'correct' && (
        <div className="sb-admin">
          {mode === 'retire' ? (
            <div className="sb-form">
              <label className="sb-field-label" htmlFor={`sb-retire-${entry.id}`}>
                Why are you retiring this thought?
              </label>
              <textarea
                id={`sb-retire-${entry.id}`}
                className="sb-input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={busy}
                rows={3}
                maxLength={RETIRE_REASON_MAX}
                aria-describedby={`sb-retire-help-${entry.id}`}
              />
              <p className="sb-note" id={`sb-retire-help-${entry.id}`}>
                A retired thought stops being offered to investigations. It stays readable here, with your reason in its history. {reason.trim().length} of {RETIRE_REASON_MAX} characters.
              </p>
              <div className="sb-actions">
                <Button variant="primary" small disabled={!reasonOk} busy={busy} onClick={() => run(async () => onRetire?.(reason.trim()))}>
                  Retire thought
                </Button>
                <Button variant="ghost" small disabled={busy} onClick={() => setMode('read')}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="sb-actions">
              <Button
                small
                disabled={busy}
                onClick={() => {
                  setTitle(entry.title);
                  setSummary(entry.summary);
                  setMode('correct');
                }}
              >
                Correct
              </Button>
              {l.maturity !== 'retired' && (
                <Button small disabled={busy} onClick={() => setMode('retire')}>
                  Retire
                </Button>
              )}
              <ConfirmAction
                label="Delete"
                confirmLabel="Confirm delete"
                consequence="Delete this thought for good?"
                disabled={busy}
                initiallyConfirming={initialMode === 'delete'}
                onConfirm={() => run(async () => onDelete?.())}
              />
            </div>
          )}
        </div>
      )}
      {actionError ? (
        <p className="ds-error" role="alert">
          {humanizeApiError(actionError, 'That change could not be saved.')}
        </p>
      ) : null}
    </div>
  );
}

export type BeliefWhyPanelProps = Omit<BeliefWhyViewProps, 'detail' | 'isLoading' | 'error'>;

/** Loads the thought's detail and draws {@link BeliefWhyView}. */
export function BeliefWhyPanel(props: BeliefWhyPanelProps): React.ReactElement {
  const { detail, isLoading, error } = useGrandboEntryDetail(props.slug, props.entry.id);
  return <BeliefWhyView {...props} detail={detail} isLoading={isLoading} error={error} />;
}
