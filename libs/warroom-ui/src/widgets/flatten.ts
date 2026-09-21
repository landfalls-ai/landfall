// flatten.ts — feature 20260921-092354 (widget menu + info view, research R9,
// data-model §7). One pure flattener per catalogue type so the info panel can
// show "the data behind this card" as a table and hand the same rows to a CSV
// download. Columns follow libs/widget-catalog/src/types.ts; the catalogue is
// closed, so the switch is exhaustive, and an unknown type (or no data) falls
// back to one JSON row rather than throwing. Nothing here renders.
import type {
  ChartData,
  CodeFindingData,
  GeoData,
  LogViewData,
  StatData,
  TableCell,
  TableData,
  TimelineData,
} from '@landfall/widget-catalog';

export type FlatCell = string | number | null;

export interface FlatTable {
  columns: string[];
  rows: FlatCell[][];
}

function cell(v: unknown): FlatCell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return JSON.stringify(v);
}

function tableCell(c: TableCell | undefined): FlatCell {
  if (c && typeof c === 'object') return cell(c.v);
  return cell(c);
}

function jsonRow(data: unknown): FlatTable {
  return { columns: ['json'], rows: [[JSON.stringify(data ?? null)]] };
}

export function flattenWidgetData(type: string, data: Record<string, unknown> | null): FlatTable {
  if (!data) return jsonRow(data);
  switch (type) {
    case 'chart': {
      const d = data as unknown as ChartData;
      const rows: FlatCell[][] = [];
      for (const s of d.series ?? []) for (const p of s.points ?? []) rows.push([cell(s.label), cell(p.t), cell(p.v)]);
      return { columns: ['series', 't', 'v'], rows };
    }
    case 'table': {
      const d = data as unknown as TableData;
      const cols = d.columns ?? [];
      return {
        columns: cols.map((c) => c.label),
        rows: (d.rows ?? []).map((r) => cols.map((c) => tableCell(r?.[c.key]))),
      };
    }
    case 'logView': {
      const d = data as unknown as LogViewData;
      return {
        columns: ['t', 'level', 'message', 'fields'],
        rows: (d.lines ?? []).map((l) => [cell(l.t), cell(l.level), cell(l.message), l.fields ? JSON.stringify(l.fields) : null]),
      };
    }
    case 'timeline': {
      const d = data as unknown as TimelineData;
      return {
        columns: ['t', 'kind', 'label', 'detail', 'correlated', 'tone'],
        rows: (d.events ?? []).map((e) => [cell(e.t), cell(e.kind), cell(e.label), cell(e.detail), cell(e.correlated), cell(e.tone)]),
      };
    }
    case 'geo': {
      const d = data as unknown as GeoData;
      return {
        columns: ['id', 'place', 'label', 'lat', 'lon', 'value', 'unit', 'tone', 'peakTone', 'pulse', 'detail'],
        rows: (d.points ?? []).map((p) => [
          cell(p.id),
          cell(p.place),
          cell(p.label),
          cell(p.lat),
          cell(p.lon),
          cell(p.value),
          cell(p.unit ?? d.unit),
          cell(p.tone),
          cell(p.peakTone),
          cell(p.pulse),
          cell(p.detail),
        ]),
      };
    }
    case 'stat': {
      const d = data as unknown as StatData;
      return {
        columns: ['value', 'unit', 'decimals', 'delta', 'deltaLabel', 'trend', 'baseline', 'baselineLabel'],
        rows: [[cell(d.value), cell(d.unit), cell(d.decimals), cell(d.delta), cell(d.deltaLabel), cell(d.trend), cell(d.baseline), cell(d.baselineLabel)]],
      };
    }
    case 'codeFinding': {
      const d = data as unknown as CodeFindingData;
      const ref = d.codeRef ?? ({} as Partial<CodeFindingData['codeRef']>);
      const refCols = 8;
      const head: FlatCell[] = [
        cell(ref.provider),
        cell(ref.owner),
        cell(ref.repo),
        cell(ref.ref),
        cell(ref.path),
        cell(ref.lineStart),
        cell(ref.lineEnd),
        cell(ref.permalink),
      ];
      const start = d.snippet?.startLine ?? 1;
      const lines = d.snippet?.lines ?? [];
      return {
        columns: ['provider', 'owner', 'repo', 'ref', 'path', 'lineStart', 'lineEnd', 'permalink', 'line', 'code'],
        rows: [
          [...head, null, null],
          ...lines.map((text, i): FlatCell[] => [...new Array<FlatCell>(refCols).fill(null), start + i, text]),
        ],
      };
    }
    default:
      return jsonRow(data);
  }
}

const BOM = '﻿';

/**
 * A field that a spreadsheet would read as a formula (leading `=`, `+`, `-`,
 * `@`, tab or CR; CWE-1236) is neutralised with a leading apostrophe and
 * quoted. Every cell here is telemetry the responder does not control (a log
 * line, a table cell, a code line), so the export must never hand Excel or
 * Sheets something executable. A numeric cell is never a formula and keeps its
 * sign: only STRING values are prefixed.
 */
export function csvField(v: FlatCell): string {
  if (v === null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n']/.test(s) || s !== v ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC-4180: fields quoted when they hold a comma, quote, CR or LF (quotes doubled),
 * records joined by CRLF, prefixed with a UTF-8 BOM so spreadsheets read it as UTF-8. */
export function toCsv(columns: readonly string[], rows: readonly (readonly FlatCell[])[]): string {
  const lines = [columns.map(csvField).join(','), ...rows.map((r) => r.map(csvField).join(','))];
  return BOM + lines.join('\r\n');
}
