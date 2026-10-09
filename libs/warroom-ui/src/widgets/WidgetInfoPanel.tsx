// WidgetInfoPanel — feature 20260921-092354 (US2, contracts/ui-surfaces.md).
// Everything the platform knows about one widget, projected from what is
// ALREADY recorded: the view-model the wall renders (title, data, freshness,
// versions, attribution, the last batched render's provenance) plus the build
// record the detail endpoint folds from the widget's `agent.widget.*` events.
// Nothing here fetches on its own, invents a value, or writes anything.
//
// `WidgetInfoBody` is the content; the caller docks it in a `ds/SidePanel` or,
// when the canvas is too narrow, shows it in `ds/Modal` (research R2).
import React from 'react';
import { WIDGET_CATALOG, stepForWindow, type WidgetType } from '@landfall/widget-catalog';
import type { WidgetDetail } from '../api/warroom';
import type { WidgetDetailState } from '../warroom/hooks/useWidgetDetail';
import { EntityChip, SourceBadge } from '../ds';
import { attributionLabel } from '../lib/attribution';
import { AGENT_NAME } from '../lib/format';
import { sourceMeta } from '../lib/sourceMeta';
import { flattenWidgetData, toCsv } from './flatten';
import { agoLabel, statusOf } from './status';
import type { WidgetVM } from './types';
import { WidgetBody, isQuarantinedWidget, widgetSource } from './WidgetCard';

export const INFO_ROW_CAP = 500;

export interface WidgetInfoBodyProps {
  widget: WidgetVM;
  detail?: WidgetDetail;
  detailState: WidgetDetailState;
  quarantinedSeqs?: Set<number>;
  /** "Depends on timeline #N" → scroll the chat to that seq. */
  onJumpToSeq?: (seq: number) => void;
  now?: number;
  /** 20260921-112107: the organisation slug, so the entity chip can link to the resource page. */
  slug?: string;
  /** 20260921-112107: the entity chip is hovered (its key) or left (null) — the canvas dims the rest. */
  onEntityHover?: (key: string | null) => void;
}

function fmtIso(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString();
}

function windowLabel(w: { lookback: string } | { from: string; to: string } | undefined): string {
  if (!w) return '';
  if ('lookback' in w) return `last ${w.lookback}`;
  return `${fmtIso(w.from)} → ${fmtIso(w.to)}`;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard?.writeText(text);
  } catch {
    /* clipboard unavailable: nothing to do, the text is on screen */
  }
}

function downloadCsv(filename: string, csv: string): void {
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    /* no DOM download path (a host without Blob support): the table stays visible */
  }
}

function safeFilename(title: string): string {
  return `${title.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'widget'}.csv`;
}

interface Row {
  k: string;
  v: React.ReactNode;
}

function Dl({ rows }: { rows: Row[] }): React.ReactElement {
  const shown = rows.filter((r) => r.v !== undefined && r.v !== null && r.v !== '');
  return (
    <dl className="wg-info-dl">
      {shown.map((r) => (
        <React.Fragment key={r.k}>
          <dt>{r.k}</dt>
          <dd>{r.v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="wg-info-section" data-info-section={id}>
      <h3 className="wg-info-h">{title}</h3>
      {children}
    </section>
  );
}

const UNAVAILABLE = 'Build details are not available for this widget.';

export function WidgetInfoBody({ widget, detail, detailState, quarantinedSeqs, onJumpToSeq, now = Date.now(), slug, onEntityHover }: WidgetInfoBodyProps): React.ReactElement {
  const catalog = (WIDGET_CATALOG as Record<string, { label: string; purpose: string } | undefined>)[widget.type as WidgetType];
  const quarantined = isQuarantinedWidget(widget, quarantinedSeqs);
  const status = statusOf(widget, quarantined, now);
  const source = widgetSource(widget) ?? detail?.query?.source;
  const meta = sourceMeta(source);
  const isEdge = Boolean(widget.attribution);
  const queryBacked = Boolean(widget.moduleId);
  const flat = React.useMemo(() => flattenWidgetData(widget.type, widget.data), [widget.type, widget.data]);
  const [showAllRows, setShowAllRows] = React.useState(false);
  const rows = showAllRows ? flat.rows : flat.rows.slice(0, INFO_ROW_CAP);
  const lastProv = widget.lastRender?.provenance as { moduleId?: string; hash?: string; pluginCalls?: Array<{ source: string; operation: string; fetchedAt: string; partial?: boolean }> } | undefined;
  const pluginCalls = lastProv?.pluginCalls ?? [];
  const renderWindow = widget.lastRender?.window ?? widget.window;
  const step = renderWindow ? stepForWindow(Date.parse(renderWindow.from), Date.parse(renderWindow.to)) : undefined;
  const when = widget.fetchedAt ?? widget.capturedAt;
  const sliding = widget.refresh === 'live' ? 'sliding (follows the canvas window)' : widget.window ? 'fixed' : '';

  return (
    <div className="wg-info">
      <Section id="what" title="What it shows">
        <Dl
          rows={[
            { k: 'Title', v: widget.title },
            { k: 'Type', v: catalog ? `${catalog.label} (${widget.type})` : widget.type },
            { k: 'Purpose', v: catalog?.purpose },
            { k: 'Rationale', v: detail?.rationale },
          ]}
        />
      </Section>

      {(widget.resource || source) && !isEdge && (
        <Section id="resource" title="Resource">
          <Dl
            rows={[
              {
                k: 'Entity',
                v: widget.entity ? (
                  <EntityChip entity={widget.entity} slug={slug} onHoverChange={onEntityHover} />
                ) : queryBacked ? (
                  <span className="wg-info-muted" data-info-no-entity>
                    No single entity for this read
                  </span>
                ) : undefined,
              },
              { k: 'Resource', v: widget.resource ? <code className="wg-info-code">{widget.resource}</code> : undefined },
              {
                k: 'Source',
                v: source ? (
                  <span className="wg-info-source">
                    <SourceBadge sourceId={source} /> {meta?.label ?? source}
                  </span>
                ) : undefined,
              },
            ]}
          />
        </Section>
      )}

      {queryBacked && (
        <Section id="query" title="Query">
          {detailState === 'loading' && <div className="wg-info-muted">Loading build details…</div>}
          {detailState === 'unavailable' && <div className="wg-info-muted">{UNAVAILABLE}</div>}
          {detailState === 'ok' && detail?.query && (
            <>
              <Dl
                rows={[
                  { k: 'Source', v: detail.query.source },
                  { k: 'Operation', v: <code className="wg-info-code">{detail.query.operation}</code> },
                  { k: 'Resource', v: <code className="wg-info-code">{detail.query.resource}</code> },
                  { k: 'Connection', v: detail.query.connection },
                  { k: 'Account', v: detail.query.account },
                  { k: 'Window', v: windowLabel(detail.query.window ?? detail.window) || (renderWindow ? windowLabel(renderWindow) : '') },
                  { k: 'Group by', v: detail.query.groupBy },
                  { k: 'Step', v: step ? `${step}s` : undefined },
                ]}
              />
              {detail.query.params && (
                <pre className="wg-info-pre" data-info-params>
                  {JSON.stringify(detail.query.params, null, 2)}
                </pre>
              )}
              <button type="button" className="wg-info-btn" onClick={() => void copyText(JSON.stringify(detail.query, null, 2))}>
                Copy as JSON
              </button>
            </>
          )}
          {detailState === 'ok' && !detail?.query && <div className="wg-info-muted">{UNAVAILABLE}</div>}
        </Section>
      )}

      <Section id="trust" title="Freshness and trust">
        <Dl
          rows={[
            { k: 'State', v: status.label },
            { k: isEdge ? 'Captured' : 'Fetched', v: when ? `${fmtIso(when)} (${agoLabel(when, now)})` : undefined },
            { k: 'Window', v: sliding },
            { k: 'Quarantine', v: quarantined ? 'flagged wrong and quarantined' : undefined },
            {
              k: 'Depends on',
              v:
                widget.sourceSeqs && widget.sourceSeqs.length ? (
                  <span className="wg-info-seqs">
                    {widget.sourceSeqs.map((seq) =>
                      quarantinedSeqs?.has(seq) ? (
                        <span key={seq} className="wg-info-seq wg-info-seq--q">
                          timeline #{seq} (quarantined)
                        </span>
                      ) : (
                        <button key={seq} type="button" className="wg-info-seq" onClick={() => onJumpToSeq?.(seq)} title="Show this entry in the chat">
                          timeline #{seq}
                        </button>
                      ),
                    )}
                  </span>
                ) : undefined,
            },
            { k: 'Created by', v: widget.attribution ? attributionLabel(widget.attribution) : `${AGENT_NAME} (the investigating agent)` },
          ]}
        />
      </Section>

      {widget.data && (
        <Section id="data" title="Data">
          <div className="wg-info-tablewrap">
            <table className="wg-info-table">
              <thead>
                <tr>
                  {flat.columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((cell, j) => (
                      <td key={j}>{cell === null ? '' : String(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="wg-info-tablefoot">
            <span className="wg-info-muted">
              {flat.rows.length > rows.length ? `showing ${rows.length} of ${flat.rows.length} rows` : `${flat.rows.length} row${flat.rows.length === 1 ? '' : 's'}`}
            </span>
            {flat.rows.length > INFO_ROW_CAP && !showAllRows && (
              <button type="button" className="wg-info-btn" onClick={() => setShowAllRows(true)}>
                Show all
              </button>
            )}
            <button type="button" className="wg-info-btn" onClick={() => downloadCsv(safeFilename(widget.title), toCsv(flat.columns, flat.rows))}>
              Download CSV
            </button>
          </div>
        </Section>
      )}

      {widget.versions && widget.versions.length > 0 && (
        <Section id="versions" title={`Versions (${widget.versions.length} previous)`}>
          {widget.versions.map((v) => (
            <div key={v.id} className="wg-version">
              <div className="wg-version-meta">
                #{v.sourceSeq}
                {v.attribution ? ` · ${attributionLabel(v.attribution)}` : ''}
                {v.capturedAt ? ` · ${fmtIso(v.capturedAt)}` : ''}
              </div>
              <WidgetBody widget={v} />
            </div>
          ))}
        </Section>
      )}

      {queryBacked && (
        <Section id="build" title="Build">
          {detailState === 'loading' && <div className="wg-info-muted">Loading build details…</div>}
          {detailState === 'unavailable' && <div className="wg-info-muted">{UNAVAILABLE}</div>}
          {detailState === 'ok' && detail && (
            <Dl
              rows={[
                { k: 'Module', v: detail.moduleId ? <code className="wg-info-code">{detail.moduleId}</code> : undefined },
                { k: 'SHA-256', v: detail.sha256 ? <code className="wg-info-code">{detail.sha256}</code> : undefined },
                { k: 'Executor', v: detail.executor?.kind },
                { k: 'First render', v: detail.firstRender ? `${detail.firstRender.status} · ${fmtIso(detail.firstRender.fetchedAt)}` : undefined },
                { k: 'Failure', v: detail.failure ? `${detail.failure.stage}: ${detail.failure.error}` : undefined },
              ]}
            />
          )}
          {pluginCalls.length > 0 && (
            <>
              <div className="wg-info-sub">Last render</div>
              <ul className="wg-info-calls">
                {pluginCalls.map((c, i) => (
                  <li key={i}>
                    <code className="wg-info-code">
                      {c.source}/{c.operation}
                    </code>{' '}
                    · {fmtIso(c.fetchedAt)}
                    {c.partial ? <span className="wg-info-partial"> ⚠ partial</span> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      )}
    </div>
  );
}
