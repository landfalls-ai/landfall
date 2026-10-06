import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

// pluggable-core US4 (constitution integration DoD item 3, recorded as not applicable with the
// reason, per plan.md's Integration Definition of Done table): the MCP source's own subsection
// of the Triggering integrations area. Short on purpose: there is nothing to set up.
export function McpServerTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · MCP server</div>
        <h1>MCP servers cannot open a war room</h1>
        <p className="lead">
          A connected <a href="/integrations/mcp-server">MCP server</a> is a read-only tool source. It
          cannot open a Landfall incident, and this page says why.
        </p>

        <h2 id="why-nothing-to-configure">Why there is nothing to configure</h2>
        <ul>
          <li>
            <strong>The protocol has no outbound signal.</strong> An MCP server answers requests a client
            makes (<span className="mono">tools/list</span>, <span className="mono">tools/call</span>). It
            never delivers anything to a webhook on its own, so there is no delivery Landfall's trigger
            pipeline could verify, normalize and deduplicate.
          </li>
          <li>
            <strong>Landfall only calls read-only tools.</strong> Every operation it offers the
            investigator is one the server annotated <span className="mono">readOnlyHint: true</span>. A
            tool that would subscribe to or emit alerts is not read-only and is never called.
          </li>
          <li>
            <strong>The provider behind the server keeps its own path.</strong> Grafana's alerting,
            Sentry's issue alerts and Datadog's monitors each open a war room through that provider's own
            triggering integration, whether or not you also reach the provider through an MCP server.
          </li>
        </ul>

        <h2 id="where-to-trigger">Where to trigger instead</h2>
        <ul>
          <li>
            <a href="/triggering/grafana">Grafana</a>: a Grafana Unified Alerting rule opens a war room.
          </li>
          <li>
            <a href="/triggering/sentry">Sentry</a>: a Sentry issue alert opens a war room.
          </li>
          <li>
            <a href="/triggering/datadog">Datadog</a>: a Datadog monitor opens a war room.
          </li>
        </ul>
        <p>
          The other pages under Triggering integrations cover the remaining sources. How triggering fits
          with every integration is on <a href="/architecture/integrations#incident-triggering">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
