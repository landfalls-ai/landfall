// Tokens.tsx — a finding's text with its tokens marked (spec
// 20260929-230000-finding-text-timeline, FR-006). Text nodes only: the text is
// untrusted and nothing in it is interpreted. A token stays selectable text;
// a click copies its exact characters; hover says what it is, and for a time,
// the viewer's local time.
import React from 'react';

import { clockSeconds, rangeSeconds, tokenize, type Token } from './tokenize';
import { duration } from './lanes';

const WHAT: Partial<Record<Token['kind'], string>> = {
  url: 'Link',
  arn: 'ARN',
  uuid: 'ID',
  time: 'Time, UTC',
  range: 'Span of time, UTC',
  ip: 'Address',
  status: 'HTTP status',
  endpoint: 'Request',
  path: 'Path',
  percent: 'Percentage',
  duration: 'Duration',
  version: 'Version',
  ratio: 'Ratio',
  code: 'Error code',
  kv: 'Field',
  region: 'Region',
  const: 'Setting',
  id: 'Identifier',
  name: 'Name',
  count: 'Count',
};

export interface TimeHover {
  (span: { a: number; b?: number } | null): void;
}

function localTime(text: string, dateHint?: string): string {
  const s = clockSeconds(text);
  if (s == null) return '';
  const day = (dateHint && /^\d{4}-\d{2}-\d{2}/.exec(dateHint)?.[0]) || new Date().toISOString().slice(0, 10);
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCSeconds(s);
  try {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
  } catch {
    return '';
  }
}

function copy(el: HTMLElement, text: string): void {
  const done = (ok: boolean): void => {
    el.setAttribute('data-copied', ok ? 'yes' : 'no');
    window.setTimeout(() => el.removeAttribute('data-copied'), 1200);
  };
  try {
    void navigator.clipboard.writeText(text).then(
      () => done(true),
      () => done(false),
    );
  } catch {
    done(false);
  }
}

function TokenChip({ token, dateHint, onTime }: { token: Token; dateHint?: string; onTime?: TimeHover }): React.ReactElement {
  const { kind, text } = token;
  let body: React.ReactNode = text;
  let span: { a: number; b?: number } | null = null;
  let extra = '';
  if (kind === 'range') {
    const r = rangeSeconds(text);
    const ends = text.match(/\d{1,2}:\d{2}(?::\d{2})?/g) ?? [];
    if (r && ends.length === 2) {
      const z = /Z\b/.test(text) ? 'Z' : '';
      span = { a: r[0], b: r[1] < r[0] ? r[1] + 86_400 : r[1] };
      body = (
        <>
          {ends[0] + z}
          <span className="ft-arrow" aria-hidden="true">
            →
          </span>
          <span className="ft-sr">to</span>
          {ends[1] + z}
          <span className="ft-dur">{duration(span.a, span.b!)}</span>
        </>
      );
    }
  } else if (kind === 'time') {
    const a = clockSeconds(text);
    if (a != null) span = { a };
  } else if (kind === 'ip') {
    const i = text.lastIndexOf(':');
    if (i > 0)
      body = (
        <>
          {text.slice(0, i)}
          <span className="ft-port">{text.slice(i)}</span>
        </>
      );
  } else if (kind === 'status') {
    extra = ' ft-s' + text[0];
  } else if (kind === 'endpoint') {
    const sp = text.indexOf(' ');
    body = (
      <>
        <span className="ft-method">{text.slice(0, sp)}</span> {text.slice(sp + 1)}
      </>
    );
  } else if (kind === 'kv') {
    const eq = text.indexOf('=');
    body = (
      <>
        <span className="ft-k">{text.slice(0, eq)}</span>
        <span className="ft-eq">=</span>
        <span className="ft-v">{text.slice(eq + 1)}</span>
      </>
    );
  } else if (kind === 'ratio') {
    const [n, d] = text.split('/').map(Number);
    body = (
      <>
        {text}
        <span className="ft-ratio-bar" aria-hidden="true">
          <i style={{ width: `${Math.min(100, d ? (n / d) * 100 : 0)}%` }} />
        </span>
      </>
    );
  }
  if (kind === 'url' && /^https:\/\//.test(text)) {
    return (
      <a className="ft-tk ft-tk--url" href={text} target="_blank" rel="noopener noreferrer" title="Opens in a new tab">
        {text}
      </a>
    );
  }
  return (
    <span
      className={`ft-tk ft-tk--${kind}${extra}`}
      data-kind={kind}
      title={`${WHAT[kind] ?? 'Value'} · click to copy`}
      onClick={(e) => copy(e.currentTarget, text)}
      onMouseEnter={(e) => {
        if (kind === 'time' || kind === 'range') {
          const local = localTime(text, dateHint);
          if (local) e.currentTarget.title = `${WHAT[kind]} · ${local} your time · click to copy`;
        }
        if (span && onTime) onTime(span);
      }}
      onMouseLeave={() => {
        if (span && onTime) onTime(null);
      }}
    >
      {body}
    </span>
  );
}

/** A piece of text with its tokens marked. */
export function Marked({ text, dateHint, onTime }: { text: string; dateHint?: string; onTime?: TimeHover }): React.ReactElement {
  const tokens = React.useMemo(() => tokenize(text), [text]);
  return (
    <>
      {tokens.map((t, i) => (t.kind === 'text' ? <React.Fragment key={i}>{t.text}</React.Fragment> : <TokenChip key={i} token={t} dateHint={dateHint} onTime={onTime} />))}
    </>
  );
}

/** A quoted log line: a level badge and its fields, in a terminal block. */
export function LogLine({ line }: { line: string }): React.ReactElement {
  const m = /^(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|ERR|CRITICAL|FATAL)\b\s*(.*)$/.exec(line);
  const level = m ? m[1].replace('WARNING', 'WARN') : null;
  const rest = m ? m[2] : line;
  return (
    <div className="ft-term">
      {level ? <span className={`ft-lv ft-lv--${level}`}>{level}</span> : null}
      {tokenize(rest).map((t, i) => {
        if (t.kind !== 'kv') return <React.Fragment key={i}>{t.text}</React.Fragment>;
        const eq = t.text.indexOf('=');
        return (
          <React.Fragment key={i}>
            <span className="ft-term-k">{t.text.slice(0, eq + 1)}</span>
            <span className="ft-term-v">{t.text.slice(eq + 1)}</span>
          </React.Fragment>
        );
      })}
    </div>
  );
}
