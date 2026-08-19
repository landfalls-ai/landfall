// code-finding-widget-events.ts — feature 20260818-202035 (US4, T027), widened
// by the feature 20260819 follow-up that closes research.md D4's documented
// gap. Pure builder for the codeFinding widget's two timeline-event payloads
// (`agent.widget.requested` + `agent.widget.executed`) — the SAME shape
// regardless of which path produced the underlying codeRef+snippet finding:
// the edge-consolidation contribution path (edge.service.ts, T027) and the
// live diagnosis-agent's own `post_finding` tool call (both the
// full-investigation and directed-chat-reply paths, feature 20260819). One
// source of truth for the payload shape means the frontend
// (WidgetCard.tsx/bodies.tsx) only ever has to understand one shape.
//
// Skips the codegen → validate → sign → sandbox-execute pipeline entirely
// (there is no query to execute — a snapshot, not live data) — the SAME
// shortcut the static "Investigation status" widget already takes, going
// straight from requested to executed.
export interface CodeFindingWidgetEvents {
  widgetId: string;
  requested: { widgetId: string; widgetType: 'codeFinding'; title: string };
  executed: { widgetId: string; type: 'codeFinding'; status: 'rendered'; data: { codeRef: unknown; snippet: unknown; findingSeq: number } };
}

/** Returns `null` (no widget, not a broken one) when the snippet is malformed. */
export function buildCodeFindingWidgetEvents(
  findingSeq: number,
  codeRef: Record<string, unknown>,
  snippet: Record<string, unknown>,
): CodeFindingWidgetEvents | null {
  if (!Array.isArray(snippet['lines']) || typeof snippet['startLine'] !== 'number') return null;
  const owner = String(codeRef['owner'] ?? '');
  const repo = String(codeRef['repo'] ?? '');
  const path = codeRef['path'] ? String(codeRef['path']) : '';
  const widgetId = `w-codefinding-${findingSeq}`;
  return {
    widgetId,
    requested: { widgetId, widgetType: 'codeFinding', title: `${owner}/${repo}${path ? `:${path}` : ''}` },
    executed: { widgetId, type: 'codeFinding', status: 'rendered', data: { codeRef, snippet, findingSeq } },
  };
}
