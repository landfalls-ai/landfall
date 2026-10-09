// entry.tsx — the root of Landfall's MCP App (feature 20260921-160000).
//
// This is what runs inside a third-party host's sandboxed iframe: Claude, VS Code,
// Goose. It renders the incident's widget cards with the same renderers the war room
// uses, and it does nothing else.
//
// WHAT IT DELIBERATELY IS NOT:
//   - It is not the room shell. No chat, no presence, no toolbar, no live refresh.
//   - It makes no network request of any kind. It has no API base and no token,
//     because it has nothing to call. Everything it draws arrives in a postMessage.
//   - It calls no tool. The extension permits `tools/call` from a frame; Landfall's
//     frame does not use it.
//   - Its one outward action asks the host to open a Landfall page, and that URL is
//     always CONSTRUCTED here from the configured base (see `bridge.ts`), never taken
//     from widget data. Widget data is agent-derived from telemetry and repository
//     integrations, so a URL inside it is attacker-influenceable; inside somebody
//     else's chat client, an opened link is a way to exfiltrate incident text.
import React from 'react';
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
import { installBridge, type CanvasPayload } from './bridge';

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
}

export function CanvasApp({ payload }: CanvasAppProps): React.ReactElement {
  if (!payload) return <div className="mcp-app-empty">Waiting for the incident…</div>;
  const widgets = payload.widgets ?? [];
  if (!widgets.length) {
    return <div className="mcp-app-empty">This incident has no cards on its canvas yet.</div>;
  }
  return (
    <div className="mcp-app">
      <header className="mcp-app-head">
        <h1>{payload.title || 'Incident canvas'}</h1>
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
      </header>
      <div className="mcp-app-wall">
        {widgets.map((w) => (
          <WidgetCard key={w.id} widget={w as WidgetVM} />
        ))}
      </div>
    </div>
  );
}

/** Mount. Exported so a test can drive the component without a DOM. */
export function mount(el: HTMLElement): void {
  installInertHost();
  const root = createRoot(el);
  const render = (payload: CanvasPayload | null): void => root.render(<CanvasApp payload={payload} />);
  render(null);
  installBridge(render);
}

const el = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (el) mount(el);
