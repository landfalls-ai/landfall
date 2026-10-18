// ScheduleTimeline — the schedule drawn as a calendar (specs/20261017-130858-native-oncall,
// timeline-ui.md): a final-schedule row, one row per layer and an overrides row,
// each shift a bar placed by its real start and end across the day columns,
// with a red line for now. Clicking a bar shows who and when, and offers an
// override for that window. The geometry lives in timeline.ts.
import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Notice } from '@landfall/warroom-ui';
import { getTimeline, type TimelineSeg, type TimelineView } from '../../api/nativeOnCall';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import type { ContactStatusItem } from '../../api/contact';
import { ContactBadge } from '../contact/ContactBadge';
import { ShiftsList } from './ShiftsAndOverrides';
import {
  barGeometry,
  barLabel,
  barState,
  buildWindow,
  monthSpans,
  nowPct,
  overridePrefill,
  assignPersonColors,
  personColor,
  popoverInfo,
  rangeLabel,
  segPersonKey,
  weekStartKey,
  addDays,
  type TimelineWindow,
} from './timeline';

export const NOBODY_LABEL = 'Nobody on call';

export interface OverridePrefill {
  start: string;
  end: string;
}

interface Row {
  id: string;
  label: string;
  kind: 'final' | 'layer' | 'overrides';
  segs: readonly TimelineSeg[];
}

export function rowsOf(data: TimelineView): Row[] {
  return [
    { id: 'final', label: 'Final schedule', kind: 'final', segs: data.final },
    ...data.layers.map((l): Row => ({ id: `layer:${l.id}`, label: l.name, kind: 'layer', segs: l.segments })),
    { id: 'overrides', label: 'Overrides', kind: 'overrides', segs: data.overrides },
  ];
}

const CalendarIcon = (): React.ReactElement => (
  <svg className="oc-tl-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    <rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M2 6.5h12M5.5 1.8v2.6M10.5 1.8v2.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);
const PersonIcon = (): React.ReactElement => (
  <svg className="oc-tl-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    <circle cx="8" cy="5" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M3 14c.4-2.6 2.4-4 5-4s4.6 1.4 5 4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

const shortWhen = (seg: TimelineSeg, zone: string): string => {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${f.format(new Date(seg.start))} to ${f.format(new Date(seg.end))}`;
};

export interface ScheduleTimelineProps {
  data: TimelineView;
  win: TimelineWindow;
  nowMs: number;
  viewerZone: string;
  /** Whether the viewer may add an override at all (an admin, or a member who can cover for themselves). */
  canOverride: boolean;
  onOverride?: (prefill: OverridePrefill) => void;
  rangeDays: 7 | 14;
  onRange: (days: 7 | 14) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  /** Test seam: the bar that starts selected, as `rowId:index`. */
  initialSelected?: string | null;
  /** Admin only: who has not given contact details (reasons, no values). */
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
}

export function ScheduleTimeline(props: ScheduleTimelineProps): React.ReactElement {
  const { data, win, nowMs, viewerZone, canOverride, onOverride, rangeDays, onRange, onPrev, onNext, onToday, initialSelected, contactStatus } = props;
  const zone = data.timeZone;
  const [selected, setSelected] = useState<string | null>(initialSelected ?? null);
  const rows = rowsOf(data);
  const colors = assignPersonColors(rows.flatMap((r) => r.segs.filter((x) => x.source !== 'gap').map(segPersonKey)));
  const colorOf = (seg: TimelineSeg): string => colors.get(segPersonKey(seg)) ?? personColor(segPersonKey(seg));
  const months = monthSpans(win);
  const now = nowPct(nowMs, win.startMs, win.endMs);
  const total = win.endMs - win.startMs;
  const todayKey = win.days.find((d) => nowMs >= d.startMs && nowMs < d.endMs)?.key;

  let picked: { seg: TimelineSeg; row: Row } | null = null;
  if (selected) {
    const [rowId, idx] = [selected.slice(0, selected.lastIndexOf(':')), Number(selected.slice(selected.lastIndexOf(':') + 1))];
    const row = rows.find((r) => r.id === rowId);
    const seg = row?.segs[idx];
    if (row && seg) picked = { seg, row };
  }
  const info = picked ? popoverInfo(picked.seg, zone, viewerZone, nowMs) : null;
  const prefill = picked ? overridePrefill(picked.seg, zone, nowMs) : null;

  return (
    <div className="oc-tl-wrap" data-testid="oc-timeline">
      <div className="oc-tl-bar">
        <div className="oc-tl-nav" role="group" aria-label="Move the calendar">
          <Button small variant="outline" onClick={onPrev} aria-label="Previous">
            Prev
          </Button>
          <Button small variant="outline" onClick={onToday}>
            Today
          </Button>
          <Button small variant="outline" onClick={onNext} aria-label="Next">
            Next
          </Button>
        </div>
        <span className="oc-tl-range" data-testid="oc-tl-range">
          {rangeLabel(win)}
        </span>
        <div className="oc-tl-nav" role="group" aria-label="Range">
          <button type="button" className={`oc-tl-toggle${rangeDays === 7 ? ' oc-tl-toggle--on' : ''}`} aria-pressed={rangeDays === 7} onClick={() => onRange(7)}>
            1 week
          </button>
          <button type="button" className={`oc-tl-toggle${rangeDays === 14 ? ' oc-tl-toggle--on' : ''}`} aria-pressed={rangeDays === 14} onClick={() => onRange(14)}>
            2 weeks
          </button>
        </div>
      </div>

      <div className="oc-tl" role="group" aria-label={`On-call timeline in ${zone}`}>
        <div className="oc-tl-inner" style={{ ['--oc-days' as string]: win.days.length }}>
          <div className="oc-tl-head oc-tl-head--months">
            <div className="oc-tl-label" />
            <div className="oc-tl-track">
              {months.map((m, i) => (
                <div key={`${m.label}-${i}`} className="oc-tl-month" style={{ flex: `0 0 ${m.widthPct}%` }}>
                  {m.label}
                </div>
              ))}
            </div>
          </div>
          <div className="oc-tl-head oc-tl-head--days">
            <div className="oc-tl-label" />
            <div className="oc-tl-track">
              {win.days.map((d) => (
                <div
                  key={d.key}
                  className={`oc-tl-day${d.key === todayKey ? ' oc-tl-day--today' : ''}`}
                  style={{ flex: `0 0 ${((d.endMs - d.startMs) / total) * 100}%` }}
                >
                  <span className="oc-tl-d-full">{d.label}</span>
                  <span className="oc-tl-d-short">{d.shortLabel}</span>
                </div>
              ))}
            </div>
          </div>

          {rows.map((row) => (
            <div key={row.id} className={`oc-tl-row oc-tl-row--${row.kind}`} data-testid="oc-tl-row">
              <div className="oc-tl-label">
                {row.kind === 'layer' && <CalendarIcon />}
                {row.kind === 'overrides' && <PersonIcon />}
                <span className="oc-tl-label-text">{row.label}</span>
              </div>
              <div className="oc-tl-track">
                {win.days.map((d) => (
                  <span key={d.key} className="oc-tl-cell" style={{ left: `${((d.startMs - win.startMs) / total) * 100}%` }} aria-hidden="true" />
                ))}
                {row.segs.map((seg, i) => {
                  const g = barGeometry(seg, win.startMs, win.endMs);
                  if (!g) return null;
                  const id = `${row.id}:${i}`;
                  const gap = seg.source === 'gap';
                  const state = barState(seg, nowMs);
                  const name = gap ? NOBODY_LABEL : seg.displayName;
                  const color = gap ? undefined : colorOf(seg);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`oc-bar oc-bar--${state}${gap ? ' oc-bar--gap' : ''}${selected === id ? ' oc-bar--sel' : ''}${g.clippedStart ? ' oc-bar--cs' : ''}${g.clippedEnd ? ' oc-bar--ce' : ''}`}
                      style={{ left: `${g.leftPct}%`, width: `${g.widthPct}%`, ['--oc-c' as string]: color }}
                      aria-expanded={selected === id}
                      aria-label={`${name ?? 'Former member'}, ${shortWhen(seg, zone)}`}
                      data-testid="oc-bar"
                      onClick={() => setSelected(selected === id ? null : id)}
                    >
                      <span className="oc-bar-text">{barLabel(gap ? 'Nobody' : seg.displayName, g.widthPct, gap)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {now !== null && (
            <div className="oc-tl-now-lane" aria-hidden="true">
              <span className="oc-tl-now" data-testid="oc-tl-now" style={{ left: `${now}%` }} />
            </div>
          )}
        </div>
      </div>

      {picked && info && (
        <div className="oc-pop" role="dialog" aria-label="Shift details" data-testid="oc-pop">
          <div className="oc-pop-who">
            {picked.seg.source !== 'gap' && <span className="oc-pop-dot" style={{ background: colorOf(picked.seg) }} aria-hidden="true" />}
            <strong>{info.who}</strong>
            {contactStatus && picked.seg.userId && <ContactBadge item={contactStatus.get(picked.seg.userId)} />}
          </div>
          <dl className="oc-pop-times">
            <dt>From</dt>
            <dd>{info.from}</dd>
            <dt>To</dt>
            <dd>{info.to}</dd>
          </dl>
          {info.yourFrom && (
            <p className="oc-hint" data-testid="oc-pop-mine">
              your time: {info.yourFrom} to {info.yourTo}
            </p>
          )}
          <p className="oc-hint">Times are in {zone}.</p>
          <div className="oc-actions">
            {canOverride && prefill && onOverride && (
              <Button small variant="primary" onClick={() => onOverride(prefill)}>
                Override
              </Button>
            )}
            <Button small variant="ghost" onClick={() => setSelected(null)}>
              Close
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Times in Europe/London", plus a pointer to the viewer's own zone when it differs. */
export function zoneCaption(scheduleZone: string, viewerZone: string): string {
  return viewerZone !== scheduleZone ? `Times in ${scheduleZone}. Shift details also show ${viewerZone}.` : `Times in ${scheduleZone}`;
}

export interface ScheduleTimelineSectionProps {
  slug: string;
  scheduleId: string;
  scheduleZone: string;
  viewerZone: string;
  canOverride: boolean;
  onOverride: (prefill: OverridePrefill) => void;
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
}

/** The section: owns the range, the query, the clock and the List view fallback. */
export function ScheduleTimelineSection(props: ScheduleTimelineSectionProps): React.ReactElement {
  const { slug, scheduleId, scheduleZone, viewerZone, canOverride, onOverride, contactStatus } = props;
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const [rangeDays, setRangeDays] = useState<7 | 14>(7);
  // null = the current week; otherwise the first local date shown.
  const [startKey, setStartKey] = useState<string | null>(null);
  const [asList, setAsList] = useState(false);

  const firstKey = startKey ?? weekStartKey(nowMs, scheduleZone);
  const win = useMemo(() => buildWindow(firstKey, rangeDays, scheduleZone), [firstKey, rangeDays, scheduleZone]);
  const from = new Date(win.startMs).toISOString();
  const to = new Date(win.endMs).toISOString();
  const q = useQuery({
    queryKey: ['oncall-native', slug, 'timeline', scheduleId, from, to],
    queryFn: () => getTimeline(slug, scheduleId, from, to),
  });
  const step = (dir: 1 | -1): void => setStartKey(addDays(firstKey, dir * rangeDays));

  const gaps = q.data ? q.data.final.filter((s) => s.source === 'gap').length : 0;
  return (
    <section className="oc-section oc-section--wide" aria-label="Schedule timeline" data-testid="oc-schedule-timeline">
      <div className="oc-row oc-tl-title">
        <span className="oc-hint" data-testid="oc-tl-zone">
          {zoneCaption(scheduleZone, viewerZone)}
        </span>
        <Button small variant="ghost" onClick={() => setAsList(!asList)}>
          {asList ? 'Calendar view' : 'List view'}
        </Button>
      </div>
      {gaps > 0 && <Notice tone="warning">{gaps === 1 ? '1 gap' : `${gaps} gaps`} where nobody is on call.</Notice>}
      {q.data ? (
        asList ? (
          <ShiftsList
            title="Shifts in this range"
            quiet
            segments={q.data.final}
            scheduleZone={q.data.timeZone}
            viewerZone={viewerZone}
          />
        ) : (
          <ScheduleTimeline
            data={q.data}
            win={win}
            nowMs={nowMs}
            viewerZone={viewerZone}
            canOverride={canOverride}
            onOverride={onOverride}
            rangeDays={rangeDays}
            onRange={setRangeDays}
            onPrev={() => step(-1)}
            onNext={() => step(1)}
            onToday={() => setStartKey(null)}
            {...(contactStatus ? { contactStatus } : {})}
          />
        )
      ) : q.isError ? (
        <ApiErrorNotice error={q.error} fallback="Could not load the schedule." what="the schedule" />
      ) : (
        <SkeletonLines count={3} />
      )}
    </section>
  );
}
