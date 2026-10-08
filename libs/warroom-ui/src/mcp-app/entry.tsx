// entry.tsx — the root of Landfall's MCP App (feature 20260921-160000).
//
// This is what runs inside a third-party host's sandboxed iframe: Claude, VS Code,
// Goose. It renders the incident's widget cards with the same renderers the war room
// uses, and it does nothing else.
//
// WHAT IT DELIBERATELY IS NOT:
//   - It is not the room shell. No chat, no presence, no toolbar, no live updates.
//   - It makes no network request of any kind. It has no API base and no token.
//     Everything it draws arrives in a postMessage.
//   - It calls one tool, and only when somebody presses Refresh (2026-10-08,
//     specs/20261008-150000-edge-components review finding 3): `get_incident_status`
//     with the incident's display id, through the host, which answers with a fresh
//     canvas. See `bridge.ts` for why that adds no reach.
//   - Its other outward action asks the host to open a Landfall page, and that URL is
//     always CONSTRUCTED here from the configured base (see `bridge.ts`), never taken
//     from widget data. Widget data is agent-derived from telemetry and repository
//     integrations, so a URL inside it is attacker-influenceable; inside somebody
//     else's chat client, an opened link is a way to exfiltrate incident text.
import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { configureWarRoomUi } from '../host';
// Deep imports on purpose. `../widgets` (the barrel) drags in the widget menu's
// store, the artifact card, the API layer and a markdown library — none of which a
// read-only card renderer needs, and all of which would land in the bundle.
import { WidgetCard } from '../widgets/WidgetCard';
import type { WidgetVM } from '../widgets/types';
// The card path does not import its own styles; only the barrel does. These four are
// the minimum, and `ds/fonts.css` is deliberately absent: the bundled faces are 1.6 MB
// and the host's default policy has no `font-src` at all, so they would be blocked
// even if they were worth the payload.
import '../ds/base.css';
import '../ds/tokens.css';
import '../ds/ds.css';
import '../widgets/widgets.css';
import './mcp-app.css';
import {
  CANVAS_META_KEY,
  connectHost,
  metaOfResult,
  payloadOf,
  readPayload,
  type CanvasPayload,
  type HostBridge,
} from './bridge';

/**
 * A host that satisfies the contract without being able to reach anything.
 *
 * `EntityChip` calls `warRoomHost()` during render and the real implementation THROWS
 * when unconfigured — and that chip is rendered by both the audit-trail and the
 * topology bodies, which are exactly the two cards this feature leads with. So this
 * has to be installed before the first render, not lazily.
 *
 * Every field is inert. `apiBase` is empty because there is no API to call from here;
 * `getAccessToken` returns null because the frame holds no credential and must not.
 * The `href` builders return undefined so chips render as plain text rather than as
 * links the frame cannot follow; navigation goes through the bridge instead.
 */
function installInertHost(): void {
  configureWarRoomUi({
    apiBase: '',
    getAccessToken: () => null,
    // Every route builder returns undefined, so a chip renders as plain text rather
    // than as a link this frame could not follow anyway. Spelled out rather than cast
    // from an empty object, so that a body reaching for a route it expects to exist
    // gets a defined function returning nothing instead of a property access on {}.
    href: {
      warroom: () => undefined,
      incident: () => undefined,
      resources: () => undefined,
      org: () => undefined,
    } as never,
    navigate: () => undefined,
  } as never);
}

export interface CanvasAppProps {
  payload: CanvasPayload | null;
  /** True once a tool result has arrived, even one with no canvas in it. */
  answered?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  error?: string;
}

export function CanvasApp({ payload, answered, onRefresh, refreshing, error }: CanvasAppProps): React.ReactElement {
  if (!payload) {
    return (
      <div className="lf-empty">{answered ? 'This incident has no cards on its canvas yet.' : 'Waiting for the incident…'}</div>
    );
  }
  const widgets = payload.widgets ?? [];
  const refresh =
    onRefresh && payload.incident ? (
      <button type="button" className="ds-btn ds-btn--outline ds-btn--sm" disabled={refreshing} onClick={onRefresh}>
        {refreshing ? 'Refreshing' : 'Refresh'}
      </button>
    ) : null;
  return (
    <div className="mcp-app">
      <header className="mcp-app-head">
        <h1>{payload.title || 'Incident canvas'}</h1>
        <span className="lf-row">
          {refresh}
          {payload.openUrl ? (
            <a
              className="mcp-app-open"
              href={payload.openUrl}
              onClick={(e) => {
                // The host owns navigation; a frame cannot open a top-level window.
                e.preventDefault();
                payload.onOpen?.(payload.openUrl as string);
              }}
            >
              Open in Landfall
            </a>
          ) : null}
        </span>
      </header>
      {error ? <p className="lf-error" role="status">{error}</p> : null}
      {widgets.length ? (
        <div className="mcp-app-wall">
          {widgets.map((w) => (
            <WidgetCard key={w.id} widget={w as WidgetVM} />
          ))}
        </div>
      ) : (
        <div className="lf-empty">This incident has no cards on its canvas yet.</div>
      )}
    </div>
  );
}

/**
 * The frame: what the host delivered, and a Refresh that asks the server again.
 *
 * Refresh sends `get_incident_status {incident}` with the display id the server put in
 * the canvas meta. The answer is a whole tool result; its canvas replaces the one on
 * screen. A failed refresh keeps the cards that were there and says so.
 */
export function CanvasFrame(): React.ReactElement {
  const [bridge, setBridge] = useState<HostBridge | null>(null);
  const [payload, setPayload] = useState<CanvasPayload | null>(null);
  const [answered, setAnswered] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let b: HostBridge | undefined;
    b = connectHost({
      onToolResult: (msg) => {
        setAnswered(true);
        setPayload(readPayload(payloadOf(msg, CANVAS_META_KEY), (url) => b?.openLink(url)));
      },
    });
    setBridge(b);
    return () => b?.teardown();
  }, []);

  const refresh = useCallback(() => {
    if (!bridge || !payload?.incident) return;
    setRefreshing(true);
    setError(undefined);
    bridge
      .callTool('get_incident_status', payload.incident)
      .then((result) => {
        const next = readPayload(metaOfResult(result, CANVAS_META_KEY), (url) => bridge.openLink(url));
        // A result with no canvas means the incident has no cards now; keep its name
        // so the person can refresh again.
        setPayload(next ?? { title: payload.title, widgets: [], incident: payload.incident });
      })
      .catch(() => setError('Could not refresh the canvas. Try again.'))
      .finally(() => setRefreshing(false));
  }, [bridge, payload]);

  return <CanvasApp payload={payload} answered={answered} onRefresh={refresh} refreshing={refreshing} error={error} />;
}

/** Mount. Exported so a test can drive the component without a DOM. */
export function mount(el: HTMLElement): void {
  installInertHost();
  createRoot(el).render(<CanvasFrame />);
}

const el = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (el) mount(el);
