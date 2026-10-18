// SuggestionsCard — the canvas's Suggestions section (suggest-only
// remediation, 2026-09-28). Every fix the room holds, Beacon's lanes and any
// responder's own coding agent's (`edge.action.proposed`, the CLI's
// `propose_action`), with the one control that records a suggestion as applied
// outside Landfall.
//
// It replaced the footer of Beacon's Remediation widget (`w-remediation`),
// which was the only place that control existed. That widget only appears
// after a Beacon run, so a room where only a responder's agent suggested
// something had no way to record that anyone acted on it, and the postmortem
// ledger had nothing to show. This section is on the shared canvas whenever
// the room holds at least one suggestion, whether or not Beacon ever ran.
//
// Landfall never approves or runs a remediation (constitution v2.0.0,
// Principle V): a person applies it somewhere else and records that here.
//
// specs/20261018-ui-overhaul (T041, FR-011): a no-action suggestion ("Root cause
// undetermined") no longer prints "Blast radius: n/a ... Undo: n/a" or "nothing
// evidence-backed to suggest yet" (the Remediation widget says the same words), but
// the suggest-only line stays whenever the card shows, shortened.
import React, { useMemo } from 'react';
import { Card, SectionLabel } from '../ds';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME } from '../lib/format';
import { ApplyExternallyForm, RecordAppliedButton, useApplyForm, type AppliedRecord } from './ApplyExternallyForm';
import { deriveAppliedExternally, deriveRemediationStatus, type AppliedExternally } from './remediationStatus';
import { deriveSuggestions, SUGGESTIONS_SECTION_ID, TRACK_LABEL, type Suggestion } from './suggestions';
import type { MarkAppliedHandler } from './hooks/useMarkApplied';

function fmtTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** The server stamps `displayName` from the profile, falling back to the
 * email; the local part reads as a name, the domain does not (#1305). */
function friendly(name: string): string {
  const t = name.trim();
  const at = t.indexOf('@');
  return at > 0 && !/\s/.test(t) ? t.slice(0, at) : t;
}

/**
 * "✓ Applied outside Landfall, recorded by Dana: rolled back the deploy (note) · 12:03".
 * "Recorded by", never "applied by": the server knows only who wrote the
 * record, and the control invites recording someone else's work too.
 */
export function AppliedLine({ applied }: { applied: AppliedExternally }): React.ReactElement {
  return (
    <span className="wr-suggestion-applied">
      ✓ Applied outside Landfall, recorded by <b>{friendly(applied.by)}</b>
      {applied.action ? `: ${applied.action}` : ''}
      {applied.note ? (applied.action ? ` (${applied.note})` : `: ${applied.note}`) : ''}
      {applied.at && fmtTime(applied.at) ? ` · ${fmtTime(applied.at)}` : ''}
    </span>
  );
}

/**
 * "n/a", "N/A (no action)", a bare "none": the engine's way of saying a field does not
 * apply. A person reads the words, not the placeholder, so a value that is only that is not
 * shown. A sentence that merely starts with "none" is a statement and stays.
 */
export function isPlaceholderValue(value: string | undefined): boolean {
  const t = (value ?? '').trim();
  return t === '' || /^(?:n\/a|not applicable)\b/i.test(t) || /^(?:none|nil|-+)\.?$/i.test(t);
}

/**
 * The "Blast radius" and "Undo" lines a suggestion carries, or none. A suggestion with no
 * action to apply has neither to state, and a placeholder value is not a statement.
 */
export function suggestionMeta(s: Pick<Suggestion, 'state' | 'blastRadius' | 'undo'>): Array<{ label: string; value: string }> {
  if (s.state === 'no-action') return [];
  const out: Array<{ label: string; value: string }> = [];
  if (!isPlaceholderValue(s.blastRadius)) out.push({ label: 'Blast radius', value: s.blastRadius as string });
  if (!isPlaceholderValue(s.undo)) out.push({ label: 'Undo', value: s.undo as string });
  return out;
}

function stateLabel(s: Suggestion): React.ReactNode {
  switch (s.state) {
    case 'applied-externally':
      return s.applied ? <AppliedLine applied={s.applied} /> : <span className="wr-suggestion-applied">✓ Applied outside Landfall</span>;
    case 'no-action':
      // The description already says there is nothing to apply, and the Remediation widget
      // says it again; a state label here was the third copy.
      return null;
    case 'executed':
      return <span className="ds-muted">executed (older record)</span>;
    case 'failed':
      return <span className="ds-muted">failed (older record)</span>;
    default:
      return null;
  }
}

/** One suggestion, with its "Record as applied" control and inline form. */
function SuggestionRow({
  s,
  canMark,
  onMarkApplied,
}: {
  s: Suggestion;
  canMark: boolean;
  onMarkApplied?: MarkAppliedHandler;
}): React.ReactElement {
  const form = useApplyForm();
  const meta = suggestionMeta(s);
  const submit = (record: AppliedRecord): Promise<boolean> | boolean | void =>
    onMarkApplied?.({ sourceSeq: s.seq, ...(s.remediationId ? { remediationId: s.remediationId } : {}), ...record });
  return (
    <div className="wg-suggestion-row" data-suggestion-seq={s.seq} data-suggestion-state={s.state}>
      <div className="wg-suggestion-main">
        <span className="wg-suggestion-track">{TRACK_LABEL[s.track]}</span>
        <span className="wg-suggestion-text">{s.description}</span>
        <span className="ds-muted">
          {' · '}
          {s.by}
          {s.at && fmtTime(s.at) ? ` · ${fmtTime(s.at)}` : ''}
        </span>
      </div>
      {meta.length > 0 && (
        <div className="wg-suggestion-meta ds-muted">
          {meta.map((m, i) => (
            <React.Fragment key={m.label}>
              {i > 0 ? ' · ' : ''}
              {m.label}: {m.value}
            </React.Fragment>
          ))}
        </div>
      )}
      <div className="wg-suggestion-state">
        {stateLabel(s)}
        {canMark && <RecordAppliedButton ref={form.buttonRef} open={form.open} onToggle={form.toggle} />}
      </div>
      {canMark && form.open && (
        <ApplyExternallyForm
          suggestion={s.description}
          idPrefix={`wr-apply-canvas-${s.seq}`}
          onSubmit={submit}
          onDone={form.close}
        />
      )}
    </div>
  );
}

export interface SuggestionRowsProps {
  suggestions: readonly Suggestion[];
  /** Whether the incident is still open; a closed room offers no control. */
  incidentOpen?: boolean;
  /** Record that a suggestion was applied outside Landfall (human only).
   * Absent (a read-only viewer, or no write path) drops the control. */
  onMarkApplied?: MarkAppliedHandler;
}

export function SuggestionRows({ suggestions, incidentOpen = true, onMarkApplied }: SuggestionRowsProps): React.ReactElement {
  return (
    <div className="wr-suggestion-rows">
      {suggestions.map((s) => (
        <SuggestionRow
          key={`${s.track}-${s.seq}`}
          s={s}
          canMark={s.state === 'open' && incidentOpen && Boolean(onMarkApplied)}
          onMarkApplied={onMarkApplied}
        />
      ))}
    </div>
  );
}

/** The suggest-only line (constitution v2.0.0): Landfall never applies a fix; a person does and records it. */
export const SUGGEST_ONLY_LINE = 'Landfall never applies fixes. Apply it yourself, then record it here.';

export interface SuggestionsCardProps {
  events: IncidentEvent[];
  incidentOpen?: boolean;
  onMarkApplied?: MarkAppliedHandler;
  /** Re-triggers the glow when a chat row's "Suggestions" link points here. */
  flash?: boolean;
}

export function SuggestionsCard({ events, incidentOpen = true, onMarkApplied, flash = false }: SuggestionsCardProps): React.ReactElement | null {
  const suggestions = useMemo(
    () => deriveSuggestions(events, deriveAppliedExternally(events), deriveRemediationStatus(events), AGENT_NAME),
    [events],
  );
  if (suggestions.length === 0) return null;
  const open = suggestions.filter((s) => s.state === 'open').length;
  return (
    <div
      className={`wr-suggestions${flash ? ' wr-suggestions--flash' : ''}`}
      data-widget-id={SUGGESTIONS_SECTION_ID}
      data-testid="suggestions-card"
      style={{ flex: '1.5 1 360px' }}
    >
      <Card>
        <SectionLabel>
          Suggestions{open > 0 ? ` · ${open} not applied yet` : ''}
        </SectionLabel>
        {/* FR-011 / FR-032: the suggest-only label stays visible whenever a suggestion exists. */}
        <div className="wr-suggestions-hint ds-muted">{SUGGEST_ONLY_LINE}</div>
        <SuggestionRows suggestions={suggestions} incidentOpen={incidentOpen} onMarkApplied={onMarkApplied} />
      </Card>
    </div>
  );
}
