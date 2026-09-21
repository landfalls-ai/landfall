// Widgets.tsx — feature 20260904-130050 (FR-029): the canvas widget catalog, the
// time windows and the badge states. Rendered from `widget-catalog.json`, a
// snapshot of libs/widget-catalog (this site imports no workspace lib; the
// snapshot is asserted equal to the catalog by widget-catalog's docs-snapshot
// test, so the page cannot drift from what the canvas renders).
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';
import catalog from './widget-catalog.json';

interface CatalogEntry {
  type: string;
  label: string;
  purpose: string;
  bestFor: string[];
  dataShape: string;
  example: Record<string, unknown>;
  options: { window: boolean; maxSeries?: number; groupBy?: boolean; queryBacked: boolean; dataOnly: boolean };
}

const TYPES = (catalog as { types: CatalogEntry[] }).types;
const PRESETS = (catalog as { presets: Array<{ key: string; label: string; lookback?: string }> }).presets;

export function WidgetsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Reference · Canvas</div>
        <h1>Canvas widgets</h1>
        <p className="lead">
          The war room's canvas is built by the investigator agent from what it reads. Every card is
          one of the widget types below, rendered from validated data, and every query-backed card
          re-reads its source for the window you choose.
        </p>

        <h2 id="types">Widget types</h2>
        <p>
          The same catalog drives the agent's <span className="mono">add_widget</span> tool, the
          bridge's <span className="mono">share_with_room</span> widget argument, the hosted
          connector's <span className="mono">describe_widget_types</span> read and the canvas
          renderer. Adding a type anywhere means adding it here.
        </p>
        {TYPES.map((t) => (
          <section key={t.type} id={`type-${t.type}`}>
            <h3>
              {t.label} <span className="mono">{t.type}</span>
            </h3>
            <p>{t.purpose}</p>
            <ul>
              {t.bestFor.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            <p>
              {t.options.queryBacked ? 'Can be backed by a signed query that re-reads live.' : 'Data only: captured once, never re-read.'}
              {t.options.window ? ' Follows the canvas time window.' : ''}
              {t.options.maxSeries ? ` Up to ${t.options.maxSeries} series; the rest fold into one "other".` : ''}
            </p>
            <figure data-screenshot={t.type}>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">War room · Canvas · {t.label}</div>
                </div>
                <img src={`/images/widgets/${t.type}.png`} alt={`The ${t.label} widget as it renders on the canvas.`} />
              </div>
            </figure>
            <p className="small">Data shape</p>
            <pre>
              <code>{t.dataShape}</code>
            </pre>
            <p className="small">Example</p>
            <pre>
              <code>{JSON.stringify(t.example, null, 2)}</code>
            </pre>
          </section>
        ))}

        <h2 id="windows">Time windows</h2>
        <figure data-screenshot="toolbar">
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">War room · Canvas · window and live controls</div>
            </div>
            <img src="/images/widgets/toolbar.png" alt="The canvas toolbar: a Window select on Incident window, the resolved window label, a Live checkbox with an interval select on every 15s, a Refresh now button, and the status line updated 3s ago with the live widget count." />
          </div>
        </figure>
        <p>
          One control row above the cards scopes every query-backed widget. The default is the
          incident window: from 30 minutes before the incident opened until now. A window can be at
          most 7 days; reversed or future ranges are refused with the reason.
        </p>
        <ul>
          {PRESETS.map((p) => (
            <li key={p.key}>
              <span className="mono">{p.label}</span>
              {p.lookback ? ` (${p.lookback} ending now, slides while live)` : ' (fixed start, slides while live)'}
            </li>
          ))}
          <li>
            <span className="mono">Custom</span>: an absolute start and end.
          </li>
        </ul>
        <p>
          An agent may give a widget its own default window (for example the five minutes it looked
          at); the card names it in its head and the canvas control overrides it while selected.
        </p>

        <h2 id="badges">Live, snapshot, stale</h2>
        <p>Each card carries exactly one freshness badge, and it never claims more than it knows.</p>
        <ul>
          <li>
            <span className="mono">building</span>: the agent requested the widget and the build is
            still running.
          </li>
          <li>
            <span className="mono">live · updated Ns ago</span>: the widget is in the refresh cycle
            and its last read succeeded. Live refreshes every 5, 15, 30 or 60 seconds, in one request
            for the whole canvas, and can be turned off.
          </li>
          <li>
            <span className="mono">stale · last good</span>: the last refresh failed; the card keeps
            the data it last had and says why.
          </li>
          <li>
            <span className="mono">snapshot · HH:MM</span>: data-only widgets (shared by an edge
            agent, the investigation status, a code finding) captured at that time and never re-read.
            With Live off, every query-backed card is a snapshot of its last read.
          </li>
          <li>
            <span className="mono">no data in this window</span>: the source answered with no points
            for the selected window; try the incident window.
          </li>
          <li>
            <span className="mono">failed</span>: the read failed and nothing good was ever shown for
            this window; the reason is on the card.
          </li>
        </ul>
        <p>
          While a refresh is in flight the previous render stays visible, dimmed. The toolbar's
          Refresh now re-reads every widget; Refresh in a card's menu re-reads that one widget.
          Widgets survive a server restart: the durable record carries everything needed to rebuild
          them.
        </p>

        <h2 id="menu">The card menu and the info view</h2>
        <p>
          A card at rest shows its title, its data, one status dot and a ⋯ menu. The dot's colour is
          the freshness state above; hover or focus it to read the words. The drag handle appears when
          you hover the card. Everything else is in the menu: <span className="mono">Info</span>,{' '}
          <span className="mono">Refresh</span>, <span className="mono">Expand</span>, pin or unpin
          for a shared widget, <span className="mono">Copy link</span> (a URL that opens the war room
          and highlights the card), <span className="mono">Ask Beacon about this widget</span> (puts a
          reference in the chat composer, sends nothing) and <span className="mono">Hide</span>, which
          removes the card from your own canvas only; a <span className="mono">hidden (n)</span>{' '}
          control beside the toolbar restores it. The investigation status and remediation cards
          cannot be hidden, and no agent can hide, remove or reorder a widget.
        </p>
        <figure>
          <img src="/images/widgets/menu.png" alt="A widget card with its ⋯ menu open: Info, Refresh, Expand, Copy link, Ask Beacon about this widget, Hide." />
        </figure>
        <p>
          <span className="mono">Info</span> opens a panel docked beside the wall (an overlay when the
          canvas is narrow) with everything recorded about the widget: what it shows and why the agent
          built it, the resource and source, the exact query with its signed parameters (copy as
          JSON), freshness and trust (fetch time, sliding or fixed window, quarantine, the timeline
          entries it depends on, who created it), the data as a table with a CSV download, previous
          versions, and build details (module, hash, where it ran, the last source calls with any
          partial flag). Nothing in the panel is fetched from a source; it is the record.
        </p>
        <figure>
          <img src="/images/widgets/info-panel.png" alt="The info panel docked to the right of the canvas, showing the query section with the signed parameters for a CloudFront 5xx chart." />
        </figure>

        <h2 id="zoom">Zoom into a time span</h2>
        <p>
          Drag across a chart or a timeline to select a span; release, and that widget re-reads
          just that span, at finer resolution where the source allows it (a 24-hour CloudWatch
          window read at five-minute points becomes one-minute points for the hour you chose). The
          card's head shows the range with a <span className="mono">⟲</span> back control, and the
          dot reads <span className="mono">zoomed · 01:37 → 03:28</span>. Other widgets keep the
          canvas window until you choose <span className="mono">Apply this range to canvas</span>{' '}
          from the ⋯ menu, which makes it the toolbar's custom window for every widget. Escape, the
          back control or <span className="mono">Zoom out</span> restore the canvas window. A drag
          shorter than thirty seconds is just a hover. Keyboard: Tab to the plot, Left/Right move a
          crosshair, Shift+Left/Right select, Enter zooms. Only widgets Landfall can re-read are
          zoomable; a shared snapshot from a colleague's agent is not. Your zoom is yours: it is
          remembered in this browser and never written to the incident.
        </p>
        <figure>
          <img src="/images/widgets/zoom.png" alt="A zoomed 5xx rate chart: the head shows 01:37 → 03:28 with a back control, the axis spans that range at one-minute points, and the neighbouring chart still shows the full day." />
        </figure>
        <p>
          Click a legend entry to hide or show that series (shift-click to show only that one); the
          y-axis rescales and every series keeps its colour. Hover a time on one chart and every
          other chart on the canvas draws its crosshair and values at the same instant. Copy link on
          a zoomed widget carries the range, so the person who opens it lands on the same minutes.
        </p>
        <figure>
          <img src="/images/widgets/shared-hover.png" alt="Two charts side by side; the pointer hovers the left chart and the right chart shows a crosshair and tooltip at the same time." />
        </figure>

        <h2 id="resource">What a widget is looking at</h2>
        <p>
          When the agent builds a widget, Landfall works out the thing the read is about — a
          CloudFront distribution, an ALB target group, a log group, a service, a table, a queue —
          from the read itself: an ARN, a CloudWatch dimension, a log-group parameter, or a
          catalogued metric key. The Info view shows it as a chip; a read that cannot be pinned to
          one thing says so rather than guessing. Hovering the chip dims every card on the canvas
          that is looking at something else, so you can see at a glance which widgets share a
          resource.
        </p>
        <p>
          Clicking the chip opens that resource's page for your organisation: the architecture
          element it matches, every incident that was triggered about it, and every incident in
          which a widget read it, with those widgets linking straight back to their cards. The same
          chip appears on an incident's alert line, so a resource is reachable from anywhere it is
          mentioned.
        </p>

        <h2 id="security">Audit trails and topology</h2>
        <p>
          Two of the types above answer questions that a chart cannot. The{' '}
          <span className="mono">events</span> card is for a control-plane or audit read,
          where the interesting part of each row is <em>who</em> acted and <em>on what</em>: the
          actor, the action, the target resource and whether the call succeeded are separate
          values rather than a line of text, so you can group the card by actor and click a target
          to open its resource page. A principal that appears only once in the events on the card
          is marked as such. That marker is about what is on the card, not a claim about the
          person's history.
        </p>
        <p>
          The <span className="mono">graph</span> card draws what a resource connects to: what it
          depends on, what depends on it, and how far each thing sits from the one the card is
          about. It is built from your organisation's architecture map rather than from a
          telemetry read, so it needs no query and no connected source. Each node is a resource
          chip, so hovering one highlights every other card looking at the same thing and clicking
          one opens its page.
        </p>
        <p>
          <strong>A topology card tells you how much it believes itself.</strong> The architecture
          map is built partly by reading documents you upload, so some of what it holds was
          inferred rather than confirmed by a person. A link that was inferred is drawn dashed and
          faint, and the card says so underneath. Treat a dashed link as a lead, not a fact. A
          card shows the resources nearest the subject and states how many it is not drawing; open
          the architecture map to see the whole thing.
        </p>

        <h2 id="agents">Agents</h2>
        <p>
          The investigator agent puts a widget on the canvas with the same source, operation,
          parameters and connection it read with, plus the window it looked at and a grouping hint
          when values split by region or zone. It picks the type from this catalog, which it can ask
          for at any time with <span className="mono">describe_widget_types</span>. Your own coding
          agent, connected through the bridge, shares data-only widgets of any type here with{' '}
          <span className="mono">share_with_room</span>; the bridge exposes the same catalog. The
          world map places regions, edge locations, cities and countries by name, so a widget only
          has to say <span className="mono">eu-west-1</span> or <span className="mono">DUB</span>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
