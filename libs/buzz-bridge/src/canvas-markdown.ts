// canvas-markdown.ts — the Landfall section of a Buzz channel canvas (feature
// 20260905-104436-buzz-acp-integration, contracts/buzz-relay-events.md "Canvas
// document", research R10).
//
// Buzz's canvas is one markdown document per channel, whole-document replace.
// Landfall owns exactly the block between the two markers and nothing else:
// replaceLandfallSection() keeps every byte outside them, appends the block when
// the markers are absent, and is idempotent. renderCanvasMarkdown() is
// deterministic so an unchanged dashboard yields a byte-identical block and no
// republish.
export const CANVAS_START = '<!-- landfall:start -->';
export const CANVAS_END = '<!-- landfall:end -->';
/** Most recent incidents first; older ones drop off the canvas. */
export const CANVAS_MAX_INCIDENTS = 5;

export interface CanvasWidgetLine {
  id: string;
  title: string;
  status?: string | null;
  headline?: string | null;
  window?: string | null;
  /** Canvas position, used for ordering before id. */
  order?: number | null;
}

export interface CanvasIncidentSection {
  incidentId: string;
  title: string;
  severity: string;
  status: string;
  updatedAt: Date;
  /** Deep link to the live canvas. */
  canvasUrl: string;
  widgets: CanvasWidgetLine[];
}

export function renderCanvasMarkdown(sections: CanvasIncidentSection[]): string {
  const ordered = [...sections]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.incidentId.localeCompare(b.incidentId))
    .slice(0, CANVAS_MAX_INCIDENTS);
  const body = ordered.map(renderSection).join('\n\n');
  return `${CANVAS_START}\n${body}\n${CANVAS_END}`;
}

export function replaceLandfallSection(document: string, block: string): string {
  const start = document.indexOf(CANVAS_START);
  const end = start === -1 ? -1 : document.indexOf(CANVAS_END, start + CANVAS_START.length);
  if (start === -1 || end === -1) {
    const doc = document.length === 0 ? '' : document.endsWith('\n') ? document : `${document}\n`;
    const sep = doc.length === 0 ? '' : '\n';
    return `${doc}${sep}${block}\n`;
  }
  const before = document.slice(0, start);
  const after = document.slice(end + CANVAS_END.length);
  return `${before}${block}${after}`;
}

/** The current Landfall block inside a document, or null when absent. */
export function landfallSectionOf(document: string): string | null {
  const start = document.indexOf(CANVAS_START);
  const end = start === -1 ? -1 : document.indexOf(CANVAS_END, start + CANVAS_START.length);
  if (start === -1 || end === -1) return null;
  return document.slice(start, end + CANVAS_END.length);
}

function renderSection(s: CanvasIncidentSection): string {
  const widgets = [...s.widgets]
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id))
    .map((w) => `- **${esc(w.title)}**${cell(w.status)}${cell(w.headline)}${cell(w.window)}`);
  const lines = [
    `## Landfall · ${esc(s.title)} (${esc(s.severity.toUpperCase())}, ${esc(s.status)})`,
    `_Updated ${when(s.updatedAt)} · [Open the live canvas](${s.canvasUrl})_`,
  ];
  if (widgets.length) lines.push('', ...widgets);
  return lines.join('\n');
}

function cell(v: string | null | undefined): string {
  return v ? ` · ${esc(v)}` : '';
}

function when(d: Date): string {
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

/** Backslash first, or a pre-escaped `\[x\](url)` un-escapes into a live link (PR #2185). */
function esc(s: string): string {
  return s.replace(/[\\*_`[\]<>]/g, (c) => `\\${c}`).replace(/\r?\n/g, ' ');
}
